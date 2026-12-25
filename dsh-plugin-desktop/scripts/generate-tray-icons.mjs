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

/** 托盘品牌色：`canvas-studio` 默认预设（cinema-violet）的 accent。 */
const BRAND_BLUE = '#7C6CFF'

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

const variants = [
  ['tray-iconTemplate.png', '#000000', 16],
  ['tray-iconTemplate@2x.png', '#000000', 32],
  ['tray-icon-blue.png', BRAND_BLUE, 16],
  ['tray-icon-blue@1.25x.png', BRAND_BLUE, 20],
  ['tray-icon-blue@1.5x.png', BRAND_BLUE, 24],
  ['tray-icon-blue@2x.png', BRAND_BLUE, 32],
]

await Promise.all(variants.map(async ([filename, color, size]) => {
  const rendered = source.replaceAll(BRAND_BLUE, color)
  await sharp(Buffer.from(rendered))
    .resize({ width: size, height: size, fit: 'contain' })
    .png({ compressionLevel: 9 })
    .toFile(join(buildRoot, filename))
}))
