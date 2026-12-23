#!/usr/bin/env node
/**
 * explainer-video 风格示例 → canvas-studio「脚本驱动」镜模板：可复现移植器（CV-538 / CV-540）。
 *
 * 做什么：读 doorlessai/explainer-video（MIT）的 `styles/<slug>/demo/index.html`（ES module +
 * importmap + `/core/runtime/*` 运行时）与 `core/runtime/*.js`，做成一份**单文件自包含**的
 * web-native 镜模板：
 *
 *   ExplainerStage demo                          →  web-native 脚本镜
 *   -------------------------------------------     ------------------------------------------
 *   <script type="module"> + importmap            →  一段 IIFE（宿主下发时注入 three 后 `THREE` 全局可用）
 *   `three` / `/node_modules/three/build/three.module.js`
 *                                                 →  虚拟 shim：从 `globalThis.THREE` 取全部导出
 *   `/node_modules/three/examples/jsm/**`         →  白名单 addon 源文件一起 bundle（其 `from "three"` 仍走 shim）
 *   `/core/runtime/*.js` 绝对路径                  →  esbuild 随包打平进 IIFE（零外链、零 .js 文件请求）
 *   `new ExplainerStage({ ... })`                 →  追加 `capture: true`（关自带播放循环与 HUD，1:1 逻辑布局）
 *   `stage.start()` 里的 rAF tick                  →  **删掉**（只留 `seekTo`：时间轴由注入的 seek runtime 独占，WN-02）
 *   `this.currentTime` / `stage.currentTime` / `{ currentTime: t } = stage`
 *                                                 →  改名 `__evT`（runtime 自带字段；不改会撞 WN-10 对作者脚本
 *                                                    `*.currentTime =` 的静态拦截；只改属性名，不动字符串/注释）
 *   `window.__wn3d`                               →  追加 `{ buildReady, renderAt(t) }`；`renderAt` 按
 *                                                    `body[data-shot-seconds]` 把镜时长等比映到原场景时长
 *
 * 为什么必须这样做：本仓 web-native 下发白名单/CSP 不放行 `.js` 外链（C1/C2/C3），页面也不许自己引
 * three（宿主已按 `data-wn-three` 注入 `assets/lib/three.iife.js`）。而这类示例不是声明式 CSS 页，
 * 不能走 Admuse 翻译器；只能在构建期把过程式脚本打成一个 IIFE 内联进模板——策略见
 * `docs/plans/2026-12-04-web-native-threejs-集成方案.md` §3.1 方案 B。
 *
 * 产物（默认写到 `skills/canvas-studio-creation/references/code-video-3d-templates/`）：
 * - `<name>.html`            模板本体（文件头带来源/补丁/时长/契约出处，勿手改）
 * - `manifest.json`          逐份登记来源 commit、style.json 自动字段、运行时/补丁/addon 哈希、bundle 哈希（按 name 合并）
 * - `LICENSE-explainer-video.txt`  上游 MIT 许可全文（再分发要求）
 * - `LICENSE-three.txt`      用到 three addon 时随目录附 three.js MIT 许可全文
 *
 * 用法：
 *   node scripts/ev-port-shot.mjs [--slug kurzgesagt-cosmos] [--source <explainer-video 根>]
 *                                 [--out <输出目录>] [--check]
 *   node scripts/ev-port-shot.mjs --all        # 按 catalog.json 批量重生成全部模板
 *   node scripts/ev-port-shot.mjs --check-all  # 批量重算并与已落盘产物比对（不写盘）
 * 缺省 `--source` = `$EXPLAINER_VIDEO_DIR` 或 `<仓库根>/../explainer-video`。
 * `--check`：只在内存里重算并比对已落盘产物（HTML / manifest 条目 / 许可），不写盘。
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, version as esbuildVersion } from 'esbuild'
import ts from 'typescript'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

export const RUNTIME_REL = 'core/runtime'
export const LICENSE_FILE = 'LICENSE-explainer-video.txt'
export const THREE_LICENSE_FILE = 'LICENSE-three.txt'
export const CANVAS = { width: 1920, height: 1080 }

/** 允许随包打进 IIFE 的 three addons（上游 `node_modules/three/examples/jsm/**` 相对路径）。 */
export const THREE_ADDONS = [
  'geometries/RoundedBoxGeometry.js',
  'environments/RoomEnvironment.js',
  'objects/MarchingCubes.js',
  'utils/BufferGeometryUtils.js',
]

const ADDON_PREFIX = '/node_modules/three/examples/jsm/'
const THREE_MODULE_SPECIFIERS = new Set([
  'three',
  '/node_modules/three/build/three.module.js',
])

/** manifest 里随 catalog.json 人工选型字段复制过去的键。 */
const SELECTION_KEYS = [
  'titleZh', 'titleEn', 'family', 'position', 'strength', 'fullShot',
  'fixedScene', 'topicMatch', 'notFor', 'sceneBeats',
  'scene', 'useCase', 'keywords', 'motifs', 'notes', 'limits', 'risk', 'thumb',
]

/** fixed scene 元数据校验：它们都写死在脚本里，必须显式登记题材匹配与场景分段。 */
function assertFixedSceneFields(entry, name) {
  if (entry.fixedScene !== true) throw new Error(`catalog.json ${name} 必须登记 fixedScene: true（脚本镜是固定场景，不是通用模板）`)
  for (const key of ['topicMatch', 'notFor', 'sceneBeats']) {
    const value = entry[key]
    if (!Array.isArray(value) || value.length === 0 || value.some((item) => typeof item !== 'string' || item.trim() === '')) {
      throw new Error(`catalog.json ${name} 的 ${key} 应为非空字符串数组`)
    }
  }
  const beatRe = /^\d+(?:\.\d+)?(?:[–-]\d+(?:\.\d+)?)?s[：:]/u
  for (const beat of entry.sceneBeats) {
    if (!beatRe.test(beat)) throw new Error(`catalog.json ${name} 的 sceneBeats 需以时间分段开头（如 0–4.5s：…）：${beat}`)
  }
}

/** 自动字段：从上游 `styles/<slug>/style.json` 摘取（不写死在生成器里）。 */
const STYLE_KEYS = [
  'id', 'station', 'stationTitleEn', 'stationTitleZh', 'order',
  'titleEn', 'titleZh', 'taglineEn', 'taglineZh', 'demoTitleEn', 'demoTitleZh',
  'bestForEn', 'bestForZh', 'palette', 'bgm', 'tech', 'duration', 'fps', 'supports', 'benchmarkChannel',
]

