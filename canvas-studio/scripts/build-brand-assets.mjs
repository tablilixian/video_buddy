#!/usr/bin/env node
/**
 * 生成 Canvas Studio 品牌图标资产（Playsout A · Anthracite First）。
 *
 * 单一事实来源：
 * - 红眼 3D 素材 —— `assets/brand/velvet-mark.png`（官方 Burgundy Velvet 3D
 *   `Error_velvet@3x.png` 原图，未重绘、未变形、未染色）；
 * - 单色白标几何 —— `assets/brand/velvet-master.svg`（官方
 *   `Playsout_app_icon_master_1024.svg`，供托盘 / 单色内联位派生）；
 * - 合成规则 —— 本文件：红眼等比放入炭黑 `#25282A` 方底，四周留白 7%，
 *   与 `docs/mockups/videobuddy-lobby-latest-2026-12-25.html` 的 A 方向一致。
 *
 * 用法：
 *   node scripts/build-brand-assets.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, 'assets', 'brand')
const pngDir = join(outDir, 'png')
const srcBrandDir = join(root, 'src', 'client', 'brand')

const ANTHRACITE = '#25282A'
/** 与效果页 `.app-icon img { padding: 7% }` 同源。 */
const INSET_RATIO = 0.07

const requireFromDesktop = createRequire(join(root, '..', 'dsh-plugin-desktop', 'package.json'))
const sharp = requireFromDesktop('sharp')

const velvetPath = join(outDir, 'velvet-mark.png')
const masterPath = join(outDir, 'velvet-master.svg')
const velvetSource = readFileSync(velvetPath)
const masterSource = readFileSync(masterPath, 'utf8')

/** 从官方 Master SVG 提取白色 mark 的两条 path（去掉炭黑底与 c2pa 元数据）。 */
const masterPaths = [...masterSource.matchAll(/<path\b[^>]*fill="#FFFFFF"[^>]*\/>/g)].map((m) => m[0])
if (masterPaths.length !== 2) {
  throw new Error(`build-brand-assets: 官方 Master 应有 2 条白色 path，实得 ${masterPaths.length}`)
}
/** 官方 Master 的 <g transform> 决定 mark 在 1024 画布中的位置与缩放，必须一并保留。 */
const masterTransform = masterSource.match(/<g\s+transform="([^"]+)"/)?.[1]
if (!masterTransform) {
  throw new Error('build-brand-assets: 官方 Master 缺少 <g transform>，无法还原 1024 网格几何')
}

/** 将红眼等比合成到炭黑底方图标（不重绘、不变形，四周留白 7%）。 */
async function composeIcon(size) {
  const inner = Math.round(size * (1 - 2 * INSET_RATIO))
  const offset = Math.floor((size - inner) / 2)
  const mark = await sharp(velvetSource)
    .resize(inner, inner, { fit: 'contain' })
    .png()
    .toBuffer()
  return sharp({
    create: { width: size, height: size, channels: 4, background: ANTHRACITE },
  })
    .composite([{ input: mark, left: offset, top: offset }])
    .png({ compressionLevel: 9 })
    .toBuffer()
}

/** 以 base64 PNG 内嵌的离线 SVG（单文件可用，无外部请求）。 */
function embeddedSvg(viewBoxSize, pngBuffer) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" fill="none">`
    + `<rect width="${viewBoxSize}" height="${viewBoxSize}" fill="${ANTHRACITE}"/>`
    + `<image width="${viewBoxSize}" height="${viewBoxSize}" href="data:image/png;base64,${pngBuffer.toString('base64')}"/>`
    + '</svg>\n'
}

/** 官方白标几何单色版（托盘 / 内联 DOM 用，保持 1024 网格与 Master 的 transform）。 */
function monoMasterSvg(fill) {
  const paths = masterPaths.map((p) => p.replace(' fill="#FFFFFF"', '')).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" fill="none">`
    + `<g transform="${masterTransform}" fill="${fill}">${paths}</g>`
    + '</svg>\n'
}

/** 横版 lockup（红眼 mark + 字标）。 */
function lockupDoc(embedded, color, subColor) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 64" fill="none">`
    + `<image x="0" y="0" width="64" height="64" href="data:image/png;base64,${embedded.toString('base64')}"/>\n  `
    + `<text x="72" y="33" font-family="Inter, 'Helvetica Neue', Arial, system-ui, sans-serif" font-size="24" font-weight="600" letter-spacing="-0.4" fill="${color}">Canvas Studio</text>\n  `
    + `<text x="73" y="52" font-family="'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', system-ui, sans-serif" font-size="13" font-weight="400" letter-spacing="1.4" fill="${subColor}">创意工厂</text>`
    + '</svg>\n'
}

mkdirSync(pngDir, { recursive: true })
mkdirSync(srcBrandDir, { recursive: true })

