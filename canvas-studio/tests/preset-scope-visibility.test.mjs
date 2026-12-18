/**
 * CV-532：preset scope 让用户技能**真的出现在模型看的那份目录里**。
 *
 * ## 这一条与其它守卫的区别
 *
 * `tests/preset-scope.test.mjs` 守的是**形状**（借到了吗、租约还了吗、失败会不会
 * 外溢）；这一条守的是**效果**：
 *
 * - 不带 scope 读快照 → 用户技能**查无此名**（角标红成「未进入模型列表」）
 * - 带上 preset scope 读快照 → 用户技能**在目录里**（角标黄/绿）
 *
 * ## 为什么必须用上游**真的**包
 *
 * 「用户技能的扫描者挂在 preset 层」这件事本身是上游的行为（`skill-filesystem`
 * provider 注册到**调用方**的 scope 层，而不是全局层）。用假 provider 测，
 * 测的是我们的假货，不是这件事。所以这里起一个真 Cordis 上下文，把上游**真的**
 * `SkillRegistry` 与**真的** `FileSystemSkillProvider` 挂进一个 scope，借这个
 * scope 读快照 —— 与真机上的拓扑同形：
 *
 * ```
 * root ── skills 服务（全局层）
 *   └─ preset scope ── skill-filesystem provider（preset 层，用户技能在这里）
 * consumer（canvas-studio 插件，未声明 inject）
 * ```
 *
 * 夹具用一个临时 `DSH_HOME`（不碰用户真机的 `~/.videobuddy`）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as filesystemSkills from '@deepseek-ai/dsh-skill-filesystem'
import { createScope } from '@deepseek-ai/dsh-scope'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const { acquirePresetScope } = await import(join(ROOT, 'lib', 'preset-scope.js'))
const { listUserSkills } = await import(join(ROOT, 'lib', 'user-skills.js'))

/** 夹具技能的注册名（frontmatter 的 `name`）。 */
const FIXTURE_NAME = 'fixture-user-skill'
/** 夹具技能的落点目录名。 */
const FIXTURE_SLUG = 'fixture-user-skill'

/**
 * 搭一套与真机同形的上下文。
 *
 * @returns `consumerCtx`（canvas-studio 插件的 ctx）、`presetKey`、临时 home 与清理函数。
 */
async function bootstrap() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-preset-scope-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home

  const skillDir = join(home, 'skills', FIXTURE_SLUG)
  await mkdir(skillDir, { recursive: true })
  await writeFile(
    join(skillDir, 'SKILL.md'),
    `---\nname: ${FIXTURE_NAME}\ndescription: Fixture skill for preset-scope visibility.\n---\n\n# Fixture\n`,
    'utf8',
  )

  const root = new Context()
  // 上游真的 skill 注册表（全局层的服务本体）。
  await root.plugin(SkillRegistry, {})

  // 会话 preset 的 scope：用户技能的扫描者挂在这里（= preset 层）。
  const presetKey = {}
  const presetScope = createScope(root, presetKey)
  await presetScope.ctx.plugin(filesystemSkills, {
    dshHome: home,
    agentsHome: join(home, 'agents'),
    watch: false,
  })

  // 上游真的 preset 注册表（本测试只需它交出 scope key）。
  await root.plugin({
    name: 'agent-preset-registry',
    apply(ctx) {
      ctx.provide('agentPresets', {
        acquireScope: async () => ({
          key: presetKey,
          [Symbol.asyncDispose]: async () => {},
        }),
      })
    },
  })

  // canvas-studio 插件：与上面两个**平级**，且 inject 里没有 agentPresets / skills。
  let consumerCtx = null
  await root.plugin({
    name: 'canvas-studio',
    inject: [],
    apply(ctx) { consumerCtx = ctx },
  })

  const cleanup = async () => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
  return { consumerCtx, presetKey, cleanup }
}

test('CV-532（端到端）：用户技能只在 preset scope 下才出现在目录里 —— 借到 scope 才判得对', async () => {
  const { consumerCtx, presetKey, cleanup } = await bootstrap()
  try {
    // 反向对照：不带 scope（= 上游「只读全局层」）→ 用户技能查无此名。
    const skills = consumerCtx.get('skills')
    const withoutScope = await skills.snapshot({})
    assert.equal(
      withoutScope.skills.some(entry => entry.name === FIXTURE_NAME),
      false,
      '不带 scope 竟然能在全局层看到用户技能 —— 上游层级语义变了，本测试的前提需要重做',
    )

    // 正向：借到 preset scope 后再读 → 用户技能在目录里，且来源是 user-dsh。
    const lease = await acquirePresetScope(consumerCtx)
    assert.ok(lease, '借不到 preset scope —— 角标会继续误判成「未进入模型列表」')
    assert.equal(lease.key, presetKey, '拿到的不是 preset 的那个 scope key')
    const withScope = await skills.snapshot({ scope: lease.key })
    const found = withScope.skills.find(entry => entry.name === FIXTURE_NAME)
    assert.ok(found, '带上 preset scope 后用户技能仍不在目录里 —— scope 没起作用')
    assert.equal(found.source, 'user-dsh', '来源不是 user-dsh —— 落点或 provider 口径变了')
    await lease.release()
  } finally {
    await cleanup()
  }
})

test('CV-532（端到端）：Host 侧判定随 scope 翻转 —— 不带 scope 判 missing，带 scope 判 found', async () => {
  const { consumerCtx, cleanup } = await bootstrap()
  try {
    const skills = consumerCtx.get('skills')
    const lease = await acquirePresetScope(consumerCtx)
    assert.ok(lease)

    // 不带 scope：Host 判「未进入模型列表」（catalogState = missing）—— 这就是红角标的来源。
    const blind = await listUserSkills(skills, {})
    const blindItem = blind.items.find(item => item.slug === FIXTURE_SLUG)
    assert.ok(blindItem, '目录枚举没列出这条用户技能')
    assert.equal(blindItem.catalogState, 'missing', '不带 scope 时不该判 found（否则这条守卫没有区分力）')

    // 带上 scope：Host 判「已进目录」（catalogState = found），角标不再是红的。
    const scoped = await listUserSkills(skills, { scope: lease.key })
    const scopedItem = scoped.items.find(item => item.slug === FIXTURE_SLUG)
    assert.ok(scopedItem)
    assert.equal(scopedItem.catalogState, 'found', '带上 preset scope 仍判 missing —— 修复没生效')
    assert.equal(scopedItem.status, 'idle', '未装载进项目时状态应是 idle（角标显示「未装载」）')
    assert.equal(scopedItem.modelInvocable, true, '用户技能应当可被模型调用')
    await lease.release()
  } finally {
    await cleanup()
  }
})
