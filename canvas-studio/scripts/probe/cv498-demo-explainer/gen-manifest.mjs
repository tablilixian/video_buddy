#!/usr/bin/env node
/**
 * CV-498 首实证用例 · 65s 雪橇阻力演示（demo-explainer 配方 + ANA1 双面板）。
 *
 * ## 它证明什么
 *
 * 1. 新配方 `demo-explainer` 的 6 段骨架能直接产出合法 manifest（零素材、65s）；
 * 2. ANA1 的双面板（干沙 / 湿沙）确实是**同一份 DEM1 逻辑的两份参数化实例** ——
 *    左右两套 `keys / span / 粒子形态` 只靠段 `data` 区分；
 * 3. 「改 data 参数画面必变」：`--variant=mutated` 只改三处 data（subject 周期 /
 *    demo 周期 / 右面板位移与粒子），其余逐字段相同 ⇒ 两次渲染的像素差就是
 *    参数驱动力的直接证据。
 *
 * ## 段表（65s，交接 §2 任务 5）
 *
 * hook 5s / subject 12s / demo 15s / analogy 15s / anchor 10s / outro 8s。
 * 配方的官方权重是 10/20/25/25/12/8（百分比）；本用例按实证段表重编 —— 权重即秒数。
 *
 * 用法：
 *   node scripts/probe/cv498-demo-explainer/gen-manifest.mjs [--variant=baseline|mutated]
 * 产物：/tmp/cs-cv498-sled/<variant>.json（+ 打印时间轴 / 轨数 / 校验结论）
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateManifest } from '../../../lib/remotion/manifest.js'
import { planRecipe, RECIPES } from '../../../lib/remotion/recipes.js'

const here = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = '/tmp/cs-cv498-sled'

const variantArg = process.argv.find((arg) => arg.startsWith('--variant='))
const variant = (variantArg ?? '--variant=baseline').split('=')[1]
const mutated = variant === 'mutated'

const FPS = 30
const TOTAL_SEC = 65

/** 网页正本（sled-friction-experiment.html）：干沙走走停停的累计位移（画布 % 3.6）。 */
const DRY_KEYS = [
  [0, 0], [0.18, 0.194], [0.26, 0.194], [0.44, 0.472],
  [0.52, 0.472], [0.72, 0.806], [0.8, 0.806], [1, 1],
]
/** 湿沙匀速（网页 haulWet）。 */
const WET_KEYS = [[0, 0], [1, 1]]

/** 65s 段表（秒 = 权重）。 */
const SLED_WEIGHTS = [5, 12, 15, 15, 10, 8]

const DRY = {
  title: '干沙',
  caption: '推开沙子也要用力',
  color: '#dcb168',
  softColor: 'rgba(220,177,104,0.65)',
  path: 'line',
  span: 0.09,
  periodSec: 3.6,
  arrowLen: 12,
  keys: DRY_KEYS,
  count: 110,
  distribution: 'scatter',
  motion: 'jitter',
  dotPx: 6,
  flow: 0.6,
}

const WET = {
  title: '适量湿沙',
  caption: '所需拉力降低',
  color: '#5fb6dc',
  softColor: 'rgba(95,182,220,0.65)',
  path: 'line',
  // 湿沙阻力小 ⇒ 同样推力走得更远（干沙 0.09 / 湿沙 0.26）。位移差同时把 ML-04
  // （「动画长但位移极小」）压掉——判据要求 movementMagnitude ≥ 10（≈100px/960）。
  span: mutated ? 0.36 : 0.26,
  periodSec: 3.6,
  arrowLen: 9,
  keys: WET_KEYS,
  count: mutated ? 180 : 70,
  distribution: mutated ? 'scatter' : 'cluster',
  motion: mutated ? 'jitter' : 'breath',
  dotPx: 6,
  flow: -0.8,
}

const SEGMENT_DATA = {
  subject: {
    path: 'line',
    span: 0.24,
    periodSec: mutated ? 1.2 : 3,
    arrowLen: 10,
    count: 0,
  },
  demo: {
    path: 'line',
    span: 0.34,
    periodSec: 3.6,
    arrowLen: 8,
    keys: DRY_KEYS,
    count: 120,
    distribution: 'scatter',
    motion: 'jitter',
    flow: 0.6,
  },
  analogy: {
    panel: 'orbit',
    ratioText: 'F ∝ 前方堆沙量',
    accentA: '#dcb168',
    accentB: '#5fb6dc',
    left: DRY,
    right: WET,
  },
  // copy 含数值事实（「降约 50%」）⇒ 按 B4 口径必须声明来源；值取自正本网页的实测换算。
  anchor: {
    dataSource: 'sled-friction-experiment.html 正本实测（干沙/湿沙 累计位移换算所需拉力）',
  },
}

const COPY = {
  hook: '拉雪橇的人，为什么要往沙上浇水？',
  subject: '同一块石头、同一批人 —— 只换脚下的沙',
  demo: '干沙：走两步就得停一下',
  analogy: '不是把石头变轻，而是减少阻力',
  anchor: '所需拉力:降约 50%；前方堆沙:明显减少',
  outro: '先换介质，再谈加力 —— 依据：阿姆斯特丹大学 2014',
}

/** 65s 段表配方：官方配方 + 三处 data（实证题材）。 */
function sledRecipe() {
  const base = RECIPES['demo-explainer']
  return {
    ...base,
    segments: base.segments.map((segment, index) => ({
      ...segment,
      weight: SLED_WEIGHTS[index] ?? segment.weight,
      copy: COPY[segment.id] ?? segment.copy,
      ...(SEGMENT_DATA[segment.id] === undefined ? {} : { data: SEGMENT_DATA[segment.id] }),
    })),
  }
}

const recipe = sledRecipe()
const plan = planRecipe({ recipe, totalFrames: TOTAL_SEC * FPS, fps: FPS, accentColor: '#4f9cf9' })
const manifest = {
  id: `sled-friction-${variant}`,
  meta: {
    title: '雪橇阻力演示（干沙 vs 湿沙）',
    width: 1920,
    height: 1080,
    fps: FPS,
    durationInFrames: TOTAL_SEC * FPS,
    backgroundColor: '#0d1322',
  },
  tracks: plan.tracks,
}

const validation = validateManifest(manifest)
mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(join(OUT_DIR, `${variant}.json`), JSON.stringify(manifest, null, 1))

const animateSegments = manifest.tracks.reduce((sum, track) => sum + (Array.isArray(track.animate) ? track.animate.length : 0), 0)
console.log(`✅ ${variant} → ${join(OUT_DIR, `${variant}.json`)}`)
console.log('timeline', plan.timeline.map((entry) => `${entry.id}:${entry.startFrame}+${entry.durationInFrames}`).join(' '))
console.log('stats', {
  tracks: manifest.tracks.length,
  animateSegments,
  kilobytes: Math.round(JSON.stringify(manifest).length / 1024),
  ok: validation.ok,
  errors: validation.errors.slice(0, 5),
  warnings: validation.warnings.length,
})
if (!validation.ok) process.exitCode = 1
void here
