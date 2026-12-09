/**
 * canvas-time 媒体时间读数 契约测试（CV-508）。
 *
 * 需求②：视频/音频预览浮层的进度条精确到 **0.01 秒**。
 *
 * 本文件钉三件事：
 * 1. `quantizeTime` —— 秒 → 0.01 秒（就近取整，十进制正好一半 ⇒ 进位）；
 * 2. `formatMediaTime` —— `m:ss.cc`（超一小时 `h:mm:ss.cc`，非法值归零）；
 * 3. `createMediaClock` —— rAF 采样器：**只在量化值变化时回调**（否则每帧
 *    re-render），且 `stop()` 后不再排帧。调度可注入 ⇒ Node 里用假时钟驱动。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createMediaClock, formatMediaTime, quantizeTime } from '../lib/canvas-time.js'

test('quantizeTime：两位小数（0.01 秒）粒度', () => {
  assert.equal(quantizeTime(0), 0)
  assert.equal(quantizeTime(1.234), 1.23)
  assert.equal(quantizeTime(1.236), 1.24)
  assert.equal(quantizeTime(12.3), 12.3)
  assert.equal(quantizeTime(12.34), 12.34)
})

test('quantizeTime：十进制正好一半 ⇒ 进位（12.345 → 12.35）', () => {
  // 12.345 在 double 里是 12.344999999999998863…，不带偏置会得到 12.34 ——
  // 用户直觉是 12.35。偏置把「正好一半」推向进位。
  assert.equal(quantizeTime(12.345), 12.35)
  assert.equal(quantizeTime(0.005), 0.01)
  // 真正偏离一半的值不受影响
  assert.equal(quantizeTime(12.3449), 12.34)
})

test('quantizeTime：非法 / 负数一律归零（时间不可能为负）', () => {
  assert.equal(quantizeTime(Number.NaN), 0)
  assert.equal(quantizeTime(Number.POSITIVE_INFINITY), 0)
  assert.equal(quantizeTime(Number.NEGATIVE_INFINITY), 0)
  assert.equal(quantizeTime(-1), 0)
  assert.equal(quantizeTime(-0.5), 0)
})

test('formatMediaTime：m:ss.cc', () => {
  assert.equal(formatMediaTime(0), '0:00.00')
  assert.equal(formatMediaTime(1.5), '0:01.50')
  assert.equal(formatMediaTime(12.345), '0:12.35')
  assert.equal(formatMediaTime(59.999), '1:00.00')
  assert.equal(formatMediaTime(60), '1:00.00')
  assert.equal(formatMediaTime(605), '10:05.00')
})

test('formatMediaTime：超一小时兜底 h:mm:ss.cc', () => {
  assert.equal(formatMediaTime(3671.234), '1:01:11.23')
  assert.equal(formatMediaTime(3600), '1:00:00.00')
})

test('formatMediaTime：非法输入不渲染 NaN', () => {
  assert.equal(formatMediaTime(Number.NaN), '0:00.00')
  assert.equal(formatMediaTime(-3), '0:00.00')
})

test('formatMediaTime：读数变化步长 ≤ 0.01 秒（逐毫秒扫描不跳格）', () => {
  let previous = -1
  for (let ms = 0; ms <= 2000; ms += 1) {
    const seconds = ms / 1000
    const centis = Math.round(quantizeTime(seconds) * 100)
    assert.ok(centis - previous <= 1, `第 ${ms}ms 跳了 ${centis - previous} 格`)
    previous = centis
  }
})

/** 假调度器：手动推进帧。契约同 `FrameScheduler` —— schedule 返回**取消函数**。 */
function fakeScheduler() {
  const queue = []
  return {
    schedule(callback) {
      const entry = { callback, cancelled: false }
      queue.push(entry)
      return () => { entry.cancelled = true }
    },
    /** 推进一帧（取出最早排的回调执行一次；已取消的跳过）。 */
    step() {
      const entry = queue.shift()
      if (entry !== undefined && !entry.cancelled) entry.callback()
    },
    pending() {
      return queue.filter(entry => !entry.cancelled).length
    },
  }
}

test('createMediaClock：只在量化值变化时回调（不每帧 re-render）', () => {
  const scheduler = fakeScheduler()
  const ticks = []
  let time = 1.0
  const clock = createMediaClock({
    readTime: () => time,
    onTick: value => ticks.push(value),
    schedule: scheduler.schedule,
  })
  clock.start()
  scheduler.step()
  assert.deepEqual(ticks, [1])
  // 同一厘秒内的推进不应再回调
  time = 1.004
  scheduler.step()
  assert.deepEqual(ticks, [1])
  // 跨过一个厘秒 ⇒ 回调
  time = 1.011
  scheduler.step()
  assert.deepEqual(ticks, [1, 1.01])
  clock.stop()
})

test('createMediaClock：stop() 后不再排帧也不再回调', () => {
  const scheduler = fakeScheduler()
  const ticks = []
  let time = 2
  const clock = createMediaClock({
    readTime: () => time,
    onTick: value => ticks.push(value),
    schedule: scheduler.schedule,
  })
  clock.start()
  scheduler.step()
  assert.deepEqual(ticks, [2])
  assert.equal(clock.running, true)
  clock.stop()
  assert.equal(clock.running, false)
  time = 3
  scheduler.step()
  assert.deepEqual(ticks, [2], '停止后不得再回调')
})

test('createMediaClock：start 幂等，重复 start 不会排两套帧', () => {
  const scheduler = fakeScheduler()
  const ticks = []
  const clock = createMediaClock({
    readTime: () => 5,
    onTick: value => ticks.push(value),
    schedule: scheduler.schedule,
  })
  clock.start()
  clock.start()
  scheduler.step()
  assert.deepEqual(ticks, [5])
})

test('createMediaClock：onTick 里 stop() 之后不再续帧（播放结束不空转）', () => {
  const scheduler = fakeScheduler()
  const clock = createMediaClock({
    readTime: () => 10,
    onTick: () => { clock.stop() },
    schedule: scheduler.schedule,
  })
  clock.start()
  scheduler.step()
  assert.equal(clock.running, false)
  assert.equal(scheduler.pending(), 0, '停止后不应再排下一帧')
})
