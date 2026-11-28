/**
 * CV-477（2026-11-28 审查批）：`blend` 契约字段「当前不生效」必须显性化。
 *
 * 事实：渲染器 `@remotion/web-renderer` 4.0.535 从不解析 mix-blend-mode（dist 全文
 * 0 命中；对照组 transform 97 / borderRadius 93——探针没坏）。此前 7 处组件裸写样式 +
 * validateManifest 对合法值放行零告警 = 「校验通过、零告警、画面毫无变化」的静默失效。
 * 修法：唯一写样式出口 `remotion/blend.ts`（BLEND_SUPPORTED=false 恒 {}）+ 校验
 * 「已忽略」warning（与 plate/background 同族口径）。
 *
 * 守卫：
 *  ① 闸关死 ⇒ 五档全 {}（成片像素与未设 blend 一致——md5 红线）；
 *  ② 闸是活的（测试翻转后真产出 mixBlendMode，不是恒空函数）；
 *  ③ 校验放行 + warning；
 *  ④ 防回潮：组件目录除 Root.tsx（内建 look，非模型字段）外**禁止裸写 mixBlendMode**
 *     —— 这是「守卫本身防回潮」的场景，按测试纪律允许源码文本断言。
 *
 * 反向变异靶：blend.ts 的 `supported !== true` 恒真化 ⇒ 用例②红；7 处组件改回裸
 * mixBlendMode ⇒ 用例④红；manifest.ts 删「已忽略」warning ⇒ 用例③红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'
import { BLEND_SUPPORTED, blendStyle, setBlendSupportForTests } from '../lib/remotion/blend.js'
import { validateManifest } from '../lib/remotion/manifest.js'

test('① 闸关死：五档 blend 全部返回 {}（成片像素与未设 blend 逐帧一致）', () => {
  for (const b of ['screen', 'multiply', 'overlay', 'soft-light']) {
    assert.deepEqual(blendStyle(b), {}, `blend:'${b}' 当前必须零样式输出`)
  }
  assert.deepEqual(blendStyle(undefined), {})
  assert.deepEqual(blendStyle('normal'), {})
})

test('② 闸是活的：翻转支持位后真产出 mixBlendMode（不是恒空函数）', () => {
  try {
    setBlendSupportForTests(true)
    assert.deepEqual(blendStyle('multiply'), { mixBlendMode: 'multiply' })
    assert.deepEqual(blendStyle('screen'), { mixBlendMode: 'screen' })
    assert.deepEqual(blendStyle('normal'), {})
  } finally {
    setBlendSupportForTests(false)
  }
  assert.equal(BLEND_SUPPORTED, false, '出厂常量必须仍是 false（渲染器 4.0.535 未解析）')
})

test('③ validateManifest：合法 blend 放行 + 显式「当前不生效」warning（不再静默）', () => {
  const manifest = {
    id: 'comp-blend-gate',
    meta: { title: 'blend 闸', width: 1280, height: 720, fps: 30, durationInFrames: 300, lint: 'off' },
    tracks: [
      {
        id: 't-shape',
        type: 'shape',
        shape: 'circle',
        color: '#ffffff',
        box: { x: 40, y: 40, w: 20, h: 20 },
        blend: 'multiply',
        startFrame: 0,
        durationInFrames: 300,
      },
    ],
  }
  const result = validateManifest(manifest)
  assert.deepEqual(result.errors, [], result.errors.join('；'))
  assert.equal(result.ok, true)
  assert.ok(
    result.warnings.some((w) => /blend='multiply'/.test(w) && /当前不生效/.test(w)),
    `必须有一条点名该轨的「当前不生效」warning：\n${result.warnings.join('\n')}`,
  )
})

test('③b validateManifest 回归：不写 blend ⇒ 零 warning（老 manifest 不被干扰）', () => {
  const result = validateManifest({
    id: 'comp-blend-gate-clean',
    meta: { title: 'blend 闸', width: 1280, height: 720, fps: 30, durationInFrames: 300, lint: 'off' },
    tracks: [
      { id: 't-shape', type: 'shape', shape: 'circle', color: '#ffffff', box: { x: 40, y: 40, w: 20, h: 20 }, startFrame: 0, durationInFrames: 300 },
    ],
  })
  assert.deepEqual(result.warnings.filter((w) => /blend/.test(w)), [])
})

test('④ 防回潮：组件目录除 Root.tsx（内建 look）外禁止裸写 mixBlendMode（唯一出口 blend.ts）', () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'remotion', 'components')
  const offenders = readdirSync(dir)
    .filter((name) => name.endsWith('.tsx') && name !== 'Root.tsx')
    .flatMap((name) => {
      const text = readFileSync(join(dir, name), 'utf8')
      return text.includes('mixBlendMode') ? [name] : []
    })
  assert.deepEqual(
    offenders,
    [],
    `以下组件绕过 blend.ts 裸写 mixBlendMode（改调 blendStyle(anim.blend)）：\n${offenders.join('\n')}`,
  )
})