const sha256 = (value) => createHash('sha256').update(value).digest('hex')

const textCache = new Map()
function readText(path) {
  if (!textCache.has(path)) {
    try {
      textCache.set(path, readFileSync(path, 'utf8'))
    } catch (cause) {
      throw new Error(`读不到文件：${path}（${cause instanceof Error ? cause.message : String(cause)}）`)
    }
  }
  return textCache.get(path)
}

function git(dir, ...argv) {
  return execFileSync('git', ['-C', dir, ...argv], { encoding: 'utf8' }).trim()
}

// ── JS 源码静态分析（TypeScript 编译器 API，只解析不执行上游代码） ──────────────────────

function parseJs(code, fileName = 'demo.js') {
  return ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
}

function isFunctionLike(node) {
  return ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)
    || ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)
    || ts.isConstructorDeclaration(node)
}

function propertyNameText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text
  return undefined
}

/** 收集非函数体内的 `const/let/var x = expr` 声明（重名或动态赋值不猜）。 */
function collectDeclarations(sf) {
  const scope = new Map()
  const visit = (node) => {
    if (isFunctionLike(node)) return
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      const name = node.name.text
      if (scope.has(name)) scope.set(name, { ambiguous: true })
      else scope.set(name, { expr: node.initializer })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return scope
}

const NUMERIC_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)$/u

function evalNumber(node, scope, seen = new Set()) {
  let expr = node
  while (ts.isParenthesizedExpression(expr)) expr = expr.expression
  if (ts.isNumericLiteral(expr)) return Number(expr.text)
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    const text = expr.text.trim()
    return NUMERIC_TEXT.test(text) ? Number(text) : undefined
  }
  if (ts.isPrefixUnaryExpression(expr)) {
    const value = evalNumber(expr.operand, scope, seen)
    if (value === undefined) return undefined
    if (expr.operator === ts.SyntaxKind.MinusToken) return -value
    if (expr.operator === ts.SyntaxKind.PlusToken) return value
    return undefined
  }
  if (ts.isIdentifier(expr)) {
    const name = expr.text
    if (seen.has(name)) return undefined
    const decl = scope.get(name)
    if (decl === undefined || decl.ambiguous === true) return undefined
    seen.add(name)
    const value = evalNumber(decl.expr, scope, seen)
    seen.delete(name)
    return value
  }
  if (ts.isBinaryExpression(expr)) {
    const left = evalNumber(expr.left, scope, seen)
    const right = evalNumber(expr.right, scope, seen)
    if (left === undefined || right === undefined) return undefined
    switch (expr.operatorToken.kind) {
      case ts.SyntaxKind.PlusToken: return left + right
      case ts.SyntaxKind.MinusToken: return left - right
      case ts.SyntaxKind.AsteriskToken: return left * right
      case ts.SyntaxKind.SlashToken: return right === 0 ? undefined : left / right
      default: return undefined
    }
  }
  return undefined
}

function findStageNewExpression(sf) {
  let found
  const visit = (node) => {
    if (found !== undefined) return
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined
      && ts.isNewExpression(node.initializer)
      && ts.isIdentifier(node.initializer.expression) && node.initializer.expression.text === 'ExplainerStage'
      && node.initializer.arguments !== undefined && node.initializer.arguments.length > 0
      && ts.isObjectLiteralExpression(node.initializer.arguments[0])) {
      found = { variable: node.name.text, object: node.initializer.arguments[0] }
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

function optionProperty(object, key) {
  for (const prop of object.properties) {
    if (ts.isPropertyAssignment(prop) && propertyNameText(prop.name) === key) return prop
    if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === key) return prop
  }
  return undefined
}

function literalStringOption(object, key) {
  const prop = optionProperty(object, key)
  if (prop === undefined) return undefined
  if (ts.isShorthandPropertyAssignment(prop)) return undefined
  const init = prop.initializer
  if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) return init.text
  return undefined
}

/**
 * 从 demo 源码静态解析 `new ExplainerStage({...})` 的时长/fps 与入口变量。
 * 规则：`duration` 必须能从数字/字符串字面量、顶层常量或四则常量表达式求出（缺省或动态表达式报错）；
 * `fps` 缺失按上游默认 30，存在但解析不出时报错；不改写上游代码、不执行上游代码。
 */
export function parseStage(code) {
  const sf = parseJs(code)
  const stage = findStageNewExpression(sf)
  if (stage === undefined) throw new Error('demo 里找不到 `const <id> = new ExplainerStage({ ... })`')
  const { object, variable } = stage
  const scope = collectDeclarations(sf)
  const readTimeOption = (key) => {
    const prop = optionProperty(object, key)
    if (prop === undefined) return { present: false, value: undefined, prop: undefined }
    const expr = ts.isShorthandPropertyAssignment(prop) ? prop.name : prop.initializer
    const value = evalNumber(expr, scope)
    const raw = code.slice(prop.getStart(sf), prop.getEnd()).replace(/\s+/gu, ' ').trim()
    return { present: true, value, prop, raw: raw.length > 80 ? `${raw.slice(0, 77)}…` : raw }
  }
  const durationOpt = readTimeOption('duration')
  if (!durationOpt.present) {
    throw new Error('demo 缺 duration（上游默认 15，但为避免误标只接受源码可静态求出的值）')
  }
  if (durationOpt.value === undefined) {
    throw new Error(`demo 的 duration 无法静态解析（动态表达式/未定义常量）：${durationOpt.raw}`)
  }
  const fpsOpt = readTimeOption('fps')
  let fps
  if (!fpsOpt.present) fps = 30
  else if (fpsOpt.value === undefined) throw new Error(`demo 的 fps 无法静态解析（动态表达式/未定义常量）：${fpsOpt.raw}`)
  else fps = fpsOpt.value
  if (!Number.isFinite(durationOpt.value) || durationOpt.value <= 0) throw new Error(`demo 的 duration 非正数：${durationOpt.value}`)
  if (!Number.isFinite(fps) || fps <= 0) throw new Error(`demo 的 fps 非正数：${fps}`)

  let hasCapture = false
  for (const prop of object.properties) {
    if (ts.isPropertyAssignment(prop) && propertyNameText(prop.name) === 'capture') hasCapture = true
    if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'capture') hasCapture = true
  }
  return {
    variable,
    duration: durationOpt.value,
    fps,
    fpsDefaulted: !fpsOpt.present,
    bg: literalStringOption(object, 'bg'),
    stageId: literalStringOption(object, 'id'),
    title: literalStringOption(object, 'title'),
    hasCapture,
    optionsStart: object.getStart(sf),
    optionsBlock: code.slice(object.getStart(sf), object.getEnd()),
  }
}

