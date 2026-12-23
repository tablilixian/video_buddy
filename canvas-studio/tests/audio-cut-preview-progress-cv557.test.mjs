/**
 * CV-557 · 裁剪卡试听播放进度：波形上显示播放头。
 *
 * 锁住四件事：
 * 1. 逐帧进度：试听时用 requestAnimationFrame 读 currentTime 更新 previewAt（timeupdate 约 4Hz，短片段会跳格），
 *    到选区终点自动停；
 * 2. 生命周期：停止 / 播放结束 / 改区间 / 卡片卸载都取消 rAF 并清空进度；
 * 3. 渲染：进度线 .csAudCutProgress 按 previewAt / sourceDuration 定位在波形上，不拦指针；
 * 4. 样式：播放头竖线 + 圆点，亮色主题有覆盖。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('CV-557 试听进度：逐帧读 currentTime 更新，到终点自动停', async () => {
  const cut = await read('src/client/canvas/AudioCutCard.tsx')
  assert.match(cut, /const \[previewAt, setPreviewAt\] = useState<number \| null>\(null\)/, '试听进度必须有独立状态（非播放为 null）')
  assert.match(cut, /const previewRafRef = useRef<number \| null>\(null\)/, 'rAF 句柄必须可取消')
  assert.match(cut, /setPreviewAt\(start\)/, '起播立即把播放头放到选区起点')
  assert.match(cut, /const syncPreviewFrame = \(\): void => \{\n\s*if \(audioRef\.current !== el\) return\n\s*const now = el\.currentTime\n\s*if \(now >= finish - 0\.02\) \{\n\s*finishIfCurrent\(\)\n\s*return\n\s*\}\n\s*setPreviewAt\(clamp\(now, begin, finish\)\)\n\s*previewRafRef\.current = requestAnimationFrame\(syncPreviewFrame\)/, '逐帧把播放头夹在选区内并继续下一帧')
  assert.match(cut, /previewRafRef\.current = requestAnimationFrame\(syncPreviewFrame\)\n\s*void el\.play\(\)/, '开始播放时启动进度帧循环')
  assert.match(cut, /if \(now >= finish - 0\.02\) \{\n\s*finishIfCurrent\(\)/, '进度到选区终点必须自动停（与 timeupdate 双保险）')
})

test('CV-557 进度清理：停止 / 结束 / 改区间 / 卸载都收起播放头', async () => {
  const cut = await read('src/client/canvas/AudioCutCard.tsx')
  assert.match(cut, /const cancelPreviewFrame = \(\): void => \{\n\s*if \(previewRafRef\.current !== null\) \{\n\s*cancelAnimationFrame\(previewRafRef\.current\)\n\s*previewRafRef\.current = null\n\s*\}\n\s*\}/, 'cancelPreviewFrame 必须取消 rAF 并清句柄')
  // stopPreview（改区间 effect / 再点停止都走它）必须清进度。
  assert.match(cut, /const stopPreview = \(\): void => \{\n\s*const el = audioRef\.current\n\s*if \(el !== null\) \{\n\s*el\.pause\(\)\n\s*audioRef\.current = null\n\s*\}\n\s*setPlaying\(false\)\n\s*cancelPreviewFrame\(\)\n\s*setPreviewAt\(null\)/, 'stopPreview 必须取消帧循环并清空进度')
  // 播放结束（finishIfCurrent）同样清。
  assert.match(cut, /const finishIfCurrent = \(\): void => \{\n\s*if \(audioRef\.current !== el\) return\n\s*el\.pause\(\)\n\s*audioRef\.current = null\n\s*setPlaying\(false\)\n\s*cancelPreviewFrame\(\)\n\s*setPreviewAt\(null\)/, 'finishIfCurrent 必须取消帧循环并清空进度')
  // 卸载清理 rAF。
  assert.match(cut, /if \(previewRafRef\.current !== null\) \{\n\s*cancelAnimationFrame\(previewRafRef\.current\)\n\s*previewRafRef\.current = null\n\s*\}\n\s*\}\n\s*\}, \[\]\)/, '卸载时必须取消进度帧循环')
})

test('CV-557 渲染：播放头按进度定位在波形上', async () => {
  const cut = await read('src/client/canvas/AudioCutCard.tsx')
  assert.match(cut, /const previewPct = previewAt !== null && sourceDuration > 0\n\s*\? clamp\(\(previewAt \/ sourceDuration\) \* 100, 0, 100\)\n\s*: null/, '进度百分比按源长换算并夹在 0–100')
  assert.match(cut, /\{previewPct !== null && \(\n\s*<div className="csAudCutProgress" style=\{\{ left: `\$\{previewPct\}%` \}\} aria-hidden="true" \/>\n\s*\)\}/, '非播放态不渲染播放头；播放时按百分比定位')
  // 播放头必须在波形条内、波形之后、手柄之前。
  const waveAt = cut.indexOf('className="csAudWave"')
  const progressAt = cut.indexOf('className="csAudCutProgress"')
  const handleAt = cut.indexOf('className={\'csAudCutHandle csAudCutHandleStart\'')
  assert.ok(waveAt > 0 && progressAt > waveAt && handleAt > progressAt, '播放头叠在波形上、位于手柄下层')
})

test('CV-557 样式：播放头竖线 + 圆点 + 亮色覆盖', async () => {
  const styles = await read('src/client/styles.ts')
  assert.match(styles, /\.csAudCutProgress \{\n\s*position: absolute; top: 0; bottom: 0; z-index: 1; width: 2px; pointer-events: none;/, '播放头绝对定位且不拦指针')
  assert.match(styles, /transform: translateX\(-50%\); background: var\(--cs-text, #e9ecf1\);/, '播放头用正文色竖线')
  assert.match(styles, /\.csAudCutProgress::after \{/, '播放头带圆点把手便于定位')
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csAudCutProgress,\nbody:not\(\[data-ds-dark-theme\]\) \.csAudCutProgress::after \{\n\s*background: #14141f;/, '亮色主题播放头覆盖为深色')
})
