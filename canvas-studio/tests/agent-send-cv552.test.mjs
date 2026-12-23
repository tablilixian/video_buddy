/**
 * CV-552 · 「发送给 agent」只填不发（用户拍板方案 A）+ 反馈增强守卫。
 *
 * 锁住四件事：
 * 1. 仍然**不自动提交**：`insertAgentTask` 只调 `insertAssetChipWithText` + 聚焦 + 脉冲，
 *    不得出现 `.submit(`（用户选的是「只填不发」，反馈靠提示补足，不替用户按回车）；
 * 2. 填入后给上游输入框的「发送」按钮打 `csComposerSendPulse`（按 aria-label 找按钮、
 *    超时自动摘掉、找不到静默跳过）；
 * 3. 样式：`.csComposerSendPulse` 复用 `csAdvancePulse` 且进 prefers-reduced-motion 降级；
 * 4. 文案：图片 / 音频两张卡的 toast 都明说「已填入对话输入框（尚未发送）… 按 Enter 发送」，
 *    底栏 / 提示都写明不会自动发送（中英双语齐）。
 *
 * 运行：npm run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('CV-552 只填不发：insertAgentTask 聚焦 + 脉冲，绝不自动提交', async () => {
  const src = await read('src/client/index.ts')
  const start = src.indexOf('const insertAgentTask = ')
  assert.ok(start > 0, '必须定位到 insertAgentTask')
  const body = src.slice(start, src.indexOf('\n  }\n', start) + 4)
  assert.match(body, /insertAssetChipWithText\(ctx, currentSessionId\(\), asset, text\)/, '必须仍走 chip + 文本填入')
  assert.match(body, /if \(ok\) \{\n\s*focusComposer\(\)\n\s*pulseComposerSend\(\)\n\s*\}/, '填入成功后聚焦输入框并脉冲发送按钮')
  assert.equal(/\.submit\s*\(/.test(body), false, '方案 A：不得自动提交（不能调 submit）')
  const pulseStart = src.indexOf('const pulseComposerSend = ')
  assert.ok(pulseStart > 0, '必须定义 pulseComposerSend')
  const pulse = src.slice(pulseStart, src.indexOf('\n  }\n', pulseStart) + 4)
  assert.match(pulse, /button\[aria-label\*="发送"\]/, '按 aria-label 找上游输入框的发送按钮')
  assert.match(pulse, /classList\.add\('csComposerSendPulse'\)/, '给发送按钮打脉冲类')
  assert.match(pulse, /setTimeout\(\(\) => \{ button\.classList\.remove\('csComposerSendPulse'\) \}, \d+\)/, '脉冲结束自动摘掉类名')
})

test('CV-552 样式：.csComposerSendPulse 复用已定义 keyframes 且有减弱动态降级', async () => {
  const styles = await read('src/client/styles.ts')
  assert.match(styles, /\.csComposerSendPulse\s*\{[^}]*animation:\s*csAdvancePulse\b/, '脉冲必须挂 csAdvancePulse')
  assert.match(styles, /@keyframes\s+csAdvancePulse\s*\{/, 'csAdvancePulse keyframes 必须存在')
  const reduced = styles
    .split(/(?=@media)/)
    .filter((chunk) => chunk.startsWith('@media (prefers-reduced-motion'))
    .join('\n')
  assert.ok(reduced.includes('.csComposerSendPulse'), 'prefers-reduced-motion 必须覆盖 .csComposerSendPulse')
})

test('CV-552 文案：两张卡的 toast 明说「尚未发送 · 按 Enter 发送」，底栏写明不会自动发送', async () => {
  const dicts = await read('src/client/studio-ui-dicts.ts')
  const zhToast = dicts.match(/vinAgentSentToast: '([^']+)'/)?.[1] ?? ''
  const zhAudToast = dicts.match(/vinAudAgentSentToast: '([^']+)'/)?.[1] ?? ''
  for (const [label, text] of [['图片', zhToast], ['音频', zhAudToast]]) {
    assert.match(text, /已填入对话输入框（尚未发送）/u, `${label}卡 toast 必须明说尚未发送`)
    assert.match(text, /按 Enter 发送给 agent/u, `${label}卡 toast 必须告诉用户按 Enter 才发送`)
  }
  const enToasts = [...dicts.matchAll(/vin(?:Aud)?AgentSentToast: '([^']+)'/g)].map(m => m[1])
  assert.equal(enToasts.length, 4, '中英图片/音频各一条 SentToast')
  for (const text of enToasts.slice(2)) {
    assert.match(text, /not sent yet/u, '英文 toast 必须明说 not sent yet')
    assert.match(text, /press Enter/u, '英文 toast 必须告诉用户 press Enter')
  }
  const zhFoot = dicts.match(/vinAgentFoot: '([^']+)'/)?.[1] ?? ''
  assert.match(zhFoot, /不会自动发送/u, '图片卡底栏必须写明不会自动发送')
  assert.match(zhFoot, /只填入对话输入框/u, '图片卡底栏必须写明只填入对话输入框')
  const zhTip = dicts.match(/vinAgentTip: '([^']+)'/)?.[1] ?? ''
  assert.match(zhTip, /不自动发送/u, '图片卡快捷键提示必须写明不自动发送')
  assert.match(dicts, /vinAudAgentFoot: '不会自动提交 · 只填入对话输入框'/u, '音频卡底栏保持「不会自动提交」口径')
})

test('CV-552 两张 agent 卡：发送后 toast + 关卡，不自行提交', async () => {
  for (const [file, key] of [
    ['src/client/canvas/ImageAgentCard.tsx', 'vinAgentSentToast'],
    ['src/client/canvas/AudioAgentCard.tsx', 'vinAudAgentSentToast'],
  ]) {
    const card = await read(file)
    assert.match(card, /const ok = onSendToAgent\?\.\(node\.id, trimmed\) === true/, `${file} 必须走 onSendToAgent`)
    assert.match(card, new RegExp(`onToast\\?\\.\\(t\\('${key}', \\{ name: short \\}\\)\\)`), `${file} 必须弹「已填入」toast`)
    assert.match(card, /onClose\(\)/, `${file} 发送后关卡`)
    assert.equal(/\.submit\s*\(/.test(card), false, `${file} 不得自行提交`)
  }
})