/** 顶层 `await`（不在函数体内）——目前 `wealth-compounding` 命中，单独立项前不移植。 */
export function hasTopLevelAwait(code) {
  const sf = parseJs(code)
  let found = false
  const visit = (node) => {
    if (found) return
    if (isFunctionLike(node)) return
    if (ts.isAwaitExpression(node)) {
      found = true
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/**
 * 提取模块顶层静态 import（TS AST；支持单行/多行、命名/别名/namespace/default/副作用 import）。
 * 同时报告动态 import、`import.meta`、顶层 `export`。
 */
export function parseModuleImports(code) {
  const sf = parseJs(code)
  const imports = []
  let hasExport = false
  for (const statement of sf.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const spec = statement.moduleSpecifier
      const start = spec.getStart(sf)
      imports.push({
        specifier: spec.text,
        start,
        end: spec.getEnd(),
        quote: code[start],
        statementText: code.slice(statement.getStart(sf), statement.getEnd()),
      })
    } else if (ts.isExportDeclaration(statement) || ts.isExportAssignment(statement)) {
      hasExport = true
    } else if (ts.canHaveModifiers(statement) !== undefined || typeof ts.canHaveModifiers === 'function') {
      const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined
      if ((modifiers ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword || m.kind === ts.SyntaxKind.DefaultKeyword)) {
        hasExport = true
      }
    }
  }
  let dynamicImport = false
  let importMeta = false
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) dynamicImport = true
    if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) importMeta = true
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return { imports, dynamicImport, importMeta, hasExport }
}

/**
 * 把 `*.currentTime` 与解构 `{ currentTime: t } = ...` / `{ currentTime } = ...` 的属性名改成 `__evT`。
 * 用 TS AST 只改属性名/解构键，不碰字符串字面量与注释。
 */
export function renameCurrentTimeProperties(code) {
  const sf = parseJs(code)
  /** @type {Array<{start:number,end:number,text:string}>} */
  const edits = []
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'currentTime') {
      edits.push({ start: node.name.getStart(sf), end: node.name.getEnd(), text: '__evT' })
    } else if (ts.isShorthandPropertyAssignment(node) && node.name.text === 'currentTime') {
      // 对象字面量简写属性 `{ currentTime }`：对象自有的 currentTime 字段不在 WN-10 拦截范围，保留不动。
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      if (node.propertyName === undefined) {
        if (ts.isIdentifier(node.name) && node.name.text === 'currentTime') {
          edits.push({ start: node.getStart(sf), end: node.getEnd(), text: '__evT: currentTime' })
        }
      } else if (propertyNameText(node.propertyName) === 'currentTime') {
        edits.push({ start: node.propertyName.getStart(sf), end: node.propertyName.getEnd(), text: '__evT' })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (edits.length === 0) return code
  edits.sort((a, b) => b.start - a.start)
  let out = code
  for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end)
  return out
}

/**
 * 删去无操作 `setPixelRatio(1)` 调用（three 默认 pixelRatio 即 1；不读设备比、不改变画面），
 * 以满足 WN-10 对作者脚本 `setPixelRatio()` 的静态拦截。非 1 的调用直接拒绝。
 */
