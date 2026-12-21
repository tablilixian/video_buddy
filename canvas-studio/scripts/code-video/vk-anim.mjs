/**
 * 从 Admuse 原生代码视频资产翻译过来的时间轴纯函数（ESM，构建期用）。
 *
 * 来源（只翻译语义，不搬运运行时代码）：
 * - `admuse-video/examples/native-code/anim.js`：seg / ease / keys / beat / level / type / rand
 * - `admuse-video/samples/canvas/vk-261204-1502-6d70/code/page.js`：keys / steps 的默认缓动（inOut）
 *
 * 为什么需要它：web-native 逐镜页面禁止写脚本（WN-02），运行时只认 CSS `@keyframes`。
 * 因此把 Admuse 的「t 的纯函数」搬到**构建期**——转换器用它采样 `keys()` 曲线，再把采样点
 * 简化成 CSS 关键帧；页面产物里没有脚本、没有 `requestAnimationFrame`，仍然可被
 * `getAnimations()` 枚举并逐帧 seek。
 */

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const lerp = (a, b, p) => a + (b - a) * p
export const mix = (a, b, p) => (Array.isArray(a) ? a.map((v, i) => lerp(v, b[i], p)) : lerp(a, b, p))

/** t 在 [a, b] 内的进度 0..1；之前 0、之后 1（与 anim.js 的 seg 同口径）。 */
export const seg = (t, a, b) => clamp((t - a) / ((b - a) || 1e-6))

/** 与 anim.js / page.js 的 EASE 表一致（page.js 的 keys 默认用 inOut）。 */
export const ease = {
  linear: (p) => p,
  in: (p) => p * p * p,
  out: (p) => 1 - Math.pow(1 - p, 3),
  inOut: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
  smooth: (p) => p * p * (3 - 2 * p),
  outBack: (p) => {
    const c = 1.70158
    return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2)
  },
  outElastic: (p) => (p === 0 || p === 1
    ? p
    : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * (2 * Math.PI / 3)) + 1),
  outBounce: (p) => {
    const n = 7.5625
    const d = 2.75
    if (p < 1 / d) return n * p * p
    if (p < 2 / d) return n * (p -= 1.5 / d) * p + 0.75
    if (p < 2.5 / d) return n * (p -= 2.25 / d) * p + 0.9375
    return n * (p -= 2.625 / d) * p + 0.984375
  },
}

const easeOf = (name) => (typeof name === 'function' ? name : ease[name] ?? ease.inOut)

/**
 * 关键帧插值：`[[t, v], [t, v, 'outBack'], ...]` → `t => v`。
 * 与 page.js `keys()` 一致：段内缓动取「到达该帧」的第三项，默认 inOut。
 */
export function keys(list, { smooth = false } = {}) {
  const k = [...list].sort((a, b) => a[0] - b[0])
  if (k.length === 0) throw new Error('vk-anim.keys 至少要一个关键帧')
  return (t) => {
    if (t <= k[0][0]) return k[0][1]
    if (t >= k[k.length - 1][0]) return k[k.length - 1][1]
    let i = 0
    while (t > k[i + 1][0]) i += 1
    const [t0, v0] = k[i]
    const [t1, v1, e] = k[i + 1]
    const p = (smooth ? ease.linear : easeOf(e))((t - t0) / ((t1 - t0) || 1e-6))
    return mix(v0, v1, p)
  }
}

/** 离散状态：`[[t, 'solid'], ...]` 取最后一个已到点的值（page.js `steps()` 同口径）。 */
export function steps(list) {
  const k = [...list].sort((a, b) => a[0] - b[0])
  return (t) => {
    let v = null
    for (const [at, s] of k) {
      if (t + 1e-9 >= at) v = s
    }
    return v
  }
}

/** 按编号取稳定伪随机 0..1（anim.js `rand(n)` 同口径，构建期展开用）。 */
export function rand(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/** 打字机：从 start 秒起每秒 cps 个字，返回此刻已打出的文字（anim.js `type()` 同口径）。 */
export function type(text, t, start, cps = 8) {
  return Array.from(text).slice(0, Math.max(0, Math.floor((t - start) * cps))).join('')
}
