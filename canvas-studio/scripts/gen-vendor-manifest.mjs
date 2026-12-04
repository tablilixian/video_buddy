#!/usr/bin/env node
/**
 * 生成 HyperFrames vendor 的 `manifest.json`（CV-500 · B5-1）。
 *
 * vendor 是**只读归档**：上游一个字节都不改，所以「有没有被改过」只能靠哈希。
 * 本脚本按目录实际内容重算逐文件 sha256 与合计，供 `tests/vendor-manifest.test.mjs` 比对。
 *
 * 用法：
 *   node scripts/gen-vendor-manifest.mjs          # 生成 / 刷新
 *   node scripts/gen-vendor-manifest.mjs --check  # 只比对，漂移则退出码 1（门禁用）
 *
 * 为什么不是记「上游 86 个 references」而是记**目录实际文件**：多复制一个文件却又改了
 * 记录，等于把「夹带运行时」这件事合法化。清单只认盘上有什么。
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const VENDOR_DIR = resolve(HERE, '../skills/hyperframes-mechanics/vendor/hyperframes')
export const MANIFEST_PATH = join(VENDOR_DIR, 'manifest.json')

/** 清单之外的东西（清单自己 + 许可证文本）；其余文件一律必须被登记。 */
const NOT_CONTENT = new Set(['manifest.json', 'LICENSE', 'NOTICE'])

/** 允许出现在 vendor 里的扩展名：只允许知识（Markdown）。 */
export const ALLOWED_EXT = ['.md']

/** 递归列出 vendor 下的内容文件（相对路径，正斜杠）。 */
export function listVendorFiles(root = VENDOR_DIR) {
  const out = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      const rel = relative(root, full).split(sep).join('/')
      if (NOT_CONTENT.has(rel)) continue
      out.push(rel)
    }
  }
  walk(root)
  return out.sort((a, b) => a.localeCompare(b))
}

function sha256Of(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function skillOf(rel) {
  return rel.split('/')[0]
}

export function buildManifest(root = VENDOR_DIR) {
  const files = listVendorFiles(root).map((rel) => {
    const full = join(root, rel)
    return {
      path: rel,
      skill: skillOf(rel),
      bytes: statSync(full).size,
      sha256: sha256Of(full),
    }
  })
  const skills = [...new Set(files.map(f => f.skill))].sort()
  const perSkill = skills.map(name => ({
    name,
    files: files.filter(f => f.skill === name).length,
    bytes: files.filter(f => f.skill === name).reduce((sum, f) => sum + f.bytes, 0),
  }))
  return {
    $comment: '生成物，勿手改；重算命令：node scripts/gen-vendor-manifest.mjs',
    upstream: {
      project: 'hyperframes',
      repository: 'https://github.com/heygen-com/hyperframes',
      commit: '740b389',
      version: 'v0.10.4',
      license: 'Apache-2.0',
      vendorPath: 'skills/hyperframes-mechanics/vendor/hyperframes',
    },
    scope: {
      included: ['*/SKILL.md', '**/references/**/*.md', '**/assets/**/*.md', '**/examples/**/*.md'],
      excluded: ['scripts/**', '*.mjs', '*.py', '*.mp3', '*.woff2', '*.html', '*.tsx', '*.json（除 manifest 自身）'],
      note: '只归档知识（Markdown，含 assets/ 与 examples/ 下的规格与示例）；'
        + '上游运行时（可执行脚本、字体、音效、HTML 模板）一个文件都不带，本仓从不执行它。',
    },
    counts: {
      skills: perSkill.length,
      files: files.length,
      bytes: files.reduce((sum, f) => sum + f.bytes, 0),
    },
    perSkill,
    files,
  }
}

function serialize(manifest) {
  return `${JSON.stringify(manifest, null, 2)}\n`
}

function diff(existing, next) {
  const issues = []
  const byPath = new Map(existing.files.map(f => [f.path, f]))
  for (const file of next.files) {
    const was = byPath.get(file.path)
    if (was === undefined) { issues.push(`少了登记：${file.path}（盘上有、清单没有）`); continue }
    if (was.sha256 !== file.sha256) issues.push(`内容漂移：${file.path}（sha256 不一致 —— vendor 是只读归档，不许改）`)
    if (was.bytes !== file.bytes) issues.push(`体积漂移：${file.path}（${String(was.bytes)} → ${String(file.bytes)}B）`)
    byPath.delete(file.path)
  }
  for (const leftover of byPath.keys()) issues.push(`多余登记：${leftover}（清单有、盘上没有）`)
  if (existing.upstream?.commit !== next.upstream.commit) {
    issues.push(`上游 commit 变了：${String(existing.upstream?.commit)} → ${next.upstream.commit}`)
  }
  return issues
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const check = process.argv.includes('--check')
  const next = buildManifest()
  if (!check) {
    writeFileSync(MANIFEST_PATH, serialize(next))
    process.stdout.write(`已生成 ${relative(process.cwd(), MANIFEST_PATH)}：${String(next.counts.skills)} 个 skill / `
      + `${String(next.counts.files)} 个文件 / ${String(next.counts.bytes)} 字节\n`)
  } else {
    let existing
    try {
      existing = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
    } catch (cause) {
      process.stderr.write(`读不了 manifest：${String(cause && cause.message || cause)}\n`)
      process.exit(1)
    }
    const issues = diff(existing, next)
    if (issues.length > 0) {
      process.stderr.write(`${issues.join('\n')}\n`)
      process.exit(1)
    }
    process.stdout.write(`vendor 未漂移：${String(next.counts.files)} 个文件，${String(next.counts.bytes)} 字节\n`)
  }
}
