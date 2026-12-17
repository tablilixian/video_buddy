/**
 * REQ-042 阶段 4（CV-517）：ConflictReport 统一检测器。
 *
 * 收编 detectStyleConflicts，并补三类：运镜词条 vs 正文锁死机位、`<Picture N>`
 * dangling、字数/占比。只提示不改提示词、不拦发送。
 *
 * 反向变异锚：删掉 locked-off 判据 / dangling 接线，对应用例必红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { detectPromptConflicts, conflictLines } from '../lib/conflict-report.js'
import { stylePrefixOf } from '../lib/visual-styles.js'

const PENCIL = stylePrefixOf('pencil-sketch')

test('CV-517 ★变异锚：正文 locked-off 与运镜前缀矛盾必须报（删判据此条红）', () => {
  const issues = detectPromptConflicts({
    prompt: 'Camera completely locked off throughout the entire clip.',
    cameraPrefix: 'Push in slowly with a dolly',
  })
  const hit = issues.find(issue => issue.code === 'camera-locked-vs-motion')
  assert.ok(hit, '锁死机位 × 推轨运动必须报')
  assert.match(hit.message, /二选一/u)
  assert.equal(hit.evidence, 'Camera completely locked off')
  // 没有运动前缀不报（不是「见 locked off 就红」）
  assert.equal(detectPromptConflicts({ prompt: 'Camera completely locked off.' }).length, 0)
})

test('CV-517：风格冲突被统一检测器收编（不另写第二套词表）', () => {
  const issues = detectPromptConflicts({ prompt: '高饱和 霓虹 多彩 摄影 广角 深景深', stylePrefix: PENCIL })
  assert.ok(issues.some(issue => issue.dimension === '色彩'))
  assert.ok(issues.some(issue => issue.dimension === '景深'))
  assert.equal(detectPromptConflicts({ prompt: '黑白灰阶 素描 近景', stylePrefix: PENCIL }).some(issue => issue.code.startsWith('style-')), false)
})

test('CV-517 ★变异锚：Picture N dangling 复用 prompt-refs（删接线此条红）', () => {
  const issues = detectPromptConflicts({ prompt: '<Picture 1> and <Picture 3> shown.', refCount: 1 })
  assert.deepEqual(issues.filter(issue => issue.code === 'picture-dangling').map(issue => issue.evidence), ['<Picture 3>'])
  assert.equal(detectPromptConflicts({ prompt: '<Picture 1>', refCount: 1 }).some(issue => issue.code === 'picture-dangling'), false)
})

test('CV-517：字数 / 风格占比只提示不拦（info 级）', () => {
  const long = '高饱和'.repeat(200)
  const issues = detectPromptConflicts({ prompt: long, stylePrefix: '胶片质感' })
  assert.ok(issues.some(issue => issue.code === 'prompt-too-long' && issue.severity === 'info'))
  assert.equal(conflictLines(issues).length, issues.length)
})

test('CV-517：接线守卫 —— UI 点 chip 时实时计算，发送前工具回执带出', async () => {
  const bar = await readFile(new URL('../src/client/canvas/StyleHintBar.tsx', import.meta.url), 'utf8')
  assert.match(bar, /detectPromptConflicts\(\{/u, 'UI 每次 render 重算统一冲突报告')
  assert.match(bar, /warns\.length > 0/u, '横幅只接 warn')
  assert.match(bar, /t\('styleWarnTag'\)/u, '横幅标题必须覆盖风格/运镜/参考位，不冒称只有风格（走字典）')
  const dict = await readFile(new URL('../src/client/studio-ui-dicts.ts', import.meta.url), 'utf8')
  assert.match(dict, /styleWarnTag: '发送前冲突提示（风格 \/ 运镜 \/ 参考位）'/u, '横幅标题真值必须保留在字典')
  assert.match(bar, /conflicts\.find\(c => c\.code === 'style-diluted'\)/u, '稀释句取检测器唯一来源，不本地再报一次')
  assert.equal(/detectStyleConflicts\(stylePrefix, prompt\)/u.test(bar), false, '旧的单点检测器不得残留')
  const host = await readFile(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  assert.equal((host.match(/conflictLines\(detectPromptConflicts\(\{/gu) ?? []).length, 2, '两个视频工具发送前都要查')
  assert.match(host, /\.\.\.conflictNotes,/u, '冲突报告必须进回执 warnings')
})


test('RV-1211 ★变异锚：运镜词按边界识别 —— slow pan 命中，tilt-shift 不误伤（词表改回 includes 必红）', () => {
  const locked = 'Camera completely locked off throughout the entire clip.'
  const hit = detectPromptConflicts({ prompt: locked, cameraPrefix: 'slow pan' })
  assert.ok(hit.some(issue => issue.code === 'camera-locked-vs-motion'), 'slow pan 没有尾空格也必须命中')
  for (const prefix of ['tilt-shift lens', 'panoramic view']) {
    assert.equal(
      detectPromptConflicts({ prompt: locked, cameraPrefix: prefix }).some(issue => issue.code === 'camera-locked-vs-motion'),
      false,
      `${prefix} 不是运镜动作`,
    )
  }
})
