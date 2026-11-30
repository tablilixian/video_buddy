/**
 * CV-497（K3）· `particleField` 散粒粒子数学（纯函数，零 Remotion 依赖 —— Host 可算、
 * `node --test` 可覆盖）。网页正本：雪橇实验的沙粒层（干沙散粒独立 jitter / 湿沙抱团
 * breath + 逐点错相位）。
 *
 * ## 确定性铁律
 *
 * **禁 Math.random**：每粒的基准位与相位由 `hash(seed + index)` 派生 —— 同一份 manifest
 * （同 seed）渲染两次逐帧逐字节一致（capability-bench H4 口径）。hash 用 FNV-1a 32 位，
 * 输出归一化到 [0,1)。
 *
 * ## 两态语义（对应网页双面板）
 *
 * - `scatter`（干沙）：粒子均匀散布盒内，逐点 **jitter**（位置小幅游走）—— 「分散、跳动」；
 * - `cluster`（湿沙）：粒子聚成 4 团（团心 hash 派生），逐点 **breath**（原地缩放呼吸 +
 *   明暗起伏）——「连接成团」。
 */

export const PARTICLE_FIELD_DEFAULTS = {
  dotPx: 8,
  periodSec: 1.4,
  jitterAmp: 1.4,
  breathAmp: 0.16,
  clusterCount: 4,
} as const

/**
 * FNV-1a 32 位 → [0,1) 的确定性哈希（同输入永远同输出）。
 *
 * CV-497 修复（K3）：裸 FNV-1a 的末字符差 1（如 `:ox` vs `:oy`）只让结果恒定差
 * `0x01000193/2^32≈0.0039` —— x/y 因此 y≈x±0.0039、相关系数 0.895，散布退化成
 * 一条斜线。末尾追加 MurmurHash3 fmix32 雪崩混合，把末字符的 1 位差充分扩散到
 * 全 32 位，x/y 恢复独立；确定性不变（仍无 Math.random、同输入同输出）。
 */
function hash01(seed: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  // MurmurHash3 fmix32 finalizer（雪崩）——消除末字符局部相关。
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  // 无符号化后归一化（>>>0 保证非负；2^32 为模）。
  return (h >>> 0) / 0x100000000
}

/**
 * 逐粒确定性参数表（基准位 + 相位 + 特征频率偏移）。
 *
 * @param seed 相位表种子（缺省用 track.id —— 同轨同表，跨帧恒定）
 * @param count 粒数
 * @param distribution `scatter` = 盒内均匀散布；`cluster` = 4 团簇（团心 + 团内偏移全 hash 派生）
 * @returns 每粒 { x, y }（盒内归一化 0–1）与 phase（[0,1) 相位）、freq（频率个性偏移 0.75–1.25）
 */
export function particleFieldParticles(
  seed: string,
  count: number,
  distribution: 'scatter' | 'cluster',
): { x: number; y: number; phase: number; freq: number }[] {
  const out: { x: number; y: number; phase: number; freq: number }[] = []
  const clusterCenters: { x: number; y: number }[] = []
  for (let i = 0; i < count; i++) {
    const h = (suffix: string): number => hash01(`${seed}:${i}:${suffix}`)
    const phase = h('phase')
    const freq = 0.75 + h('freq') * 0.5
    let x: number
    let y: number
    if (distribution === 'cluster') {
      // 团簇：粒子的团号 hash 派生；团心分布在中心四周（固定 45° 网格 + hash 半径抖动），
      // 团内偏移 hash 派生 —— 「连接成团」但团与团、粒与粒不重合。
      const clusterIndex = Math.floor(h('cluster') * PARTICLE_FIELD_DEFAULTS.clusterCount)
      if (clusterCenters.length < PARTICLE_FIELD_DEFAULTS.clusterCount) {
        const angle = (clusterIndex / PARTICLE_FIELD_DEFAULTS.clusterCount) * Math.PI * 2 + h(`cx${clusterIndex}`) * 0.6
        const radius = 0.10 + h(`cr${clusterIndex}`) * 0.14
        clusterCenters[clusterIndex] = { x: 0.5 + Math.cos(angle) * radius, y: 0.5 + Math.sin(angle) * radius * 0.72 }
      }
      const center = clusterCenters[clusterIndex] ?? { x: 0.5, y: 0.5 }
      x = center.x + (h('ox') - 0.5) * 0.16
      y = center.y + (h('oy') - 0.5) * 0.12
    } else {
      x = h('ox')
      y = h('oy')
    }
    out.push({ x: Math.min(0.98, Math.max(0.02, x)), y: Math.min(0.98, Math.max(0.02, y)), phase, freq })
  }
  return out
}

/** 单粒在本地帧 `frame`（fps 换算秒）处的读数：位移（px，设计基准）+ 缩放 + 不透明度。 */
export function particleDotState(
  particle: { phase: number; freq: number },
  frame: number,
  fps: number,
  motion: 'jitter' | 'breath',
  opts: { periodSec: number; jitterAmp: number; breathAmp: number },
): { dx: number; dy: number; scale: number; alpha: number } {
  const t = (frame / Math.max(1, fps)) / opts.periodSec * Math.PI * 2 * particle.freq + particle.phase * Math.PI * 2
  if (motion === 'breath') {
    // 抱团呼吸：原地不动，缩放 + 明暗起伏（网页 grainBreath / grain-wet 的语义）。
    const wave = Math.sin(t)
    return { dx: 0, dy: 0, scale: 1 + wave * opts.breathAmp, alpha: 0.55 + 0.45 * (0.5 + 0.5 * wave) }
  }
  // 散粒游走：小幅位置游走（jitter）+ 轻微缩放（网页 grainJitter 的语义）。
  return {
    dx: Math.sin(t) * opts.jitterAmp,
    dy: Math.cos(t * 0.83) * opts.jitterAmp * 0.8,
    scale: 1 + Math.sin(t * 1.17) * opts.breathAmp * 0.9,
    alpha: 1,
  }
}
