/**
 * code video「通用配方分册」门禁（P2.2）。
 *
 * ## 为什么要有这道门
 *
 * P2.2 的产物是 `code-video-general.md`——**给创作会话读**的通用配方（图片位 / 纯 CSS 图表 /
 * 时间线 / 引文对比 / 素材接入 / 自写镜硬约束）。它有两个特别容易犯的错：
 *
 * 1. **写了创作会话读不到的路径**：分册里一旦出现 `canvas-studio/docs/` 这类插件目录，
 *    模型照着指针去读必然被「禁读插件源码」守卫拒收（真机已经在这上面撞过 10 次）。
 *    这类错**没有结构门禁能查**：文件存在、指针格式都对，只有守卫会拒——
 *    所以这里用守卫本体判，不靠正则猜。
 * 2. **分册越写越长**：分册读取预算 ≤12 次、每册 ≤150 行是分册纪律；超了就把上下文
 *    预算吃光，模型读不完或读一半。
 *
 * ## 判什么
 *
 * 1. 分册在位、≤150 行；
 * 2. 内容在位：五条硬约束（含「版面不出画幅」）与四类配方 + 素材接入写法；
 * 3. **分册里不得出现创作会话读不到的插件目录路径**；
 * 4. 总纲指针（`web-native-authoring.md` §2.2）真的指到它。
 *
 * 运行：node --test tests/code-video-general.test.mjs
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

test('P2.2：通用配方分册在位且 ≤150 行（分册读取预算 ≤12 次）', async () => {
  const text = await read('code-video-general.md')
  // 末尾换行不计入行数（与 `wc -l` 同口径）
  const lines = text.replace(/\n$/u, '').split('\n').length
  assert.ok(lines <= MAX_LINES, `code-video-general.md 有 ${lines} 行，超了 ${MAX_LINES} 行上限`)
  assert.ok(text.trim().length > 0, 'code-video-general.md 是空文件')
})

test('P2.2：通用配方分册有五条硬约束（含「版面不出画幅」）与四类配方', async () => {
  const text = await read('code-video-general.md')
  assert.match(text, /自写镜的五条硬约束/u, '通用配方分册没写「五条硬约束」')
  for (const item of ['色板字体整片统一', '动效强度服从全片梯度', '动作撑到镜尾', '文案全走 data-bind', '版面不出画幅']) {
    assert.ok(text.includes(item), `通用配方分册缺硬约束：${item}`)
  }
  // 四类配方（图片位 / 图表 / 时间线 / 引文对比）
  for (const recipe of ['图片位', '纯 CSS 图表', '时间线', '引文 / 对比块']) {
    assert.ok(text.includes(recipe), `通用配方分册缺配方：${recipe}`)
  }
  // 素材接入：写法必须点名工具与相对引用
  assert.ok(text.includes('web_attach_shot_asset'), '通用配方分册缺素材接入写法')
  assert.ok(text.includes('./assets/'), '通用配方分册缺相对引用写法')
})

test('P2.2：分册里不得出现创作会话读不到的插件目录路径（守卫会拒收）', async () => {
  const text = await read('code-video-general.md')
  for (const line of text.split('\n')) {
    const verdict = judgeSourceProbe('read', { file_path: line }, { creationSession: true, pluginRoot: PACKAGE_ROOT })
    assert.equal(
      verdict.block,
      false,
      `code-video-general.md 里有创作会话读不到的路径（会被守卫拒收）：${line}\n${verdict.reason}`,
    )
  }
})

test('P2.2：总纲指针真的指到通用配方分册（模型读得到才叫分册）', async () => {
  const authoring = await read('web-native-authoring.md')
  assert.ok(authoring.includes('code-video-general.md'), 'web-native-authoring.md 没指向通用配方分册')
})