const icon128 = await composeIcon(128)
const icon256 = await composeIcon(256)
const icon1024 = await composeIcon(1024)
const favicon32 = await composeIcon(32)
const favicon16 = await composeIcon(16)

const iconSvg = embeddedSvg(256, icon256)
const faviconSvg = embeddedSvg(32, favicon32)
const monoWhite = monoMasterSvg('#FFFFFF')

const files = {
  // 主 mark：炭黑底 + 红眼（保留既有文件名，不破坏下游引用）
  'logo.svg': iconSvg,
  'logo-on-light.svg': iconSvg,
  'logo-mono.svg': monoMasterSvg('currentColor'),
  'logo-ocean-blue.svg': iconSvg,
  'logo-ember-violet.svg': iconSvg,
  'logo-amber-creative.svg': iconSvg,
  // 托盘源：官方白标单色几何（fill="#FFFFFF" 为 generate-tray-icons 的契约）
  'icon-mono.svg': monoWhite,
  // 应用图标（1024 全出血）
  'icon.svg': iconSvg,
  // favicon（32 网格）
  'favicon.svg': faviconSvg,
  // 横版 lockup
  'lockup.svg': lockupDoc(icon128, '#F5F6FA', 'rgba(245, 246, 250, 0.55)'),
  'lockup-mono.svg': lockupDoc(icon128, '#F5F6FA', 'rgba(245, 246, 250, 0.55)'),
  'lockup-on-light.svg': lockupDoc(icon128, '#181A20', 'rgba(24, 26, 32, 0.6)'),
}

for (const [name, content] of Object.entries(files)) {
  writeFileSync(join(outDir, name), content, 'utf8')
}

// 客户端内联品牌 mark（所有 LogoMark 实例共享这一份 data URL，零外部请求）
const markDataModule = `/**\n * 红眼品牌 mark（官方 Error_velvet@3x.png 等比合成于 #25282A 底，128px）。\n * 由 scripts/build-brand-assets.mjs 生成，勿手改。\n */\nexport const VELVET_MARK_DATA_URL = 'data:image/png;base64,${icon128.toString('base64')}'\n`
writeFileSync(join(srcBrandDir, 'velvet-mark-data.ts'), markDataModule, 'utf8')

// favicon data URL 供 src/brand.ts 与客户端注入复用
const faviconDataModule = `/**\n * 红眼 favicon（32x32 合成 SVG，data: URL 零外部请求）。\n * 由 scripts/build-brand-assets.mjs 生成，勿手改。\n */\nexport const FAVICON_DATA_URL = 'data:image/svg+xml;charset=utf-8,${encodeURIComponent(faviconSvg.trim())}'\n`
writeFileSync(join(root, 'src', 'brand-favicon-data.ts'), faviconDataModule, 'utf8')

const PNG_SIZES = [16, 32, 64, 128, 256, 512, 1024]
let pngCount = 0

for (const size of PNG_SIZES) {
  const png = size === 1024 ? icon1024 : size === 256 ? icon256 : size === 128 ? icon128 : size === 32 ? favicon32 : size === 16 ? favicon16 : await composeIcon(size)
  writeFileSync(join(pngDir, `logo-${size}.png`), png)
  writeFileSync(join(pngDir, `icon-${size}.png`), png)
  pngCount += 2
}
for (const size of [16, 32]) {
  writeFileSync(join(pngDir, `favicon-${size}.png`), size === 32 ? favicon32 : favicon16)
  pngCount += 1
}
for (const id of ['cinema-violet', 'ocean-blue', 'ember-violet', 'amber-creative']) {
  writeFileSync(join(pngDir, `preset-${id}.png`), icon256)
  pngCount += 1
}

// favicon.ico：16/32/48 三档 PNG 直接塞进 ICO 容器（PNG 型 ICO，IE9+ 全支持）
const entries = [
  { size: 16, png: favicon16 },
  { size: 32, png: favicon32 },
  { size: 48, png: await composeIcon(48) },
]
const header = Buffer.alloc(6)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(entries.length, 4)
const directory = Buffer.alloc(16 * entries.length)
let offset = 6 + directory.length
entries.forEach((entry, index) => {
  const at = index * 16
  directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, at)
  directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, at + 1)
  directory.writeUInt16LE(1, at + 4)
  directory.writeUInt16LE(32, at + 6)
  directory.writeUInt32LE(entry.png.length, at + 8)
  directory.writeUInt32LE(offset, at + 12)
  offset += entry.png.length
})
writeFileSync(join(outDir, 'favicon.ico'), Buffer.concat([header, directory, ...entries.map((e) => e.png)]))
pngCount += 1

console.log(`[brand] 已写入 ${Object.keys(files).length} 个 SVG + ${pngCount} 个 PNG/ICO → assets/brand/`)
console.log('[brand] 已同步 src/client/brand/velvet-mark-data.ts 与 src/brand-favicon-data.ts')
