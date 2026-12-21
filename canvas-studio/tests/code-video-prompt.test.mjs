/**
 * code video「无模板路径提示词」门禁（P2.3）。
 *
 * ## 为什么要有这道门
 *
 * P2.3 的产物是 `code-video-prompt.md`——**给创作会话读**的无模板路径提示词
 * （定向三问 → 结构选型 → 事实核查 → 自写镜 → J5/strip 验收）。
 *
 * 落点是踩过坑才定下来的：提示词最初写在 `canvas-studio/docs/` 下，看着没问题，
 * 但创作会话有「禁读插件源码」守卫，`canvas-studio/docs/` 在创作会话里**读不到**——
 * 模型照着指针去读必然被拒收（真机已经在这上面撞过 10 次）。这类错没有任何结构门禁能查：
 * 文件存在、指针格式都对，只有守卫会拒。所以：
 *
 * - 提示词正文必须在 `skills/` 下（这条门禁用守卫本体判，不靠正则猜）；
 * - 总纲指针（`web-native-authoring.md` §2.2 / `step-cards.md`）必须真的指到它；
 * - 分册 ≤150 行（分册读取预算 ≤12 次）。
 *
 * 运行：node --test tests/code-video-prompt.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { judgeSourceProbe } from '../lib/source-read-policy.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(HERE, '..')
const REF = join(PACKAGE_ROOT, 'skills', 'canvas-studio-creation', 'references')
const MAX_LINES = 150

const read = async (name) => await readFile(join(REF, name), 'utf8')

test('P2.3：提示词分册在位且 ≤150 行（分册读取预算 ≤12 次）', async () => {
  const text = await read('code-video-prompt.md')
  const lines = text.replace(/\n$/u, '').split('\n').length
  assert.ok(lines <= MAX_LINES, `code-video-prompt.md 有 ${lines} 行，超了 ${MAX_LINES} 行上限`)
  assert.ok(text.trim().length > 0, 'code-video-prompt.md 是空文件')
})

test('P2.3：提示词分册有五步链路 + 整段提示词 + 分步提示词 + 达标线 + 常见坑', async () => {
  const text = await read('code-video-prompt.md')
  for (const step of ['① 定向', '② 结构', '③ 事实', '④ 自写镜', '⑤ 验收']) {
    assert.ok(text.includes(step), `提示词分册缺链路步骤：${step}`)
  }
  assert.match(text, /## 2 提示词模板（整段/u, '提示词分册缺整段提示词')
  assert.match(text, /## 3 分步提示词/u, '提示词分册缺分步提示词')
  assert.match(text, /## 4 无模板路径的达标线/u, '提示词分册缺达标线')
  assert.match(text, /## 5 常见坑/u, '提示词分册缺常见坑')
  // 提示词里点名的分册必须是真的存在的分册
  for (const booklet of ['structure-patterns.md', 'knowledge-sources.md', 'code-video-general.md']) {
    assert.ok(text.includes(booklet), `提示词分册没指向 ${booklet}`)
  }
  // 整段提示词必须点名工具（真机是按这些工具名跑的）
  for (const tool of ['web_write_shot_html', 'web_attach_shot_asset', 'tts_narration']) {
    assert.ok(text.includes(tool), `提示词分册没点名工具：${tool}`)
  }
})

test('P2.3：分册里不得出现创作会话读不到的插件目录路径（守卫会拒收）', async () => {
  const text = await read('code-video-prompt.md')
  for (const line of text.split('\n')) {
    const verdict = judgeSourceProbe('read', { file_path: line }, { creationSession: true, pluginRoot: PACKAGE_ROOT })
    assert.equal(
      verdict.block,
      false,
      `code-video-prompt.md 里有创作会话读不到的路径（会被守卫拒收）：${line}\n${verdict.reason}`,
    )
  }
})

test('P2.3：总纲指针真的指到提示词分册（模型读得到才叫分册）', async () => {
  const authoring = await read('web-native-authoring.md')
  assert.ok(authoring.includes('code-video-prompt.md'), 'web-native-authoring.md 没指向提示词分册')
  const cards = await read('step-cards.md')
  assert.ok(cards.includes('code-video-prompt.md'), 'step-cards.md 没指向提示词分册')
})
