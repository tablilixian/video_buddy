/**
 * 由仓库自有品牌资产生成托盘位图。
 *
 * 单一事实来源：`canvas-studio/assets/brand/icon-mono.svg` —— 由官方
 * `Playsout_app_icon_master_1024.svg` 派生的 1024 网格单色白标几何
 * （与应用图标同源，保留 Master 的 <g transform>）。此前托盘用的是一份随包
 * 拷贝的旧图标源（上游 DeepSeek 鲸鱼），现在改为从品牌源派生，既换掉了上游
 * 商标，也消掉了两处几何漂移的可能。
 *
 * 产物：
 * - `build/tray-icon.svg`：托盘源（品牌色填充），随包分发；
 * - `build/tray-icon*.png`：macOS 模板图（纯黑，系统反色）+ Windows/Linux 品牌色图。
 *
 * 用法：
 *   node scripts/generate-tray-icons.mjs
 */

import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const buildRoot = join(packageRoot, 'build')

/** 品牌规范的单色标记（与 `canvas-studio/src/brand.ts` 的默认预设同源）。 */
const brandSourcePath = resolve(packageRoot, '..', 'canvas-studio', 'assets', 'brand', 'icon-mono.svg')

/** 随包分发的托盘源（品牌色填充）。 */
const sourcePath = join(buildRoot, 'tray-icon.svg')

/** 托盘品牌色：`canvas-studio` 默认预设 Spectrum 07（方案 A）的 accent。 */
const BRAND_BLUE = '#3A86FF'

/** 品牌标记源文件里的占位填充（单色标记按白色出，派生时替换）。 */
const CANONICAL_FILL = '#FFFFFF'

const canonical = await readFile(brandSourcePath, 'utf8')
if (!canonical.includes(`fill="${CANONICAL_FILL}"`)) {
  throw new Error(`generate-tray-icons: brand mark ${brandSourcePath} must use ${CANONICAL_FILL}`)
}

const source = canonical.replaceAll(CANONICAL_FILL, BRAND_BLUE)
if (!source.includes(`fill="${BRAND_BLUE}"`) || /<style\b/iu.test(source)) {
  throw new Error(`generate-tray-icons: tray source must use the fixed brand color ${BRAND_BLUE}`)
}

await writeFile(sourcePath, source)

/**
 * 官方 Master 的 1024 网格里白标只占约 58%（x 238..832 / y 215..809，四周是
 * App 图标留白）。直接 fit:contain 缩到 16px，菜单栏图形只剩 8×10px，比邻家
 * 实心图标小一半。托盘位先按 alpha 裁掉这层留白，再等比放大到 size - 2 并居中，
 * 留 1px 安全边；不改动品牌源本身，App 图标的视觉留白契约不受影响。
 */
async function renderTrayPng(svg, color, size, filename) {
  const renderedSvg = color === BRAND_BLUE ? svg : svg.replaceAll(BRAND_BLUE, color)
  const highRes = await sharp(Buffer.from(renderedSvg))
    .resize(512, 512, { fit: 'contain' })
    .png()
    .toBuffer()
  // 自己按 alpha 扫描紧包围盒：sharp 的 .trim() 在透明 SVG 上会产生右侧伪影列。
  const { data, info } = await sharp(highRes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let minX = info.width
  let minY = info.height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }
  const cropWidth = maxX - minX + 1
  const cropHeight = maxY - minY + 1
  if (cropWidth < 16 || cropHeight < 16) {
    throw new Error(`generate-tray-icons: mark alpha bbox too small: ${cropWidth}x${cropHeight}`)
  }
  const inner = size - 2
  const side = Math.max(cropWidth, cropHeight)
  const padX = side - cropWidth
  const padY = side - cropHeight
  // 先补成正方形再等比缩到 inner：sharp 的 fit:'contain' 缩小透明 PNG 时会在
  // 右边缘生成一条 alpha=255 伪影列，fit:'fill' + 正方形输入可避开且不变形。
  // 分两条 pipeline：sharp 会把 extend 重排到 resize 之后，不能串在同一条里。
  const square = await sharp(highRes)
    .extract({ left: minX, top: minY, width: cropWidth, height: cropHeight })
    .extend({
      top: Math.floor(padY / 2),
      bottom: padY - Math.floor(padY / 2),
      left: Math.floor(padX / 2),
      right: padX - Math.floor(padX / 2),
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer()
  const fitted = await sharp(square)
    .resize(inner, inner, { fit: 'fill' })
    .png()
    .toBuffer()
  const inset = Math.floor((size - inner) / 2)
  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: fitted, left: inset, top: inset }])
    .png({ compressionLevel: 9 })
    .toFile(join(buildRoot, filename))
}

const variants = [
  ['tray-iconTemplate.png', '#000000', 16],
  ['tray-iconTemplate@2x.png', '#000000', 32],
  ['tray-icon-blue.png', BRAND_BLUE, 16],
  ['tray-icon-blue@1.25x.png', BRAND_BLUE, 20],
  ['tray-icon-blue@1.5x.png', BRAND_BLUE, 24],
  ['tray-icon-blue@2x.png', BRAND_BLUE, 32],
]

await Promise.all(variants.map(([filename, color, size]) => renderTrayPng(source, color, size, filename)))
