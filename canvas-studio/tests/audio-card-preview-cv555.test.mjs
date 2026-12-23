/**
 * CV-555 · 音频卡验收反馈三连修：
 * 1. 「交给 agent」卡移除试听按钮（节点本身可直接播放；旧实现只换按钮文案不停声）；
 * 2. 裁剪卡来源行移除原声试听，试听按钮移到裁剪区间内、只播选中的 [start, end] 片段，
 *    再点即停、播到终点自动停、卸载/改区间立即停；
 * 3. 裁剪卡波形改走 `useWaveBars` 真包络（与节点卡同源），选区内柱条高亮便于定位。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('CV-555 交给 agent 卡不再放试听按钮', async () => {
  const agent = await read('src/client/canvas/AudioAgentCard.tsx')
  assert.doesNotMatch(agent, /new Audio\(/, '交给 agent 卡不得自行创建 Audio 试听')
  assert.doesNotMatch(agent, /vinAudRefPlay|vinAudRefStop/, '交给 agent 卡不得渲染试听/停止按钮')
  assert.doesNotMatch(agent, /togglePlay/, '不得残留试听切换逻辑')
  assert.match(agent, /className="csAudRefRow csAudRefRowStatic"/, '参考行保持只读静态行')
})

test('CV-555 裁剪卡：来源行不放试听，裁剪区间内试听选中片段', async () => {
  const cut = await read('src/client/canvas/AudioCutCard.tsx')
  // 来源行：只保留「查看源节点」，不再有试听按钮。
  assert.doesNotMatch(cut, /vinAudRefPlay|vinAudRefStop/, '裁剪卡不得再出现原声试听按钮')
  assert.match(cut, /onClick=\{\(\) => \{ onOpenSource\(source\.id\) \}\}/, '来源行保留查看源节点')
  // 裁剪区间内：试听 / 停止按钮 + 区间播放入口。
  assert.match(cut, /className="csAudRefBtn csAudCutPlay"/, '试听按钮落在裁剪区间（起点/终点/产出 同一行）')
  assert.match(cut, /onClick=\{togglePreview\}/, '按钮必须接 togglePreview')
  assert.match(cut, /\{playing \? t\('vinAudCutPreviewStop'\) : t\('vinAudCutPreviewPlay'\)\}/, '按钮文案随播放态切换')
  assert.match(cut, /const begin = start\n\s*const finish = end/, '试听必须取当前选区起止')
  assert.match(cut, /el\.currentTime = begin/, '从选区起点开始播')
  assert.match(cut, /el\.addEventListener\('timeupdate', \(\) => \{\n\s*if \(el\.currentTime >= finish - 0\.02\) finishIfCurrent\(\)/, '播到选区终点自动停')
  assert.match(cut, /if \(playing\) \{\n\s*stopPreview\(\)\n\s*return\n\s*\}/, '再点一次必须停（暂停 + 复位按钮态）')
  assert.match(cut, /const stopPreview = \(\): void => \{\n\s*const el = audioRef\.current\n\s*if \(el !== null\) \{\n\s*el\.pause\(\)\n\s*audioRef\.current = null\n\s*\}\n\s*setPlaying\(false\)/, 'stopPreview 必须 pause 并清引用')
  assert.match(cut, /useEffect\(\(\) => \{\n\s*return \(\) => \{\n\s*audioRef\.current\?\.pause\(\)/, '卸载时必须停声')
  assert.match(cut, /\}, \[start, end, source\?\.url, placement\.visible\]\)/, '改选区 / 来源变化 / 卡片不可见时必须停掉旧片段')
})

test('CV-555 裁剪卡波形走真包络 + 选区内柱条高亮', async () => {
  const cut = await read('src/client/canvas/AudioCutCard.tsx')
  assert.match(cut, /import \{ useWaveBars \} from '\.\.\/use-waveform\.js'/, '必须复用统一波形出口 useWaveBars')
  assert.match(cut, /const waveBars = useWaveBars\(source\?\.url, CUT_WAVE_BARS\)/, '波形按来源音频 URL 取真包络')
  assert.doesNotMatch(cut, /WAVE_BARS: readonly number\[\]/, '不得保留固定装饰波形')
  assert.match(cut, /const middle = \(\(index \+ 0\.5\) \/ waveBars\.length\) \* sourceDuration\n\s*return middle >= start && middle <= end/, '选区内柱条按时间落在 [start, end] 判定')
  assert.match(cut, /className=\{selectedBar\(index\) \? 'on' : undefined\}/, '选区内柱条必须高亮')
  const styles = await read('src/client/styles.ts')
  assert.match(styles, /\.csAudWave i\.on \{ background: var\(--cs-accent, #ffb066\); \}/, '选区高亮样式走 accent 令牌')
  assert.match(styles, /\.csAudCutPlay \{ margin-left: auto; \}/, '试听按钮靠裁剪区右侧对齐')
})

test('CV-555 字典：裁剪片段试听中英双语成对', async () => {
  const dicts = await read('src/client/studio-ui-dicts.ts')
  assert.match(dicts, /vinAudCutPreviewPlay: '▶ 试听片段'/, 'zh 试听片段')
  assert.match(dicts, /vinAudCutPreviewStop: '■ 停止'/, 'zh 停止')
  assert.match(dicts, /vinAudCutPreviewPlay: '▶ Play clip'/, 'en 试听片段')
  assert.match(dicts, /vinAudCutPreviewStop: '■ Stop'/, 'en 停止')
})