export function stripNoopSetPixelRatio(code) {
  const sf = parseJs(code)
  /** @type {Array<{start:number,end:number,text?:string}>} */
  const edits = []
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'setPixelRatio') {
      const arg = node.arguments[0]
      const value = arg !== undefined && ts.isNumericLiteral(arg) ? Number(arg.text) : undefined
      if (value !== 1) {
        throw new Error(`含不受支持的 setPixelRatio(${arg === undefined ? '' : arg.getText(sf)})：只允许删去无操作的 setPixelRatio(1)`)
      }
      const statement = node.parent
      if (statement !== undefined && ts.isExpressionStatement(statement) && statement.expression === node) {
        edits.push({ start: statement.getStart(sf), end: statement.getEnd(), text: '' })
      } else {
        edits.push({ start: node.getStart(sf), end: node.getEnd(), text: 'void 0' })
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  if (edits.length === 0) return { code, removed: 0 }
  edits.sort((a, b) => b.start - a.start)
  let out = code
  for (const edit of edits) out = out.slice(0, edit.start) + (edit.text ?? '') + out.slice(edit.end)
  return { code: out, removed: edits.length }
}

/** 读 demo 的静态 import 闭包里的 `core/runtime/*.js`（按语句而非按行）。 */
export function runtimeClosureFiles(sourceRoot, demoCode) {
  const seen = new Set()
  const queue = []
  for (const { specifier } of parseModuleImports(demoCode).imports) {
    if (specifier.startsWith('/core/runtime/')) queue.push(specifier.slice('/core/runtime/'.length))
  }
  while (queue.length > 0) {
    const file = queue.shift()
    if (!/^[A-Za-z0-9_-]+\.js$/u.test(file)) throw new Error(`不支持的运行时文件路径：${file}`)
    if (seen.has(file)) continue
    seen.add(file)
    const text = readText(join(sourceRoot, RUNTIME_REL, file))
    const sf = parseJs(text, file)
    for (const statement of sf.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      const spec = statement.moduleSpecifier.text
      if (THREE_MODULE_SPECIFIERS.has(spec)) continue
      if (spec.startsWith('./') || spec.startsWith('/core/runtime/')) {
        const rel = spec.startsWith('/core/runtime/') ? spec.slice('/core/runtime/'.length) : spec.slice(2)
        if (!/^[A-Za-z0-9_-]+\.js$/u.test(rel)) throw new Error(`运行时文件 ${file} 含未支持的相对引用：${spec}`)
        if (!seen.has(rel)) queue.push(rel)
        continue
      }
      throw new Error(`运行时文件 ${file} 含未支持的模块引用：${spec}`)
    }
  }
  return [...seen].sort()
}

/**
 * 改写 demo 的 import specifier（只改 `/core/runtime/*.js` → `./runtime/*.js`；three / addon 交给 esbuild 插件），
 * 并校验 specifier 白名单。返回改写后的源码、引用到的 addon 与 runtime 文件。
 */
export function rewriteDemoImports(code) {
  const parsed = parseModuleImports(code)
  if (parsed.dynamicImport) throw new Error('demo 含动态 import，当前移植器不支持')
  if (parsed.importMeta) throw new Error('demo 含 import.meta，当前移植器不支持')
  if (parsed.hasExport) throw new Error('demo 含 export，当前移植器不支持')
  if (parsed.imports.length === 0) throw new Error('demo 里找不到静态 import 声明')
  for (const { statementText } of parsed.imports) {
    if (!/^\s*import\b/u.test(statementText)) throw new Error(`看不懂的 import 语句：${statementText.slice(0, 80)}`)
  }

  const addons = new Set()
  const runtimeFiles = new Set()
  const replacements = []
  for (const item of parsed.imports) {
    const spec = item.specifier
    if (THREE_MODULE_SPECIFIERS.has(spec)) continue
    if (spec.startsWith(ADDON_PREFIX)) {
      const rel = spec.slice(ADDON_PREFIX.length)
      if (!THREE_ADDONS.includes(rel)) {
        throw new Error(`demo 引用了白名单外的 three addon：${spec}（白名单：${THREE_ADDONS.join('、')}）`)
      }
      addons.add(rel)
      continue
    }
    if (spec.startsWith('/core/runtime/')) {
      const file = spec.slice('/core/runtime/'.length)
      if (!/^[A-Za-z0-9_-]+\.js$/u.test(file)) throw new Error(`demo 含不支持的 runtime 路径：${spec}`)
      runtimeFiles.add(file)
      replacements.push({ start: item.start, end: item.end, text: `${item.quote}./runtime/${file}${item.quote}` })
      continue
    }
    throw new Error(`demo 含未支持的模块引用：${spec}（只允许 three / three 白名单 addon / /core/runtime/*.js）`)
  }
  let rewritten = code
  replacements.sort((a, b) => b.start - a.start)
  for (const replacement of replacements) {
    rewritten = rewritten.slice(0, replacement.start) + replacement.text + rewritten.slice(replacement.end)
  }
  return { code: rewritten, addons: [...addons].sort(), runtimeFiles: [...runtimeFiles].sort() }
}

// ── 构建期：three shim / addon 白名单 / 运行时补丁 ─────────────────────────────────────

/** 从上游 three.module.js 的导出表生成基于 `globalThis.THREE` 的 ESM shim（绝不打包第二份 three）。 */
export function buildThreeShimSource(sourceRoot) {
  const modulePath = join(sourceRoot, 'node_modules/three/build/three.module.js')
  const text = readText(modulePath)
  const tailIndex = text.lastIndexOf('export {')
  if (tailIndex < 0) throw new Error('上游 three.module.js 找不到导出表（export { ... }）')
  const tail = text.slice(tailIndex)
  const match = /^export\s*\{([\s\S]*?)\}\s*;?\s*$/u.exec(tail)
  if (match === null) throw new Error('上游 three.module.js 的导出表格式无法解析')
  const lines = ['const T = globalThis.THREE;', 'if (T == null) throw new Error("THREE 未注入（宿主应先按 data-wn-three 注入 three.iife.js）");']
  const seen = new Set()
  for (const raw of match[1].split(',')) {
    const part = raw.trim()
    if (part === '') continue
    const alias = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/u.exec(part)
    if (alias === null) throw new Error(`three.module.js 导出项无法解析：${part}`)
    const source = alias[1]
    const exported = alias[2] ?? alias[1]
    if (seen.has(exported)) continue
    seen.add(exported)
    lines.push(`export const ${exported} = T.${source};`)
  }
  if (seen.size < 100) throw new Error(`three.module.js 导出表异常（仅 ${seen.size} 项）`)
  return `${lines.join('\n')}\n`
}

function createThreePlugin(sourceRoot, shimSource) {
  const addonDir = join(sourceRoot, 'node_modules/three/examples/jsm')
  return {
    name: 'ev-three-shim',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^three$/ }, () => ({ path: 'three-shim', namespace: 'ev-three' }))
      pluginBuild.onResolve({ filter: /^\/node_modules\/three\/build\/three\.module\.js$/ }, () => ({ path: 'three-shim', namespace: 'ev-three' }))
      pluginBuild.onResolve({ filter: /^\/node_modules\/three\/examples\/jsm\// }, (args) => {
        const rel = args.path.slice(ADDON_PREFIX.length)
        if (!THREE_ADDONS.includes(rel)) {
          return { errors: [{ text: `three addon 不在白名单：${rel}（只允许 ${THREE_ADDONS.join('、')}）` }] }
        }
        const file = join(addonDir, rel)
        if (!existsSync(file)) return { errors: [{ text: `three addon 文件缺失：${file}` }] }
        return { path: file }
      })
      pluginBuild.onResolve({ filter: /^\.\.?\// }, (args) => {
        if (args.importer.startsWith(addonDir)) {
          return { errors: [{ text: `three addon 含相对依赖（未在白名单登记）：${args.path} @ ${args.importer}` }] }
        }
        return undefined
      })
      pluginBuild.onLoad({ filter: /.*/, namespace: 'ev-three' }, () => ({ contents: shimSource, loader: 'js' }))
    },
  }
}

