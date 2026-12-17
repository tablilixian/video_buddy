/**
 * WN-10 · 作者 3D 脚本纯度预检（Layer 2）。
 *
 * 为什么必须上 AST 而不是正则：方案 §3.5 判「作者脚本不可预检」的三件事——
 *   ① 双写 `currentTime`：正则分不出 `el.currentTime = t` 和页面展示的文案字符串；
 *   ② 双发 ack：正则分不出 `parent.postMessage(...)` 是在 runtime 里还是作者脚本里；
 *   ③ renderer 参数漂移：`antialias:true` / `setPixelRatio(devicePixelRatio)` 会掉位级确定性，
 *      而它们藏在对象字面量与调用实参里，字符串匹配只会大面积误报。
 * TypeScript 6.0.3 compiler API 仅在开发环境可用；打包产物里不分发编译器，
 * 此时 WN-10 降级跳过，绝不在启动期抛 ERR_MODULE_NOT_FOUND。
 *
 * 规则只在 `data-wn-three` 镜生效：非 3D 镜的作者脚本（纯 CSS 动画页可能有少量 <script>）
 * 不受新规则约束——零回归优先。
 *
 * 职责边界：随机源 / 时间驱动仍归 WN-02（正则够用且判据已稳）；本规则只抓 WN-02 判不出的
 * 「接口契约」类违规，避免同一条违规在回执里报两遍。
 */
import { createRequire } from 'node:module'
import type * as TypeScript from 'typescript'
import type { PreflightRule, RuleOutcome } from '../preflight.js'
import type { HtmlDocument } from '../document.js'

const requireTypeScript = createRequire(import.meta.url)
let cachedTypeScript: typeof TypeScript | undefined
let typescriptLoaded = false

/** Load the compiler API lazily: dev builds have it, packaged runtimes do not. */
function getTypeScript(): typeof TypeScript | undefined {
  if (!typescriptLoaded) {
    typescriptLoaded = true
    try {
      cachedTypeScript = requireTypeScript('typescript') as typeof TypeScript
    } catch {
      cachedTypeScript = undefined
    }
  }
  return cachedTypeScript
}

export interface PurityViolation {
  readonly kind: string
  readonly message: string
}

/** 镜页声明脚本驱动 3D 的标记（与 inject-runtime.ts 的 THREE_SCENE_ATTR 同值，避免导入成环）。 */
const THREE_SCENE_ATTR = 'data-wn-three'

/** 作者脚本必须暴露的入口。runtime 只认这个，作者碰时间轴/发 ack 都是越界。 */
const RENDER_ENTRY = '__wn3d'

const isPropertyNamed = (node: TypeScript.Node, name: string): boolean => {
  const ts = getTypeScript()
  if (ts === undefined) return false
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text === name
  }
  if (ts.isElementAccessExpression(node)) {
    const key = node.argumentExpression
    return ts.isStringLiteral(key) ? key.text === name : ts.isNumericLiteral(key) ? key.text === name : false
  }
  return false
}

