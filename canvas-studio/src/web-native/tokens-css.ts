/**
 * `tokens.css` 生成器 + 镜页脚手架（CV-500 · T-38）。
 *
 * 为什么必须有它：决策 B 禁掉系统字体之后，**每一镜都得有 `@font-face` 来源**；
 * 缺了它所有镜页一律 WN-03 FAIL，M2 真机验收开不了跑（§15.7 第 4 条不可压缩项）。
 *
 * 三件事，都在这里：
 * 1. 建 `<projectDir>/web-native/<shotId>/`（唯一落盘根，§4.0；`projectDir` = registry 解析目录）；
 * 2. 写 `tokens.css`（主题基座机械映射 + 风格覆盖 + 两个 `@font-face`）；
 * 3. 字体落位 —— 从包内 `assets/fonts/` **硬链**进 `./fonts/`（同卷 0 字节拷贝；
 *    跨卷/受限时回退复制）。这样「强制 Noto」不需要每镜内联，单镜 HTML 体积不涨。
 *
 * 单向：只写不读回。镜页里的样式改动不会反写这里（§6.6 第 3 条）。
 */
import { throwError } from '../error-system.js'
import { link, mkdir, readFile, writeFile } from 'node:fs/promises'
import { copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { THEMES, resolveTheme, type ThemePreset } from '../remotion/themes.js'
import {
  FILM_PRESETS,
  resolveFilmPreset,
  resolveStyleOverride,
  themeTokens,
  TOKEN_BASE_FPS,
  type StyleOverride,
  type ThemeTokens,
} from './tokens-map.js'
import { HTML_ONLY_VARIABLES, TOKEN_VARIABLES } from './tokens-schema.js'
import { webNativeShotDir } from './paths.js'

/**
 * 包内随包字体目录（与 `routes.ts` 的 `REMOTION_FONT_DIR` 同一份资产）。
 *
 * 注意 `'..', '..'`：本模块在 `src/web-native/` 与编译产物 `lib/web-native/` 里都比
 * `routes.ts` 深一层，只退一级会落到 `lib/assets/fonts`（不存在）。两个来源都要能跑
 * （测试 import `lib/**`，探针也可能直接吃 `src`），所以退两级而不是写死 `lib`。
 */
const PACKAGE_FONT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'fonts')

/** 镜页里字体一定是相对引用 —— 单镜目录自带 `fonts/`，不依赖包内路径。 */
export const FONT_FILES = ['noto-sans-sc-400.woff2', 'noto-sans-sc-700.woff2'] as const

export interface TokensCssOptions {
  /** `ThemePreset` 的 id（4 个之一）。缺省走 `resolveTheme` 的缺省主题。 */
  readonly themeId?: string
  /** `style-library.md` 的风格行名（30 条之一）。命中才做覆盖。 */
  readonly styleRow?: string
  /** 成片预设 id（3 条之一）；给了就以它为准，`themeId` / `styleRow` 让位。 */
  readonly filmPreset?: string
  readonly fps?: number
}

export interface TokensCssResult {
  readonly css: string
  readonly theme: ThemePreset
  /** `resolveTheme` 静默回落了（未知 themeId → cold-tech）。必须回传给调用方标注。 */
  readonly fellBack: boolean
  readonly style: StyleOverride | undefined
  readonly tokens: ThemeTokens
}

function cssBlock(tokens: ThemeTokens): string {
  const values: Record<string, string> = {
    '--wn-color-bg': tokens.bg,
    '--wn-color-bg-layer': tokens.bgLayer,
    '--wn-color-fg': tokens.fg,
    '--wn-color-accent': tokens.accent,
    '--wn-color-accent-2': tokens.accent2,
    '--wn-color-muted': tokens.muted,
    '--wn-font-display': "'Noto Sans SC', sans-serif",
    '--wn-font-body': "'Noto Sans SC', sans-serif",
    '--wn-radius': tokens.radius,
    '--wn-space-1': tokens.space[0],
    '--wn-space-2': tokens.space[1],
    '--wn-space-3': tokens.space[2],
    '--wn-space-4': tokens.space[3],
    '--wn-space-5': tokens.space[4],
    '--wn-space-6': tokens.space[5],
    '--wn-shadow': tokens.shadow,
    '--wn-ease': tokens.ease,
    '--wn-motion-unit': tokens.motionUnit,
  }
  // 按白名单顺序输出：白名单是 SSOT，这里只是排版。
  return TOKEN_VARIABLES.map((name) => `  ${name}: ${values[name] ?? 'initial'};`).join('\n')
}

