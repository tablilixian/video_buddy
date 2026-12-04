/**
 * J1 · three.js IIFE 构建产物（web-native 3D 接入，方案 §4 S1）。
 *
 * 为什么是构建期产物而不是运行时 import：
 * - C1 `.js` 不在 web-native 下发白名单、C2 CSP 只放行 inline 脚本、C3 `connect-src 'none'`
 *   —— 外链 three.module.js 三条全撞。方案 §3.1 选型 B：打成 IIFE（`window.THREE`），
 *   下发时按声明内联注入，绕开 C1/C2/C6。
 * - three 不在主包依赖（避免为一个 1.25MB 产物改依赖树）：从 bench 子工程的 three@0.170
 *   解析入口，打完的产物进 `assets/lib/`，随包发布。
 *
 * 可复现：固定 esbuild 版本（主包 0.28.x）+ 固定入口 + minify + 固定目标；产物 sha256
 * 写进 `assets/lib/manifest.json`。`--check` 只比对不写，供门禁验「产物存在且 sha 对」。
 *
 * 运行：node scripts/build-three-iife.mjs [--check]
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** three 入口：bench 子工程的 three@0.170（主包刻意不依赖 three）。 */
const THREE_ENTRY = resolve(ROOT, 'scripts', 'capability-bench', 'node_modules', 'three', 'build', 'three.module.js')
const LIB_DIR = resolve(ROOT, 'assets', 'lib')
const OUTPUT = resolve(LIB_DIR, 'three.iife.js')
const MANIFEST = resolve(LIB_DIR, 'manifest.json')

/** 全局名：注入后镜页里用 `THREE.*`（探针同构，window.THREE 即全局 THREE）。 */
const GLOBAL_NAME = 'THREE'

function sha256Of(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

async function produce() {
  if (!existsSync(THREE_ENTRY)) {
    throw new Error(`three 入口不存在：${THREE_ENTRY}（先装 bench 子工程依赖）`)
  }
  const result = await build({
    entryPoints: [THREE_ENTRY],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: GLOBAL_NAME,
    platform: 'browser',
    target: ['chrome100', 'safari16'],
    minify: true,
    legalComments: 'none',
    logLevel: 'silent',
  })
  const bytes = result.outputFiles[0]?.contents
  if (bytes === undefined || bytes.length === 0) throw new Error('esbuild 产物为空')
  return Buffer.from(bytes)
}

function manifestFor(bytes) {
  return {
    $comment: '生成物，勿手改；重算命令：node scripts/build-three-iife.mjs',
    file: 'three.iife.js',
    globalName: GLOBAL_NAME,
    bytes: bytes.length,
    sha256: sha256Of(bytes),
    source: 'scripts/capability-bench/node_modules/three@0.170/build/three.module.js',
    esbuild: '主包 0.28.x，format=iife, minify, target=chrome100/safari16',
  }
}

function serialize(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

async function main() {
  const check = process.argv.includes('--check')
  if (check) {
    if (!existsSync(OUTPUT) || !existsSync(MANIFEST)) {
      process.stderr.write('three IIFE 产物或清单缺失，先跑 node scripts/build-three-iife.mjs\n')
      process.exitCode = 1
      return
    }
    const bytes = readFileSync(OUTPUT)
    const recorded = JSON.parse(readFileSync(MANIFEST, 'utf8'))
    const issues = []
    if (recorded.sha256 !== sha256Of(bytes)) issues.push('产物 sha256 漂移')
    if (recorded.bytes !== bytes.length) issues.push('产物字节数漂移')
    if (issues.length > 0) {
      process.stderr.write(`three IIFE 门禁失败：${issues.join('；')}\n`)
      process.exitCode = 1
      return
    }
    process.stdout.write(`three IIFE 校验通过：${bytes.length} 字节 sha256=${recorded.sha256}\n`)
    return
  }
  const bytes = await produce()
  mkdirSync(LIB_DIR, { recursive: true })
  writeFileSync(OUTPUT, bytes)
  writeFileSync(MANIFEST, serialize(manifestFor(bytes)))
  process.stdout.write(`three IIFE 已生成：${OUTPUT}（${bytes.length} 字节 sha256=${sha256Of(bytes)}）\n`)
}

await main()
