/**
 * BGRA → I420(yuv420p) 的纯函数（CV-500 · T-29，D-24 实测落法）。
 *
 * ## 为什么不是 worker
 *
 * `scripts/probe/web-native-worker-encode.probe.mjs` 真测（libx264 ultrafast）：
 * 1080p bgra 直喂 7.7ms/帧（写管道阻塞 431ms）、主线程转 yuv 6.5ms/帧（阻塞 94ms）、
 * worker 转 yuv 9.4ms/帧（0.82×）；4K 40.6 / 26.7（1.52×）/ 37.8（1.07×）。
 * worker 多一次 33MB 线程拷贝把收益吃光 ⇒ **预转 yuv 留在主线程**，不写 worker。
 *
 * ## 色彩口径
 *
 * 与 ffmpeg 的 `bgra→yuv420p` 同 BT.601 全范围近似（探针同款公式）。偶数尺寸是
 * yuv420 的硬前提，奇数在这里直接拒 —— 让 encode 层的 `outputSizeOf` 去兜是错层。
 *
 * `dst` 可复用：逐帧编码时每帧新建 33MB（4K）会让 GC 把吞吐优势吃回去。
 */
import { throwError } from '../error-system.js'

/** I420 的字节数：Y 平面 w*h，U/V 各 w*h/4。 */
export function i420BytesOf(width: number, height: number): number {
  return width * height * 3 / 2
}

/**
 * BGRA → I420。返回 `dst`（给了）或新分配的缓冲，布局 = Y 全平面 + U 平面 + V 平面。
 * 输入长度不符 / 奇数尺寸 / 目标缓冲尺寸不符都直接抛，不静默裁帧。
 */
export function bgraToI420(src: Uint8Array, width: number, height: number, dst?: Uint8Array): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0
    || width % 2 !== 0 || height % 2 !== 0) {
    throwError('CS-WEB-002', { detail: `yuv420 画幅必须是正偶数，收到 ${String(width)}×${String(height)}` })
  }
  if (src.length !== width * height * 4) {
    throwError('CS-WEB-001', { detail: `BGRA 帧尺寸不符：需要 ${String(width * height * 4)} 字节，收到 ${String(src.length)}` })
  }
  const expected = i420BytesOf(width, height)
  const out = dst ?? new Uint8Array(expected)
  if (out.length !== expected) {
    throwError('CS-WEB-001', { detail: `I420 目标缓冲尺寸不符：需要 ${String(expected)} 字节，收到 ${String(out.length)}` })
  }

  const ySize = width * height
  const cSize = ySize / 4
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4
    const yRow = y * width
    for (let x = 0; x < width; x += 1) {
      const at = row + x * 4
      out[yRow + x] = ((66 * src[at + 2]! + 129 * src[at + 1]! + 25 * src[at]! + 128) >> 8) + 16
    }
  }
  let uAt = ySize
  let vAt = ySize + cSize
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      // 色度是 2×2 块的平均，不是左上角一个像素。只取左上角时，带横纹的页面
      // （绿带/细线）色度能差几十 ⇒ 编码后 SSIM 从 0.99 掉到 0.90（真测踩过）。
      let bSum = 0
      let gSum = 0
      let rSum = 0
      for (let dy = 0; dy < 2; dy += 1) {
        for (let dx = 0; dx < 2; dx += 1) {
          const at = ((y + dy) * width + x + dx) * 4
          bSum += src[at]!
          gSum += src[at + 1]!
          rSum += src[at + 2]!
        }
      }
      // 直接在累加域算（4×256 = 1024），不先四舍五入到单像素再算 —— 中间取整
      // 会让色度偏 1，带绿带图案的 SSIM 从 0.994 掉到 0.9776（真测踩过）。
      out[uAt] = ((-38 * rSum - 74 * gSum + 112 * bSum + 128 * 4) >> 10) + 128
      out[vAt] = ((112 * rSum - 94 * gSum - 18 * bSum + 128 * 4) >> 10) + 128
      uAt += 1
      vAt += 1
    }
  }
  return out
}