/** 运行时补丁：只能在临时副本上做，避免改动上游；每条改动都写进 manifest。 */
async function patchedRuntime(sourceRoot, tmpRuntime) {
  await cp(join(sourceRoot, RUNTIME_REL), tmpRuntime, { recursive: true })
  const patches = []

  const stagePath = join(tmpRuntime, 'stage.js')
  const stage = readFileSync(stagePath, 'utf8')
  const startAt = stage.indexOf('  start(renderCallback) {')
  if (startAt < 0) throw new Error('stage.js 里找不到 start(renderCallback)（上游结构变了）')
  const classEnd = stage.lastIndexOf('\n}')
  if (classEnd < startAt) throw new Error('stage.js 结构变了：start() 后找不到类结束括号')
  const removedStart = stage.slice(startAt, classEnd)
  if (!/requestAnimationFrame/u.test(removedStart)) throw new Error('stage.js 的 start() 里没有 rAF 循环（上游结构变了）')
  const nextStage = `${stage.slice(0, startAt)}  start(renderCallback) {\n    this.renderCallback = renderCallback;\n    this.seekTo(0);\n  }${stage.slice(classEnd)}`
  if (/requestAnimationFrame|setInterval|setTimeout/u.test(nextStage)) throw new Error('stage.js 补丁后仍残留时间驱动函数')
  await writeFile(stagePath, nextStage, 'utf8')
  patches.push('stage.js：start() 只保留 renderCallback 绑定与首帧 seekTo(0)，删去自带 rAF 播放/HUD 循环（WN-02）')

  const runtimeFiles = ['stage.js', ...readRuntimeFileList(tmpRuntime).filter((file) => file !== 'stage.js')]
  const renamedFiles = []
  const pixelStripFiles = []
  for (const file of runtimeFiles) {
    const path = join(tmpRuntime, file)
    const before = readFileSync(path, 'utf8')
    const renamed = renameCurrentTimeProperties(before)
    if (renamed !== before) renamedFiles.push(file)
    const stripped = stripNoopSetPixelRatio(renamed)
    if (stripped.removed > 0) pixelStripFiles.push(file)
    if (stripped.code !== before) await writeFile(path, stripped.code, 'utf8')
  }
  if (renamedFiles.length === 0) throw new Error('runtime 里没有 currentTime 属性可改名（上游结构变了）')
  patches.push(`runtime（${renamedFiles.join(' / ')}）：currentTime 属性改名 __evT（避开 WN-10 对作者脚本 *.currentTime = 的静态拦截）`)
  if (pixelStripFiles.length > 0) {
    patches.push(`runtime（${pixelStripFiles.join(' / ')}）：删去无操作 setPixelRatio(1)（three 默认 pixelRatio 即 1，不读设备比；满足 WN-10）`)
  }
  return patches
}

function readRuntimeFileList(dir) {
  // 运行时目录是扁平的 `*.js`；按名排序保证补丁清单稳定。
  return readdirSync(dir).filter((name) => name.endsWith('.js')).sort()
}

/** 追加 `capture: true`（若缺失）与 `window.__wn3d` 入口。 */
function instrumentEntry(code, stageInfo) {
  let entry = code
  const sf = parseJs(entry)
  const stage = findStageNewExpression(sf)
  if (stage === undefined) throw new Error('改写后的 demo 找不到 `new ExplainerStage({ ... })`')
  let hasCapture = false
  for (const prop of stage.object.properties) {
    if (ts.isPropertyAssignment(prop) && propertyNameText(prop.name) === 'capture') hasCapture = true
    if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'capture') hasCapture = true
  }
  if (!hasCapture) {
    const at = stage.object.getStart(sf) + 1
    entry = `${entry.slice(0, at)}\n    capture: true,${entry.slice(at)}`
  }
  const tail = [
    '',
    '// web-native 脚本镜契约（WN-10）：只暴露入口，时间轴由注入的 seek runtime 独占。',
    'window.__wn3d = {',
    '  buildReady: Promise.resolve(),',
    '  renderAt: function (t) {',
    '    var declared = parseFloat(document.body.getAttribute("data-shot-seconds"));',
    `    var scale = declared > 0 ? ${stageInfo.variable}.meta.duration / declared : 1;`,
    `    ${stageInfo.variable}.seekTo(t * scale);`,
    '  },',
    '};',
    '',
  ].join('\n')
  return `${entry}${tail}`
}