/** 纯函数：算出一份 tokens.css 的全文（不读盘、不写盘，便于单测与回执预览）。 */
export function tokensCss(options: TokensCssOptions = {}): TokensCssResult {
  const preset = options.filmPreset === undefined ? undefined : resolveFilmPreset(options.filmPreset)
  const themeId = preset?.themeId ?? options.themeId
  const styleRow = preset?.styleRow ?? options.styleRow
  const resolved = resolveTheme(themeId)
  const base = themeTokens(resolved.theme, options.fps ?? TOKEN_BASE_FPS)
  const style = resolveStyleOverride(styleRow)
  // 覆盖层只动颜色（+ 字号倾向在注释里说明），不动 motion。
  const tokens: ThemeTokens = style === undefined
    ? base
    : { ...base, accent: style.accent, accent2: style.accent2 }

  const header = [
    '/* web-native tokens.css —— 由 CV-500 T-38 生成，**不要手改**（改 tokens 会让全镜 stale，决策 E）。',
    ` * 主题基座：${resolved.theme.id}（${resolved.theme.title}）${resolved.fellBack ? ' ⚠ 未知 themeId 已静默回落' : ''}`,
    style === undefined
      ? ' * 风格覆盖：无（只用主题基座）'
      : ` * 风格覆盖：${styleRow ?? ''} —— ${style.basis}；字号倾向 ${style.display}`,
    ' * HTML 专属变量（ThemePreset 无对应项，不得宣称一一对应）：' + [...HTML_ONLY_VARIABLES].join(' '),
    ' */',
  ].join('\n')

  const faces = [
    '@font-face {',
    "  font-family: 'Noto Sans SC';",
    "  src: url('./fonts/noto-sans-sc-400.woff2') format('woff2');",
    '  font-weight: 400;',
    '  font-style: normal;',
    '  font-display: block;',
    '}',
    '@font-face {',
    "  font-family: 'Noto Sans SC';",
    "  src: url('./fonts/noto-sans-sc-700.woff2') format('woff2');",
    '  font-weight: 700;',
    '  font-style: normal;',
    '  font-display: block;',
    '}',
  ].join('\n')

  return {
    css: `${header}\n\n${faces}\n\n:root {\n${cssBlock(tokens)}\n}\n`,
    theme: resolved.theme,
    fellBack: resolved.fellBack,
    style,
    tokens,
  }
}

/** 把包内字体落到镜页目录。硬链优先（0 字节），失败回退复制。 */
async function ensureFonts(shotDir: string): Promise<{ linked: number; copied: number }> {
  const fontDir = join(shotDir, 'fonts')
  await mkdir(fontDir, { recursive: true })
  let linked = 0
  let copied = 0
  for (const file of FONT_FILES) {
    const source = join(PACKAGE_FONT_DIR, file)
    const target = join(fontDir, file)
    if (!existsSync(source)) {
      throwError('CS-WEB-005', { detail: `${source}（先跑 scripts/build-font-subset.mjs）` })
    }
    if (existsSync(target)) continue
    try {
      await link(source, target)
      linked += 1
    } catch {
      await copyFile(source, target)
      copied += 1
    }
  }
  return { linked, copied }
}

export interface ScaffoldResult {
  readonly shotDir: string
  readonly tokensPath: string
  readonly themeId: string
  readonly fellBack: boolean
  readonly styleRow: string | undefined
  readonly fonts: { readonly linked: number; readonly copied: number }
}

/** 建镜页目录 + 写 tokens.css + 落字体。幂等（已存在的 tokens.css 会被覆盖 = 单向生成）。 */
export async function scaffoldShotWorkspace(
  /** 项目磁盘目录（`registry.dirOf(projectId)`），见 `paths.ts` 头注。 */
  projectDir: string,
  shotId: string,
  options: TokensCssOptions = {},
): Promise<ScaffoldResult> {
  const shotDir = webNativeShotDir(projectDir, shotId)
  await mkdir(shotDir, { recursive: true })
  const fonts = await ensureFonts(shotDir)
  return { ...(await writeTokensCss(shotDir, options)), fonts }
}

/** 只写 `tokens.css`（目录必须已存在）。 */
export async function writeTokensCss(shotDir: string, options: TokensCssOptions = {}): Promise<{
  readonly shotDir: string
  readonly tokensPath: string
  readonly themeId: string
  readonly fellBack: boolean
  readonly styleRow: string | undefined
}> {
  const result = tokensCss(options)
  const tokensPath = join(shotDir, 'tokens.css')
  await writeFile(tokensPath, result.css, 'utf8')
  return {
    shotDir,
    tokensPath,
    themeId: result.theme.id,
    fellBack: result.fellBack,
    styleRow: options.filmPreset === undefined ? options.styleRow : resolveFilmPreset(options.filmPreset)?.styleRow,
  }
}

/** 供工具回执：本次用到的主题 / 风格 / 文件落点一句话。 */
export function scaffoldNote(result: ScaffoldResult): string {
  const style = result.styleRow === undefined ? '无风格覆盖' : `风格 ${result.styleRow}`;
  return `web-native 脚手架就绪：${result.shotDir}（主题 ${result.themeId}${result.fellBack ? ' ⚠ 已回落' : ''}，${style}；`
    + `字体 硬链 ${String(result.fonts.linked)} / 复制 ${String(result.fonts.copied)}）`
}

/** 读回一份 tokens.css（测试与排障用；生成方向是单向的，这里只读）。 */
export async function readTokensCss(tokensPath: string): Promise<string> {
  return await readFile(tokensPath, 'utf8')
}

export { THEMES, FILM_PRESETS }
