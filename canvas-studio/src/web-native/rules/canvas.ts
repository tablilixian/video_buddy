/**
 * WN-05 画幅合法（CV-500 · T-04）。
 *
 * 判据只做一件事：**页面自称的画幅与分镜画幅对不上就拒**。
 *
 * 为什么不是「验证 body 不滚动」（文档 §5 的字面写法）：静态读源码证明不了「不溢出」——
 * 真实的溢出取决于字体、内容长度、渲染窗口尺寸，只有真起窗口量 `scrollWidth` 才知道。
 * 那条判据已经由 T-13 的宿主断言覆盖（首帧 `innerWidth === 画幅` + 偶数校验），
 * 在这里再写一遍只会造出一个「看起来在查、其实永远绿」的假规则。
 *
 * 于是本规则负责**能静态判死的那一半**：竖向镜写成横版画幅（1080×1920 的页面渲进
 * 1920×1080 的窗口）是最常见的翻车，而且一定能从源码看出来。
 */
import type { PreflightRule, RuleOutcome } from '../preflight.js'

export const WN_05_RULE: PreflightRule = {
  id: 'WN-05',
  label: '画幅合法',
  severity: 'error',
  run(context): RuleOutcome {
    const { doc, canvas } = context
    const declared = doc.declaredCanvas
    if (declared === undefined) {
      // 不声明不算错：渲染窗口自己定画幅，页面按 100% 铺满也是合法写法。
      // 但要留一句，免得「没声明」被当成「对上了」。
      return {
        ok: true,
        detail: `页面未声明画幅（按渲染窗口 ${String(canvas.width)}×${String(canvas.height)}）；溢出与滚动由宿主首帧断言兜`,
      }
    }
    if (declared.width !== canvas.width || declared.height !== canvas.height) {
      return {
        ok: false,
        detail: `页面声明 ${String(declared.width)}×${String(declared.height)}（${doc.declaredCanvasSource ?? '未知来源'}），`
          + `分镜画幅是 ${String(canvas.width)}×${String(canvas.height)}`,
      }
    }
    return { ok: true, detail: `声明画幅与分镜一致（${String(declared.width)}×${String(declared.height)}）` }
  },
}