/** 扫一段作者脚本，返回接口契约违规。纯函数，不改输入。 */
export function analyzeScriptPurity(code: string): PurityViolation[] {
  const ts = getTypeScript()
  if (ts === undefined) return []
  const source = ts.createSourceFile('scene.js', code, ts.ScriptTarget.ES2020, true, ts.ScriptKind.JS)
  const hits: PurityViolation[] = []
  const add = (kind: string, message: string): void => {
    if (!hits.some((hit) => hit.kind === kind)) hits.push({ kind, message })
  }

  const visit = (node: TypeScript.Node): void => {
    // ① 时间轴双写：任何对 *.currentTime 的赋值/自增，或调用 document.getAnimations 后改时间。
    //    runtime 独占动画时间轴；作者再写一次 → 两处 currentTime 打架，driftMs 校验失效。
    if (ts.isBinaryExpression(node)
      && (node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        || node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken
        || node.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken)
      && isPropertyNamed(node.left, 'currentTime')) {
      add('timeline-double-write', '作者脚本写 `currentTime`：时间轴由注入 runtime 独占；只暴露 renderAt(t)')
    }
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
      && isPropertyNamed(node.operand, 'currentTime')) {
      add('timeline-double-write', '作者脚本改 `currentTime`：时间轴由注入 runtime 独占；只暴露 renderAt(t)')
    }

    // ② ack 双发：作者自己调 postMessage → 一帧两个 ack，judgeSeekAck 取最后一个会误判。
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'postMessage') {
      add('ack-double-send', '作者脚本调 `postMessage()`：ack 只能由 runtime 发；作者只暴露 renderAt(t)')
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && isPropertyNamed(node.expression, 'postMessage')) {
      add('ack-double-send', '作者脚本调 `*.postMessage()`：ack 只能由 runtime 发；作者只暴露 renderAt(t)')
    }

    // ③ renderer 参数漂移：antialias / alpha 开启、setPixelRatio 用挂钟设备比 → 同帧幂等掉档。
    if (ts.isNewExpression(node) && /WebGLRenderer/u.test(node.expression.getText(source))) {
      const options = node.arguments?.[0]
      if (options !== undefined && ts.isObjectLiteralExpression(options)) {
        for (const property of options.properties) {
          if (!ts.isPropertyAssignment(property)) continue
          const key = ts.isIdentifier(property.name) ? property.name.text : ts.isStringLiteral(property.name) ? property.name.text : ''
          if ((key === 'antialias' || key === 'alpha') && property.initializer.kind === ts.SyntaxKind.TrueKeyword) {
            add('renderer-unstable', `WebGLRenderer 的 \`${key}:true\` 破坏位级确定性；固定 antialias:false / alpha:false`)
          }
        }
      }
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && isPropertyNamed(node.expression, 'setPixelRatio')) {
      add('renderer-unstable', '`setPixelRatio()` 按设备比缩放，跨机不同帧；renderer 参数固定进 runtime')
    }

    ts.forEachChild(node, visit)
  }
  visit(source)

  // ④ 入口缺失：声明了 3D 却没暴露 __wn3d.renderAt，runtime 每帧会静默不渲染。
  //    这里用去注释/字符串后的轻量判据（AST 已 above 处理语义违规，这条只需确认符号在）。
  const cleaned = code.replace(/\/\*[\s\S]*?\*\//gu, ' ').replace(/\/\/[^\n]*/gu, ' ')
  if (cleaned.includes(RENDER_ENTRY) && !/\brenderAt\b/u.test(cleaned)) {
    add('missing-render-at', '声明了 `window.__wn3d` 但没有 `renderAt(t)`：runtime 每帧无画面可渲')
  }

  return hits
}

/** 脚本里有没有暴露 __wn3d（用于区分作者脚本与内联库，交给 WN-02 做豁免）。 */
export function declaresWn3d(code: string): boolean {
  return /\b__wn3d\b/u.test(code)
}

export const WN_10_RULE: PreflightRule = {
  id: 'WN-10',
  label: '3D 作者脚本接口契约',
  severity: 'error',
  run(context): RuleOutcome {
    const doc: HtmlDocument = context.doc
    if (!new RegExp(`\\b${THREE_SCENE_ATTR}\\b(?:\\s*=|\s*>|\\s/)`, 'u').test(doc.html)) {
      return { ok: true, detail: '非 3D 镜，脚本契约不适用' }
    }
    if (getTypeScript() === undefined) {
      return { ok: true, detail: 'WN-10 skipped: TypeScript compiler unavailable in this runtime' }
    }
    const hits: PurityViolation[] = []
    for (const block of doc.scripts) {
      if (block.src !== undefined || block.text.trim() === '') continue
      hits.push(...analyzeScriptPurity(block.text))
    }
    if (hits.length > 0) {
      const unique = [...new Map(hits.map((hit) => [hit.kind, hit])).values()]
      return {
        ok: false,
        detail: `3D 脚本违反接口契约 ${String(unique.length)} 类：${unique.map((hit) => hit.message).join('；')}`,
      }
    }
    return { ok: true, detail: '3D 脚本只暴露 renderAt(t)，未碰时间轴/ack/renderer 参数' }
  },
}