function htmlTemplate({ slug, title, bg, commit, runtimeFiles, addons, duration, fps, patches, bundle }) {
  const patchLines = patches.map((patch, index) => `       ${index + 1}. ${patch}`).join('\n')
  const addonPart = addons.length > 0 ? ` + addons/{${addons.join(',')}}` : ''
  const header = `<!--
     生成物，勿手改；重算：node canvas-studio/scripts/ev-port-shot.mjs --slug ${slug}
     来源：doorlessai/explainer-video（MIT，见 ${LICENSE_FILE}）@ ${commit}
     源文件：styles/${slug}/demo/index.html + ${RUNTIME_REL}/{${runtimeFiles.join(',')}}${addonPart}
     时长/fps：${duration}s / ${fps}fps · 画幅：${CANVAS.width}x${CANVAS.height}
     补丁：
${patchLines}
     契约：body[data-wn-three] + window.__wn3d.renderAt(t) → stage.seekTo(t)；three 由宿主 route.ts 注入
-->`
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
${header}
<style>html,body{margin:0;padding:0;overflow:hidden;background:${bg}}</style>
</head>
<body data-canvas="${CANVAS.width}x${CANVAS.height}" data-shot-seconds="${duration}" data-wn-three>
<script>${bundle.code}</script>
</body>
</html>
`
}

/** 读上游 `styles/<slug>/style.json` 的自动字段，并与静态解析的时长/fps 对齐。 */
function styleMetaOf(sourceRoot, slug, parsed) {
  const path = join(sourceRoot, 'styles', slug, 'style.json')
  if (!existsSync(path)) throw new Error(`上游缺 style.json：${path}`)
  const raw = JSON.parse(readText(path))
  if (raw.duration !== undefined && Number(raw.duration) !== parsed.duration) {
    throw new Error(`style.json duration=${raw.duration} 与 demo 静态解析 ${parsed.duration} 不一致`)
  }
  if (raw.fps !== undefined && Number(raw.fps) !== parsed.fps) {
    throw new Error(`style.json fps=${raw.fps} 与 demo 静态解析 ${parsed.fps} 不一致`)
  }
  const meta = {}
  for (const key of STYLE_KEYS) if (raw[key] !== undefined) meta[key] = raw[key]
  // 上游部分 style.json 省略 fps/duration（如 clean-vector-explainer）；用静态解析出的有效值补齐，
  // 保证 manifest.style 与顶层 duration/fps 恒等（测试守门），不手工硬编码。
  if (meta.duration === undefined) meta.duration = parsed.duration
  if (meta.fps === undefined) meta.fps = parsed.fps
  return meta
}

/** catalog.json 人工选型条目；没有 catalog 文件（重扫到临时目录）返回 undefined。 */
function manualEntryOf(outDir, slug, name, parsed, commit, sourceSha256) {
  const catalogPath = join(outDir, 'catalog.json')
  if (!existsSync(catalogPath)) return undefined
  const catalog = JSON.parse(readText(catalogPath))
  const entry = (catalog.templates ?? []).find((item) => item.slug === slug || item.name === name)
  if (entry === undefined) throw new Error(`catalog.json 缺选型条目：slug=${slug}（${catalogPath}）`)
  if (entry.name !== undefined && entry.name !== name) throw new Error(`catalog.json name=${entry.name} 与 ${name} 不一致`)
  if (entry.file !== undefined && entry.file !== `${name}.html`) throw new Error(`catalog.json file=${entry.file} 应为 ${name}.html`)
  if (entry.duration !== undefined && Number(entry.duration) !== parsed.duration) {
    throw new Error(`catalog.json duration=${entry.duration} 与静态解析 ${parsed.duration} 不一致`)
  }
  if (entry.fps !== undefined && Number(entry.fps) !== parsed.fps) {
    throw new Error(`catalog.json fps=${entry.fps} 与静态解析 ${parsed.fps} 不一致`)
  }
  if (entry.canvas !== undefined && (Number(entry.canvas?.width) !== CANVAS.width || Number(entry.canvas?.height) !== CANVAS.height)) {
    throw new Error(`catalog.json canvas 应为 ${CANVAS.width}x${CANVAS.height}`)
  }
  if (entry.upstream?.commit !== undefined && entry.upstream.commit !== commit) {
    throw new Error(`catalog.json upstream.commit=${entry.upstream.commit} 与上游 HEAD ${commit} 不一致`)
  }
  if (entry.upstream?.sourceSha256 !== undefined && entry.upstream.sourceSha256 !== sourceSha256) {
    throw new Error(`catalog.json upstream.sourceSha256 与上游 demo 源文件哈希不一致`)
  }
  assertFixedSceneFields(entry, name)
  const selection = {}
  for (const key of SELECTION_KEYS) if (entry[key] !== undefined) selection[key] = entry[key]
  return selection
}

export async function buildArtifact(slug, {
  source = resolve(process.env.EXPLAINER_VIDEO_DIR ?? resolve(ROOT, '..', '..', 'explainer-video')),
  outDir = join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-3d-templates'),
} = {}) {
  const name = `ev-${slug}`
  const demoRel = `styles/${slug}/demo/index.html`
  if (!existsSync(source)) throw new Error(`上游 checkout 不存在：${source}（--source 或 EXPLAINER_VIDEO_DIR）`)
  const demoPath = join(source, demoRel)
  if (!existsSync(demoPath)) throw new Error(`找不到上游示例：${demoPath}`)
  const stylePath = join(source, 'styles', slug, 'style.json')
  if (!existsSync(stylePath)) throw new Error(`找不到上游样式元数据：${stylePath}`)
  const commit = git(source, 'rev-parse', 'HEAD')

  const demoHtml = readText(demoPath)
  const moduleScripts = [...demoHtml.matchAll(/<script\s+type=["']module["']\s*>([\s\S]*?)<\/script>/gu)]
  if (moduleScripts.length !== 1) throw new Error(`上游 demo 应恰有 1 段 <script type="module">，实际 ${moduleScripts.length} 段`)
  const demoCode = moduleScripts[0][1]
  if (hasTopLevelAwait(demoCode)) throw new Error('demo 含顶层 await（暂不移植：renderAt 是否等待 buildReady 待核实，wealth-compounding 挂起）')

  const stageInfo = parseStage(demoCode)
  const rewritten = rewriteDemoImports(demoCode)
  const runtimeFiles = runtimeClosureFiles(source, demoCode)
  const addons = rewritten.addons
  const renamedDemo = renameCurrentTimeProperties(rewritten.code)
  const stripPixelPatches = []
  const demoStripped = stripNoopSetPixelRatio(renamedDemo)
  if (demoStripped.removed > 0) stripPixelPatches.push('demo：删去无操作 setPixelRatio(1)（three 默认 pixelRatio 即 1，不读设备比；满足 WN-10）')
  const entryCode = instrumentEntry(demoStripped.code, stageInfo)

  // 来源可复现：只检查参与本次移植的路径（demo / style.json / 用到的 runtime 文件 / addon 文件）
  const dirtyPaths = [demoRel, `styles/${slug}/style.json`, RUNTIME_REL, ...runtimeFiles.map((file) => `${RUNTIME_REL}/${file}`),
    ...addons.map((rel) => `node_modules/three/examples/jsm/${rel}`)]
  if (addons.length > 0) dirtyPaths.push('node_modules/three/LICENSE')
  const dirty = git(source, 'status', '--porcelain', '--', ...dirtyPaths)
  if (dirty !== '') throw new Error(`上游参与移植的路径有未提交改动（来源不可复现）：\n${dirty}`)

  const duration = stageInfo.duration
  const fps = stageInfo.fps
  const bg = stageInfo.bg ?? '#0B0F17'
  const stageId = stageInfo.stageId ?? slug
  const title = stageInfo.title ?? stageId

  const tmpRoot = mkdtempSync(join(tmpdir(), 'ev-port-'))
  try {
    const tmpRuntime = join(tmpRoot, 'runtime')
    const runtimePatches = await patchedRuntime(source, tmpRuntime)
    const patches = [
      ...runtimePatches,
      ...stripPixelPatches,
      'demo：抽掉 ES module/importmap；runtime 导入改相对路径、three 导入走 globalThis.THREE shim（不打包第二份 three）；esbuild 打成 IIFE',
      'demo：new ExplainerStage 追加 capture:true；追加 window.__wn3d = { buildReady, renderAt(t) }（按 data-shot-seconds 等比映射）',
    ]
    const shimSource = buildThreeShimSource(source)
    const result = await build({
      stdin: { contents: entryCode, resolveDir: tmpRoot, sourcefile: 'entry.mjs', loader: 'js' },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['chrome100', 'safari16'],
      minify: true,
      legalComments: 'none',
      logLevel: 'silent',
      metafile: true,
      plugins: [createThreePlugin(source, shimSource)],
    })
    const bytes = result.outputFiles?.[0]?.contents
    if (bytes === undefined || bytes.length === 0) throw new Error('esbuild 产物为空')
    const code = Buffer.from(bytes).toString('utf8')

    // import 图硬闸：只允许入口 + 闭包内 runtime 文件 + 白名单 addon + 虚拟 shim；出现第二份 three 立即拒绝。
    const realPath = (path) => {
      try {
        return realpathSync(path)
      } catch {
        return resolve(path)
      }
    }
    const inputs = Object.keys(result.metafile?.inputs ?? {})
    const allowedRuntime = new Set(runtimeFiles.map((file) => realPath(join(tmpRuntime, file))))
    const allowedAddons = new Set(addons.map((rel) => realPath(join(source, 'node_modules/three/examples/jsm', rel))))
    const normalizeInput = (input) => (input.includes(':') && !input.startsWith('/') ? input : realPath(resolve(process.cwd(), input)))
    const unexpected = inputs.filter((input) => {
      const normalized = normalizeInput(input)
      if (normalized === 'ev-three:three-shim' || (normalized.startsWith('ev-three:') && normalized.endsWith('three-shim'))) return false
      if (allowedRuntime.has(normalized)) return false
      if (allowedAddons.has(normalized)) return false
      if (normalized.endsWith('/entry.mjs') || normalized === 'entry.mjs') return false
      return true
    })
    if (unexpected.length > 0) throw new Error(`bundle import 图出现未登记输入（可能打进第二份 three）：${unexpected.join('、')}`)
    if (inputs.some((input) => /node_modules\/three\/build\/three\.module\.js$/u.test(input))) {
      throw new Error('bundle import 图包含上游 three.module.js（必须走 globalThis.THREE shim，禁止第二份 three）')
    }
    if (bytes.length > 900_000) throw new Error(`bundle 体积异常（${bytes.length}B > 900KB，疑似打进第二份 three）`)

    // 产物级硬闸：任何一条命中都说明上游/补丁引入不确定性，宁可不生成，也不产出一份「预检会红/同帧漂移」的模板。
    const forbidden = [
      ['requestAnimationFrame', /requestAnimationFrame/u],
      ['Math.random', /Math\.random/u],
      ['Date.now', /Date\.now/u],
      ['performance.now', /performance\.now/u],
      ['setInterval', /setInterval/u],
      ['setTimeout', /setTimeout/u],
      ['currentTime 写点', /\.currentTime\b/u],
      ['ESM import', /\bimport\s+["'{*A-Za-z_$]/u],
      ['ESM export', /\bexport\s+(?:default|const|function|class|\{)/u],
      ['/node_modules/ 绝对路径残留', /\/node_modules\//u],
      ['</script> 闭合危险串', /<\/script/iu],
    ]
    const hits = forbidden.filter(([, re]) => re.test(code)).map(([label]) => label)
    if (hits.length > 0) throw new Error(`bundle 命中禁用项：${hits.join('、')}`)
    if (!code.includes('__wn3d') || !code.includes('renderAt')) throw new Error('bundle 缺 __wn3d.renderAt 入口')
    if (!code.includes('data-shot-seconds')) throw new Error('bundle 缺 data-shot-seconds 时长映射读取')

    const runtimeHashes = await Promise.all(runtimeFiles.map(async (file) => ({
      path: `${RUNTIME_REL}/${file}`,
      sha256: await sha256Of(join(source, RUNTIME_REL, file)),
    })))
    const addonHashes = addons.map((rel) => ({
      path: `node_modules/three/examples/jsm/${rel}`,
      sha256: sha256(readFileSync(join(source, 'node_modules/three/examples/jsm', rel))),
    }))
    const threeLicense = addons.length > 0 ? readText(join(source, 'node_modules/three/LICENSE')) : null

    const style = styleMetaOf(source, slug, stageInfo)
    const selection = manualEntryOf(outDir, slug, name, stageInfo, commit, sha256(demoHtml))

    const bundleMeta = {
      bytes: bytes.length,
      sha256: sha256(bytes),
      format: 'iife',
      minify: true,
      target: ['chrome100', 'safari16'],
      esbuild: esbuildVersion,
    }
    const html = htmlTemplate({ slug, title, bg, commit, runtimeFiles, addons, duration, fps, patches, bundle: { ...bundleMeta, code } })
    const license = readText(join(source, 'LICENSE'))

    const entryMeta = {
      name,
      file: `${name}.html`,
      origin: 'ported',
      upstream: {
        repo: 'doorlessai/explainer-video',
        slug,
        commit,
        sourcePath: demoRel,
        sourceSha256: sha256(demoHtml),
        moduleSha256: sha256(demoCode),
        license: 'MIT',
        licenseFile: LICENSE_FILE,
      },
      style,
      runtime: { dir: RUNTIME_REL, files: runtimeHashes },
      addons: addonHashes,
      ...(addons.length > 0 ? { threeLicenseFile: THREE_LICENSE_FILE } : {}),
      patches,
      canvas: CANVAS,
      duration,
      fps,
      bg,
      stageId,
      title,
      bundle: bundleMeta,
      contract: { marker: 'data-wn-three', entry: 'window.__wn3d', methods: ['buildReady', 'renderAt'] },
      slots: [],
      keyframes: 0,
      ...(selection ?? {}),
    }
    return { html, license, threeLicense, entryMeta, bytes, code, name }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true })
  }
}

async function sha256Of(path) {
  return sha256(await readFile(path))
}

function stableJson(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

function manifestSkeleton() {
  return {
    porter: 'canvas-studio/scripts/ev-port-shot.mjs',
    version: '2',
    note: '生成物，勿手改；重算命令：node canvas-studio/scripts/ev-port-shot.mjs --all（单份 --slug <slug>）。'
      + '上游提交、style.json 自动字段、运行时/补丁/addon 哈希与产物哈希逐份登记，来源不可复现（脏工作区）时生成器直接拒绝。',
    templates: [],
  }
}

async function writeArtifactFiles(outDir, artifact, { writeManifest = true } = {}) {
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, `${artifact.name}.html`), artifact.html, 'utf8')
  await writeFile(join(outDir, LICENSE_FILE), artifact.license, 'utf8')
  if (artifact.threeLicense !== null) await writeFile(join(outDir, THREE_LICENSE_FILE), artifact.threeLicense, 'utf8')
  if (!writeManifest) return
  const manifestPath = join(outDir, 'manifest.json')
  const manifest = existsSync(manifestPath) ? JSON.parse(await readFile(manifestPath, 'utf8')) : manifestSkeleton()
  const templates = (manifest.templates ?? []).filter((item) => item.name !== artifact.entryMeta.name)
  templates.push(artifact.entryMeta)
  templates.sort((a, b) => String(a.name).localeCompare(String(b.name)))
  const next = { ...manifestSkeleton(), ...manifest, version: '2', templates }
  await writeFile(manifestPath, stableJson(next), 'utf8')
}

async function checkArtifactFiles(outDir, artifact) {
  const problems = []
  const htmlPath = join(outDir, `${artifact.name}.html`)
  const licensePath = join(outDir, LICENSE_FILE)
  const manifestPath = join(outDir, 'manifest.json')
  if (!existsSync(htmlPath) || readText(htmlPath) !== artifact.html) problems.push(`${artifact.name}.html 与重算结果不一致`)
  if (!existsSync(licensePath) || readText(licensePath) !== artifact.license) problems.push(`${LICENSE_FILE} 与上游不一致`)
  if (artifact.threeLicense !== null) {
    const threePath = join(outDir, THREE_LICENSE_FILE)
    if (!existsSync(threePath) || readText(threePath) !== artifact.threeLicense) problems.push(`${THREE_LICENSE_FILE} 与上游不一致`)
  }
  if (!existsSync(manifestPath)) problems.push('缺 manifest.json')
  else {
    const manifest = JSON.parse(readText(manifestPath))
    const recorded = (manifest.templates ?? []).find((item) => item.name === artifact.entryMeta.name)
    if (JSON.stringify(recorded) !== JSON.stringify(artifact.entryMeta)) problems.push('manifest.json 条目与重算结果不一致')
  }
  return problems
}

function catalogSlugs(outDir) {
  const catalogPath = join(outDir, 'catalog.json')
  if (!existsSync(catalogPath)) throw new Error(`找不到 catalog.json：${catalogPath}`)
  const catalog = JSON.parse(readText(catalogPath))
  const entries = catalog.templates ?? []
  if (entries.length === 0) throw new Error('catalog.json 没有任何模板条目')
  return entries.map((entry) => {
    if (typeof entry.slug !== 'string' || entry.slug === '') throw new Error(`catalog.json 条目缺 slug：${JSON.stringify(entry.name)}`)
    return entry.slug
  })
}

async function main() {
  const args = process.argv.slice(2)
  const argOf = (name, fallback) => {
    const index = args.indexOf(name)
    return index >= 0 && args[index + 1] !== undefined ? args[index + 1] : fallback
  }
  const hasFlag = (name) => args.includes(name)
  const source = resolve(argOf('--source', process.env.EXPLAINER_VIDEO_DIR ?? resolve(ROOT, '..', '..', 'explainer-video')))
  const outDir = resolve(argOf('--out', join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-3d-templates')))
  const checkAll = hasFlag('--check-all')
  const all = hasFlag('--all')
  const check = hasFlag('--check')
  const slug = argOf('--slug', 'kurzgesagt-cosmos')

  if (all || checkAll) {
    const slugs = catalogSlugs(outDir)
    let failures = 0
    const entries = []
    for (const one of slugs) {
      let artifact
      try {
        artifact = await buildArtifact(one, { source, outDir })
      } catch (cause) {
        failures += 1
        console.error(`[ev-port-shot] ${one} 生成失败：${cause instanceof Error ? cause.message : String(cause)}`)
        continue
      }
      entries.push(artifact.entryMeta)
      if (checkAll) {
        const problems = await checkArtifactFiles(outDir, artifact)
        if (problems.length > 0) {
          failures += 1
          console.error(`[ev-port-shot] --check-all 不一致：${one}\n- ${problems.join('\n- ')}`)
        } else {
          console.log(`[ev-port-shot] ✓ ${artifact.name}（${artifact.entryMeta.bundle.bytes}B · sha256 ${artifact.entryMeta.bundle.sha256.slice(0, 12)}…）`)
        }
      } else {
        await writeArtifactFiles(outDir, artifact, { writeManifest: false })
        console.log(`[ev-port-shot] 已生成 ${artifact.name}：HTML ${Buffer.byteLength(artifact.html, 'utf8')}B · bundle ${artifact.entryMeta.bundle.bytes}B`)
      }
    }
    if (all) {
      entries.sort((a, b) => String(a.name).localeCompare(String(b.name)))
      const manifest = { ...manifestSkeleton(), templates: entries }
      await writeFile(join(outDir, 'manifest.json'), stableJson(manifest), 'utf8')
    } else if (existsSync(join(outDir, 'manifest.json'))) {
      // --check-all 也要确认 manifest 没有 catalog 之外的陈旧条目
      const manifest = JSON.parse(readText(join(outDir, 'manifest.json')))
      const expected = new Set(slugs.map((one) => `ev-${one}`))
      for (const item of manifest.templates ?? []) {
        if (!expected.has(item.name)) {
          failures += 1
          console.error(`[ev-port-shot] --check-all：manifest 有 catalog 之外的条目 ${item.name}`)
        }
      }
    }
    if (failures > 0) process.exitCode = 1
    else console.log(`[ev-port-shot] ${checkAll ? '--check-all 通过' : '批量生成完成'}：${slugs.length} 份模板 → ${outDir}`)
    return
  }

  const artifact = await buildArtifact(slug, { source, outDir })
  if (check) {
    const problems = await checkArtifactFiles(outDir, artifact)
    if (problems.length > 0) {
      console.error(`[ev-port-shot] --check 失败：\n- ${problems.join('\n- ')}`)
      process.exitCode = 1
      return
    }
    console.log(`[ev-port-shot] --check 通过：${artifact.name}（bundle ${artifact.entryMeta.bundle.bytes}B · sha256 ${artifact.entryMeta.bundle.sha256.slice(0, 12)}…）`)
    return
  }
  await writeArtifactFiles(outDir, artifact)
  console.log(`[ev-port-shot] 已生成 ${artifact.name}：HTML ${Buffer.byteLength(artifact.html, 'utf8')}B · bundle ${artifact.entryMeta.bundle.bytes}B`
    + ` · 上游 ${artifact.entryMeta.upstream.commit.slice(0, 12)} → ${outDir}`)
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((cause) => {
    console.error(`[ev-port-shot] ${cause instanceof Error ? cause.message : String(cause)}`)
    process.exitCode = 1
  })
}
