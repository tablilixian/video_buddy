/**
 * CV-556 · 裁剪卡波形选区起止点可拖动 + 数字联动。
 *
 * 锁住四件事：
 * 1. 纯函数：起点 / 终点夹紧（0.1s 吸附、最小间隔 0.1s）与指针横坐标 → 时间换算；
 * 2. 拖动：左右手柄 pointerdown 捕获指针、move 实时写 start/end、松手/取消释放；
 * 3. 联动：拖动清掉输入框草稿让数字实时跟着变，输入框与加减号走同一夹紧函数；
 * 4. 样式与字典：手柄可拖样式 + 亮色覆盖，中英 aria 文案成对。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  AUDIO_CUT_MIN_GAP,
  audioCutTimeAtX,
  clampAudioCutEnd,
  clampAudioCutStart,
} from '../lib/audio-card-mode.js'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('CV-556 纯函数：起止点夹紧到 0.1s 精度且保留最小间隔', () => {
  assert.equal(AUDIO_CUT_MIN_GAP, 0.1)
  // 起点：吸附 0.1s，落在 [0, end - 0.1]。
  assert.equal(clampAudioCutStart(5, 10), 5)
  assert.equal(clampAudioCutStart(-3, 10), 0)
  assert.equal(clampAudioCutStart(10, 10), 9.9, '起点不能追上终点')
  assert.equal(clampAudioCutStart(9.94, 10), 9.9, '起点吸附到 0.1s')
  assert.equal(clampAudioCutStart(Number.NaN, 10), 0, '非法值退回 0')
  // 终点：吸附 0.1s，落在 [start + 0.1, duration]。
  assert.equal(clampAudioCutEnd(20, 5, 15), 15, '终点不能超过源长')
  assert.equal(clampAudioCutEnd(0, 5, 15), 5.1, '终点不能追上起点')
  assert.equal(clampAudioCutEnd(5, 5, 15), 5.1)
  assert.equal(clampAudioCutEnd(7.44, 5, 15), 7.4, '终点吸附到 0.1s')
  // 指针横坐标 → 时间：按波形条宽度比例映射、边界夹紧、吸附 0.1s。
  assert.equal(audioCutTimeAtX(150, 0, 300, 39), 19.5)
  assert.equal(audioCutTimeAtX(-10, 0, 300, 39), 0)
  assert.equal(audioCutTimeAtX(400, 0, 300, 39), 39)
  assert.equal(audioCutTimeAtX(100, 0, 0, 39), 0, '宽度为 0 不除零')
  assert.equal(audioCutTimeAtX(100, 0, 300, 0), 0, '源长无效返回 0')
})

test('CV-556 拖动：左右手柄捕获指针并实时更新 start/end', async () => {
  const cut = await read('src/client/canvas/AudioCutCard.tsx')
  // 纯函数统一入口。
  assert.match(cut, /import \{\n\s*audioCutTimeAtX,\n\s*clampAudioCutEnd,\n\s*clampAudioCutStart,/, '拖动与输入框共用 audio-card-mode 纯函数')
  // 波形条挂 ref，按实际宽度换算指针位置。
  assert.match(cut, /const barRef = useRef<HTMLDivElement \| null>\(null\)/, '波形条需要 ref 取实际宽度')
  assert.match(cut, /const rect = barRef\.current\?\.getBoundingClientRect\(\)\n\s*if \(rect === undefined\) return 0\n\s*return audioCutTimeAtX\(clientX, rect\.left, rect\.width, sourceDuration\)/, '指针位置按波形条实际宽度换算成时间')
  // 左右两个手柄都绑 pointerdown / move / up / cancel / lostcapture。
  assert.match(cut, /className=\{'csAudCutHandle csAudCutHandleStart' \+ \(dragging === 'start' \? ' dragging' : ''\)\}/, '起点手柄必须可拖且有拖动态')
  assert.match(cut, /className=\{'csAudCutHandle csAudCutHandleEnd' \+ \(dragging === 'end' \? ' dragging' : ''\)\}/, '终点手柄必须可拖且有拖动态')
  assert.match(cut, /style=\{\{ left: `\$\{leftPct\}%` \}\}/, '起点手柄定位在选区左边界')
  assert.match(cut, /style=\{\{ left: `\$\{rightPct\}%` \}\}/, '终点手柄定位在选区右边界')
  assert.match(cut, /onPointerDown=\{event => \{ beginDrag\('start', event\) \}\}/, '起点手柄 pointerdown 进入拖动')
  assert.match(cut, /onPointerDown=\{event => \{ beginDrag\('end', event\) \}\}/, '终点手柄 pointerdown 进入拖动')
  assert.match(cut, /event\.currentTarget\.setPointerCapture\(event\.pointerId\)/, '按下必须捕获指针，移出手柄仍持续收到 move')
  assert.match(cut, /event\.currentTarget\.releasePointerCapture\(event\.pointerId\)/, '松手释放指针捕获')
  assert.match(cut, /onPointerMove=\{moveDrag\}/, 'move 必须实时更新')
  assert.match(cut, /onPointerUp=\{finishDrag\}/, '松手结束拖动')
  assert.match(cut, /onPointerCancel=\{finishDrag\}/, '取消手势也要结束拖动')
  assert.match(cut, /onLostPointerCapture=\{finishDrag\}/, '指针捕获丢失也要结束拖动')
  // 拖动写入：起点 / 终点分别走 clampAudioCutStart / clampAudioCutEnd。
  assert.match(cut, /if \(edge === 'start'\) setStart\(clampAudioCutStart\(time, end\)\)\n\s*else setEnd\(clampAudioCutEnd\(time, start, sourceDuration\)\)/, '拖动按边写 start / end 并夹紧')
})

test('CV-556 联动：拖动时下方数字实时变，输入框与加减号同源约束', async () => {
  const cut = await read('src/client/canvas/AudioCutCard.tsx')
  // 拖动清草稿：输入框显示 state 格式化值，实时跟着拖动变。
  assert.match(cut, /const applyDrag = \(edge: 'start' \| 'end', clientX: number\): void => \{\n\s*const time = timeAtPointer\(clientX\)\n\s*setStartDraft\(null\)\n\s*setEndDraft\(null\)/, '拖动必须清掉输入框草稿，让数字实时跟着变')
  assert.match(cut, /value=\{startDraft \?\? formatSeconds\(start\)\}/, '起点输入框显示实时 state（草稿优先）')
  assert.match(cut, /value=\{endDraft \?\? formatSeconds\(end\)\}/, '终点输入框显示实时 state（草稿优先）')
  // 输入框保留小数中间态，提交值走同一夹紧。
  assert.match(cut, /setStartDraft\(raw\)\n\s*const value = Number\(raw\)\n\s*if \(raw\.trim\(\) !== '' && Number\.isFinite\(value\)\) setStart\(clampAudioCutStart\(value, end\)\)/, '起点输入走 clampAudioCutStart')
  assert.match(cut, /setEndDraft\(raw\)\n\s*const value = Number\(raw\)\n\s*if \(raw\.trim\(\) !== '' && Number\.isFinite\(value\)\) setEnd\(clampAudioCutEnd\(value, start, sourceDuration\)\)/, '终点输入走 clampAudioCutEnd')
  // 加减号：清草稿 + 同一夹紧函数。
  assert.match(cut, /setStart\(previous => clampAudioCutStart\(previous - CUT_STEP, end\)\)/, '起点 − 走 clampAudioCutStart')
  assert.match(cut, /setStart\(previous => clampAudioCutStart\(previous \+ CUT_STEP, end\)\)/, '起点 + 走 clampAudioCutStart')
  assert.match(cut, /setEnd\(previous => clampAudioCutEnd\(previous - CUT_STEP, start, sourceDuration\)\)/, '终点 − 走 clampAudioCutEnd')
  assert.match(cut, /setEnd\(previous => clampAudioCutEnd\(previous \+ CUT_STEP, start, sourceDuration\)\)/, '终点 + 走 clampAudioCutEnd')
  // 输入框用 text + decimal：允许输入 "12." 这类中间态，不被 number input 吞掉。
  assert.match(cut, /type="text"\n\s*inputMode="decimal"/, '输入框用 text + inputMode=decimal 支持小数中间态')
})

test('CV-556 样式与字典：手柄可拖样式 + 亮色覆盖 + 中英 aria 成对', async () => {
  const styles = await read('src/client/styles.ts')
  assert.match(styles, /\.csAudCutHandle \{\n\s*position: absolute; top: 0; bottom: 0; z-index: 2;/, '手柄绝对定位浮在波形上')
  assert.match(styles, /cursor: ew-resize; touch-action: none;/, '手柄可横向拖动且不触发页面滚动')
  assert.match(styles, /\.csAudCutHandle:hover::before,\n\.csAudCutHandle\.dragging::before \{/, '悬停 / 拖动时有高亮反馈')
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csAudCutHandle::before \{\n\s*background: #d98a1f;/, '亮色主题手柄覆盖')
  const dicts = await read('src/client/studio-ui-dicts.ts')
  assert.match(dicts, /vinAudCutHandleStart: '拖动调整起点'/, 'zh 起点手柄 aria')
  assert.match(dicts, /vinAudCutHandleEnd: '拖动调整终点'/, 'zh 终点手柄 aria')
  assert.match(dicts, /vinAudCutHandleStart: 'Drag to adjust start'/, 'en 起点手柄 aria')
  assert.match(dicts, /vinAudCutHandleEnd: 'Drag to adjust end'/, 'en 终点手柄 aria')
})
