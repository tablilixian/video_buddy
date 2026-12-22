#!/usr/bin/env node
/**
 * explainer-video 风格示例 → canvas-studio「脚本驱动」镜模板：一次性移植器（CV-538）。
 *
 * 做什么：读 doorlessai/explainer-video（MIT）的 `styles/<slug>/demo/index.html`（ES module +
 * importmap + `/core/runtime/*` 运行时）与 `core/runtime/*.js`，做成一份**单文件自包含**的
 * web-native 镜模板：
 *
 *   ExplainerStage demo                          →  web-native 脚本镜
 *   -------------------------------------------     ------------------------------------------
 *   <script type="module"> + importmap            →  一段 IIFE（宿主下发时注入 three 后 `THREE` 全局可用）
 *   `/core/runtime/*.js` 绝对路径                  →  esbuild 随包打平进 IIFE（零外链、零 .js 文件请求）
 *   `three` import                                →  `globalThis.THREE`（宿主 `route.ts` 按 data-wn-three 注入的 IIFE）
 *   `new ExplainerStage({ ... })`                 →  追加 `capture: true`（关自带播放循环与 HUD，1:1 逻辑布局）
 *   `stage.start()` 里的 rAF tick                  →  **删掉**（只留 `seekTo`：时间轴由注入的 seek runtime 独占，WN-02）
 *   `this.currentTime` / `stage.currentTime`      →  改名 `__evT`（runtime 自带字段；不改会撞 WN-10 对作者脚本
 *                                                    `*.currentTime =` 的静态拦截）
 *   `window.__wn3d`                               →  追加 `{ buildReady, renderAt(t) }`；`renderAt` 按
 *                                                    `body[data-shot-seconds]` 把镜时长等比映到原场景时长
 *
 * 为什么必须这样做：本仓 web-native 下发白名单/CSP 不放行 `.js` 外链（C1/C2/C3），页面也不许自己引
 * three（宿主已按 `data-wn-three` 注入 `assets/lib/three.iife.js`）。而这类示例不是声明式 CSS 页，
 * 不能走 Admuse 翻译器；只能在构建期把过程式脚本打成一个 IIFE 内联进模板——策略见
 * `docs/plans/2026-12-04-web-native-threejs-集成方案.md` §3.1 方案 B。
 *
 * 产物（默认写到 `skills/canvas-studio-creation/references/code-video-3d-templates/`）：
 * - `<name>.html`            模板本体（文件头带来源/补丁/契约出处，勿手改）
 * - `manifest.json`          逐份登记来源 commit、源文件/运行时哈希、补丁清单、bundle 哈希（按 name 合并）
 * - `LICENSE-explainer-video.txt`  上游 MIT 许可全文（再分发要求）
 *
 * 用法：
 *   node scripts/ev-port-shot.mjs [--slug kurzgesagt-cosmos] [--source <explainer-video 根>]
 *                                 [--out <输出目录>] [--check]
 * 缺省 `--source` = `$EXPLAINER_VIDEO_DIR` 或 `<仓库根>/../explainer-video`。
 * `--check`：只在内存里重算并比对已落盘产物（HTML / manifest 条目 / LICENSE），不写盘；
 *            供本机重刷前后与门禁外的复现核对（CI 无上游 checkout 时由 `tests/code-video-3d-templates.test.mjs`
 *            只验已提交产物本身）。
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, version as esbuildVersion } from 'esbuild'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')

const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const hasFlag = (name) => args.includes(name)

const SLUG = argOf('--slug', 'kurzgesagt-cosmos')
const SOURCE = resolve(argOf('--source', process.env.EXPLAINER_VIDEO_DIR ?? resolve(ROOT, '..', '..', 'explainer-video')))
const OUT = resolve(argOf('--out', join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-3d-templates')))
const CHECK = hasFlag('--check')

const NAME = `ev-${SLUG}`
const DEMO_REL = `styles/${SLUG}/demo/index.html`
const RUNTIME_REL = 'core/runtime'
const LICENSE_FILE = 'LICENSE-explainer-video.txt'
const CANVAS = { width: 1920, height: 1080 }

const sha256 = (value) => createHash('sha256').update(value).digest('hex')

function git(dir, ...argv) {
  return execFileSync('git', ['-C', dir, ...argv], { encoding: 'utf8' }).trim()
}

/** 从 demo 的静态 import 出发，收集真正用到的 `core/runtime/*.js` 闭包（记哈希用）。 */
function runtimeClosure(sourceRoot, demoCode) {
  const seen = new Set()
  const queue = [...demoCode.matchAll(/from\s+["']\/core\/runtime\/([A-Za-z0-9_-]+\.js)["']/gu)].map((m) => m[1])
  while (queue.length > 0) {
    const file = queue.shift()
    if (seen.has(file)) continue
    seen.add(file)
    const text = readText(join(sourceRoot, RUNTIME_REL, file))
    for (const m of text.matchAll(/from\s+["'](?:\.\/|\/core\/runtime\/)([A-Za-z0-9_-]+\.js)["']/gu)) {
      if (!seen.has(m[1])) queue.push(m[1])
    }
  }
  return [...seen].sort()
}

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

/** 给 `new ExplainerStage({...})` 的 options 对象找配对花括号，返回 { text, start, end }。 */
function optionsBlock(code) {
  const head = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*new\s+ExplainerStage\(\s*\{/u.exec(code)
  if (head === null) throw new Error('demo 里找不到 `const <id> = new ExplainerStage({ ... })`')
  const open = code.indexOf('{', head.index + head[0].length - 1)
  let depth = 0
  let quote = null
  let escaped = false
  for (let i = open; i < code.length; i += 1) {
    const ch = code[i]
    if (quote !== null) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return { text: code.slice(open, i + 1), start: open, end: i + 1, variable: head[1] }
    }
  }
  throw new Error('ExplainerStage options 对象的花括号不平衡')
}

function stringOption(block, key) {
  const m = new RegExp(`\\b${key}\\s*:\\s*(["'])(.*?)\\1`, 'u').exec(block)
  return m === null ? undefined : m[2]
}
function numberOption(block, key) {
  const m = new RegExp(`\\b${key}\\s*:\\s*([\\d.]+)`, 'u').exec(block)
  return m === null ? undefined : Number(m[1])
}

/** 把 demo 源码改写成 esbuild 入口：runtime 相对路径 + three 解构全局 + capture:true + __wn3d 封装。 */
function transformDemo(demoCode) {
  const visible = demoCode
  if (/from\s+["'](?!three["']|\/core\/runtime\/)/u.test(visible)) {
    const m = /from\s+["']([^"']+)["']/u.exec(visible)
    throw new Error(`demo 含未支持的模块引用：${m?.[1] ?? '?'}（当前只支持 three 与 /core/runtime/*）`)
  }
  const importLines = visible.split('\n').filter((line) => /^\s*import\s/u.test(line))
  if (importLines.length === 0) throw new Error('demo 里找不到静态 import 行')
  if (/\bimport\s*\(/u.test(visible)) throw new Error('demo 含动态 import，当前移植器不支持')
  if (/\bexport\s/u.test(visible)) throw new Error('demo 含 export，当前移植器不支持')

  const rewritten = visible
    .split('\n')
    .map((line) => {
      if (!/^\s*import\s/u.test(line)) return line
      const from = /from\s+["']([^"']+)["'];?\s*$/u.exec(line)
      if (from === null) throw new Error(`看不懂的 import 行：${line.trim()}`)
      const spec = from[1]
      if (spec.startsWith('/core/runtime/')) {
        const file = spec.slice('/core/runtime/'.length)
        return line.replace(spec, `./runtime/${file}`)
      }
      if (spec !== 'three') throw new Error(`unsupported import: ${spec}`)
      const trimmed = line.trim()
      let m = /^import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+["']three["'];?$/u.exec(trimmed)
      if (m !== null) return `const ${m[1]} = globalThis.THREE;`
      m = /^import\s+([A-Za-z_$][\w$]*)\s+from\s+["']three["'];?$/u.exec(trimmed)
      if (m !== null) return `const ${m[1]} = globalThis.THREE;`
      m = /^import\s*\{([^}]+)\}\s*from\s+["']three["'];?$/u.exec(trimmed)
      if (m !== null) {
        const bindings = m[1]
          .split(',')
          .map((part) => part.trim())
          .filter((part) => part !== '')
          .map((part) => {
            const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/u.exec(part)
            return alias === null ? part : `${alias[1]}: ${alias[2]}`
          })
        if (bindings.length === 0) throw new Error(`空的 three 解构：${trimmed}`)
        return `const { ${bindings.join(', ')} } = globalThis.THREE;`
      }
      throw new Error(`看不懂的 three import：${trimmed}`)
    })
    .join('\n')

  if (/from\s+["']three["']/u.test(rewritten)) throw new Error('重复的 three import 未被处理')
  if (/from\s+["']\//u.test(rewritten)) throw new Error('仍有绝对路径 import 残留')

  const opts = optionsBlock(rewritten)
  const block = opts.text
  const needs = []
  if (!/\bcapture\s*:/u.test(block)) needs.push('capture: true')
  let instrumented = rewritten
  if (needs.length > 0) {
    const insertion = `\n    ${needs.join(',\n    ')},`
    instrumented = rewritten.slice(0, opts.start + 1) + insertion + rewritten.slice(opts.start + 1)
  }

  const tail = [
    '',
    '// web-native 脚本镜契约（WN-10）：只暴露入口，时间轴由注入的 seek runtime 独占。',
    'window.__wn3d = {',
    '  buildReady: Promise.resolve(),',
    '  renderAt: function (t) {',
    '    var declared = parseFloat(document.body.getAttribute("data-shot-seconds"));',
    `    var scale = declared > 0 ? ${opts.variable}.meta.duration / declared : 1;`,
    `    ${opts.variable}.seekTo(t * scale);`,
    '  },',
    '};',
    '',
  ].join('\n')
  return { entry: instrumented + tail, variable: opts.variable, options: block }
}

/** 运行时补丁：只能在临时副本上做，避免改动上游；每条改动都写进 manifest。 */
async function patchedRuntime(sourceRoot, tmpRuntime) {
  await cp(join(sourceRoot, RUNTIME_REL), tmpRuntime, { recursive: true })
  const patches = []

  const stagePath = join(tmpRuntime, 'stage.js')
  let stage = readText(stagePath)
  const before = stage
  // ① 删掉 start() 里的 rAF 播放循环（只保留绑定渲染回调 + 首帧 seek）。
  const startAt = stage.indexOf('  start(renderCallback) {')
  if (startAt < 0) throw new Error('stage.js 里找不到 start(renderCallback)（上游结构变了）')
  const classEnd = stage.lastIndexOf('\n}')
  if (classEnd < startAt) throw new Error('stage.js 结构变了：start() 后找不到类结束括号')
  const removedStart = stage.slice(startAt, classEnd)
  if (!/requestAnimationFrame/u.test(removedStart)) throw new Error('stage.js 的 start() 里没有 rAF 循环（上游结构变了）')
  stage = `${stage.slice(0, startAt)}  start(renderCallback) {\n    this.renderCallback = renderCallback;\n    this.seekTo(0);\n  }${stage.slice(classEnd)}`
  if (/requestAnimationFrame|setInterval|setTimeout/u.test(stage)) throw new Error('stage.js 补丁后仍残留时间驱动函数')
  patches.push('stage.js：start() 只保留 renderCallback 绑定与首帧 seekTo(0)，删去自带 rAF 播放/HUD 循环（WN-02）')

  // ② currentTime 字段改名 __evT（避免撞 WN-10 对 `*.currentTime =` 的静态拦截）。
  const renamed = stage.replace(/(\.)currentTime\b/gu, '$1__evT')
  if (renamed === stage) throw new Error('stage.js 里没有 currentTime 字段（上游结构变了）')
  stage = renamed
  if (/\bcurrentTime\s*[=+\-]/u.test(stage)) throw new Error('stage.js 补丁后仍有 currentTime 写点')
  await writeFile(stagePath, stage, 'utf8')
  patches.push('stage.js / player.js：`currentTime` 字段改名 `__evT`（避开 WN-10 对作者脚本 `*.currentTime =` 的静态拦截）')

  const playerPath = join(tmpRuntime, 'player.js')
  if (existsSync(playerPath)) {
    const player = readText(playerPath).replace(/(\.)currentTime\b/gu, '$1__evT')
    await writeFile(playerPath, player, 'utf8')
  } else {
    patches.push('player.js：上游无此文件，跳过改名')
  }
  if (before === stage) throw new Error('runtime 补丁未生效')
  return patches
}

function htmlTemplate({ title, bg, commit, runtimeFiles, patches, bundle }) {
  const patchLines = patches.map((patch, index) => `       ${index + 1}. ${patch}`).join('\n')
  const header = `<!--
     生成物，勿手改；重算：node canvas-studio/scripts/ev-port-shot.mjs --slug ${SLUG}
     来源：doorlessai/explainer-video（MIT，见 ${LICENSE_FILE}）@ ${commit}
     源文件：${DEMO_REL} + ${RUNTIME_REL}/{${runtimeFiles.join(',')}}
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
<body data-canvas="${CANVAS.width}x${CANVAS.height}" data-shot-seconds="${bundle.duration}" data-wn-three>
<script>${bundle.code}</script>
</body>
</html>
`
}

async function buildArtifact() {
  if (!existsSync(SOURCE)) throw new Error(`上游 checkout 不存在：${SOURCE}（--source 或 EXPLAINER_VIDEO_DIR）`)
  const demoPath = join(SOURCE, DEMO_REL)
  if (!existsSync(demoPath)) throw new Error(`找不到上游示例：${demoPath}`)
  const commit = git(SOURCE, 'rev-parse', 'HEAD')
  // 只检查参与本次移植的路径：脏了就是「来源与 commit 对不上」，不能让产物冒充可复现。
  const dirty = git(SOURCE, 'status', '--porcelain', '--', `styles/${SLUG}/demo/index.html`, RUNTIME_REL)
  if (dirty !== '') throw new Error(`上游参与移植的路径有未提交改动（来源不可复现）：\n${dirty}`)

  const demoHtml = readText(demoPath)
  const moduleScripts = [...demoHtml.matchAll(/<script\s+type=["']module["']\s*>([\s\S]*?)<\/script>/gu)]
  if (moduleScripts.length !== 1) throw new Error(`上游 demo 应恰有 1 段 <script type="module">，实际 ${moduleScripts.length} 段`)
  const demoCode = moduleScripts[0][1]
  const runtimeFiles = runtimeClosure(SOURCE, demoCode)
  const { entry, variable, options } = transformDemo(demoCode)

  const duration = numberOption(options, 'duration')
  const fps = numberOption(options, 'fps')
  const bg = stringOption(options, 'bg') ?? '#0B0F17'
  const stageId = stringOption(options, 'id') ?? SLUG
  const title = stringOption(options, 'title') ?? stageId
  if (duration === undefined || !Number.isFinite(duration) || duration <= 0) throw new Error('demo 的 duration 解析失败')
  if (fps === undefined || !Number.isFinite(fps) || fps <= 0) throw new Error('demo 的 fps 解析失败')
  if (variable === '' || !/^[A-Za-z_$][\w$]*$/u.test(variable)) throw new Error('demo 的 ExplainerStage 变量名解析失败')

  const tmpRoot = mkdtempSync(join(tmpdir(), 'ev-port-'))
  try {
    const tmpRuntime = join(tmpRoot, 'runtime')
    const runtimePatches = await patchedRuntime(SOURCE, tmpRuntime)
    const patches = [
      ...runtimePatches,
      'demo：抽掉 ES module/importmap；three 导入改为解构 window.THREE、runtime 导入改相对路径；esbuild 打成 IIFE',
      'demo：new ExplainerStage 追加 capture:true；追加 window.__wn3d = { buildReady, renderAt(t) }（按 data-shot-seconds 等比映射）',
    ]
    const result = await build({
      stdin: { contents: entry, resolveDir: tmpRoot, sourcefile: 'entry.mjs', loader: 'js' },
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['chrome100', 'safari16'],
      minify: true,
      legalComments: 'none',
      logLevel: 'silent',
    })
    const bytes = result.outputFiles?.[0]?.contents
    if (bytes === undefined || bytes.length === 0) throw new Error('esbuild 产物为空')
    const code = Buffer.from(bytes).toString('utf8')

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
      ['</script> 闭合危险串', /<\/script/iu],
    ]
    const hits = forbidden.filter(([, re]) => re.test(code)).map(([label]) => label)
    if (hits.length > 0) throw new Error(`bundle 命中禁用项：${hits.join('、')}`)
    if (!code.includes('__wn3d') || !code.includes('renderAt')) throw new Error('bundle 缺 __wn3d.renderAt 入口')

    const runtimeHashes = await Promise.all(runtimeFiles.map(async (file) => ({
      path: `${RUNTIME_REL}/${file}`,
      sha256: sha256(await readFile(join(SOURCE, RUNTIME_REL, file))),
    })))

    const bundleMeta = {
      bytes: bytes.length,
      sha256: sha256(bytes),
      format: 'iife',
      minify: true,
      target: ['chrome100', 'safari16'],
      esbuild: esbuildVersion,
    }
    const html = htmlTemplate({ title, bg, commit, runtimeFiles, patches, bundle: { ...bundleMeta, code, duration } })
    const license = readText(join(SOURCE, 'LICENSE'))

    const entryMeta = {
      name: NAME,
      file: `${NAME}.html`,
      origin: 'ported',
      upstream: {
        repo: 'doorlessai/explainer-video',
        slug: SLUG,
        commit,
        sourcePath: DEMO_REL,
        sourceSha256: sha256(demoHtml),
        moduleSha256: sha256(demoCode),
        license: 'MIT',
        licenseFile: LICENSE_FILE,
      },
      runtime: { dir: RUNTIME_REL, files: runtimeHashes },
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
      position: ['hook', 'mid', 'outro'],
      strength: '强',
      family: 'scene-3d',
      fullShot: true,
      scene: '矢量科普短叙事（纯 Canvas 2D 程序化绘制，脚本驱动）：白光束穿过晶体 → 折射 → 色散成七色光谱',
      useCase: '整段概念讲解 / 视觉风格强需求的完整镜（改文案需改脚本，不能走 data-bind）',
      keywords: ['3D 脚本镜', '矢量', '科普', '色彩', '光谱', '程序化', '整段'],
      motifs: [],
    }
    return { html, license, entryMeta, bytes, code }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true })
  }
}

async function main() {
  const artifact = await buildArtifact()
  const htmlPath = join(OUT, `${NAME}.html`)
  const manifestPath = join(OUT, 'manifest.json')
  const licensePath = join(OUT, LICENSE_FILE)

  if (CHECK) {
    const existingHtml = readText(htmlPath)
    const existingLicense = readText(licensePath)
    const manifest = JSON.parse(readText(manifestPath))
    const recorded = (manifest.templates ?? []).find((item) => item.name === NAME)
    const problems = []
    if (existingHtml !== artifact.html) problems.push(`${NAME}.html 与重算结果不一致`)
    if (existingLicense !== artifact.license) problems.push(`${LICENSE_FILE} 与上游不一致`)
    if (JSON.stringify(recorded) !== JSON.stringify(artifact.entryMeta)) problems.push('manifest.json 条目与重算结果不一致')
    if (problems.length > 0) {
      console.error(`[ev-port-shot] --check 失败：\n- ${problems.join('\n- ')}`)
      process.exitCode = 1
      return
    }
    console.log(`[ev-port-shot] --check 通过：${NAME}（bundle ${artifact.entryMeta.bundle.bytes}B · sha256 ${artifact.entryMeta.bundle.sha256.slice(0, 12)}…）`)
    return
  }

  await mkdir(OUT, { recursive: true })
  await writeFile(htmlPath, artifact.html, 'utf8')
  await writeFile(licensePath, artifact.license, 'utf8')

  const manifest = existsSync(manifestPath)
    ? JSON.parse(await readFile(manifestPath, 'utf8'))
    : { porter: 'canvas-studio/scripts/ev-port-shot.mjs', version: '1' }
  const templates = (manifest.templates ?? []).filter((item) => item.name !== NAME)
  templates.push(artifact.entryMeta)
  templates.sort((a, b) => String(a.name).localeCompare(String(b.name)))
  const next = {
    porter: 'canvas-studio/scripts/ev-port-shot.mjs',
    version: manifest.version ?? '1',
    note: '生成物，勿手改；重算命令：node canvas-studio/scripts/ev-port-shot.mjs --slug <slug>。'
      + '上游提交与运行时/产物哈希逐份登记，来源不可复现（脏工作区）时生成器直接拒绝。',
    templates,
  }
  await writeFile(manifestPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  console.log(`[ev-port-shot] 已生成 ${NAME}：HTML ${Buffer.byteLength(artifact.html, 'utf8')}B · bundle ${artifact.entryMeta.bundle.bytes}B`
    + ` · 上游 ${artifact.entryMeta.upstream.commit.slice(0, 12)} → ${OUT}`)
}

main().catch((cause) => {
  console.error(`[ev-port-shot] ${cause instanceof Error ? cause.message : String(cause)}`)
  process.exitCode = 1
})
