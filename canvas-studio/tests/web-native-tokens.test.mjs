// CV-500 · T-38：`tokens.css` 底座（白名单 + 主题机械映射 + 风格覆盖 + 生成器）。
//
// 这一批判据的核心只有一句：**主题基座必须是机械映射，风格覆盖必须是人写死的真值**。
// 前者靠对账（4 主题 × 6 变量逐项比 `ThemePreset`），后者靠与 `style-library.md`
// 双向对账（少一行 / 多一行 / 错一个字都判红）—— 否则「风格库 30 条」和 tokens.css
// 会各说各话，而跨镜一致性正是靠这张表落地的（§6.6）。
//
// 运行：corepack yarn workspace canvas-studio build && corepack yarn workspace canvas-studio test:smoke
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_THEME_ID, THEMES, resolveTheme } from '../lib/remotion/themes.js'
import {
  HTML_ONLY_VARIABLES,
  THEME_ALIGNED_VARIABLES,
  TOKEN_SET,
  TOKEN_VARIABLES,
  unknownTokenVariables,
} from '../lib/web-native/tokens-schema.js'
import {
  EASING_TO_CSS,
  FILM_PRESETS,
  STYLE_OVERRIDES,
  TOKEN_BASE_FPS,
  deriveAccent2,
  deriveMuted,
  mixHex,
  resolveFilmPreset,
  resolveStyleOverride,
  themeTokens,
} from '../lib/web-native/tokens-map.js'
import {
  FONT_FILES,
  readTokensCss,
  scaffoldNote,
  scaffoldShotWorkspace,
  tokensCss,
} from '../lib/web-native/tokens-css.js'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { runPreflight } from '../lib/web-native/preflight.js'
import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG_ROOT = resolve(HERE, '..')
const STYLE_LIBRARY = join(PKG_ROOT, 'skills', 'canvas-studio-creation', 'references', 'style-library.md')
const HEX = /^#[0-9A-F]{6}$/u

/** 从 tokens.css 全文里取某个变量的值（`:root` 里一行一条，够用且比正则扫描稳）。 */
function varOf(css, name) {
  const match = new RegExp(`^\\s*${name}:\\s*(.+);$`, 'mu').exec(css)
  assert.ok(match !== null, `tokens.css 里应有 ${name}`)
  return match[1].trim()
}

// ── T-38 判据 1：主题基座机械映射（4 主题 × 6 变量逐项对账） ──
test('T-38 主题对账：4 主题的 --wn-color-* / --wn-ease / --wn-motion-unit 与 ThemePreset 逐项相等', () => {
  const ids = Object.keys(THEMES)
  assert.equal(ids.length, 4, `主题应为 4 个，实际 ${ids.join(',')}`)
  for (const id of ids) {
    const theme = THEMES[id]
    const tokens = themeTokens(theme)
    const aligned = {
      '--wn-color-bg': [tokens.bg, theme.backgroundColor],
      '--wn-color-bg-layer': [tokens.bgLayer, theme.backgroundLayer],
      '--wn-color-fg': [tokens.fg, theme.textColor],
      '--wn-color-accent': [tokens.accent, theme.accent],
    }
    for (const [name, [actual, expected]] of Object.entries(aligned)) {
      assert.equal(actual, expected, `${id} 的 ${name} 应等于 ThemePreset 真值 ${expected}`)
    }
    // 动效基线：缓动名 → CSS 曲线必须是登记过的（未登记的回落等于静默改了节奏）。
    assert.ok(
      Object.hasOwn(EASING_TO_CSS, theme.motion.easing),
      `${id} 的缓动 ${theme.motion.easing} 未登记在 EASING_TO_CSS`,
    )
    assert.equal(tokens.ease, EASING_TO_CSS[theme.motion.easing])
    const expectedMs = Math.round((theme.motion.unitDurationInFrames / TOKEN_BASE_FPS) * 1000)
    assert.equal(tokens.motionUnit, `${String(expectedMs)}ms`, `${id} 的 motion-unit 帧数换算错了`)

    // 生成出来的 CSS 必须真的带上这六项（映射对了但没落盘 = 等于没做）。
    const css = tokensCss({ themeId: id }).css
    assert.equal(varOf(css, '--wn-color-bg'), theme.backgroundColor)
    assert.equal(varOf(css, '--wn-color-accent'), theme.accent)
    assert.equal(varOf(css, '--wn-motion-unit'), `${String(expectedMs)}ms`)
  }
})

test('T-38 主题对账：fps 变化只改 motion-unit，不改颜色', () => {
  const theme = THEMES[DEFAULT_THEME_ID]
  const at60 = themeTokens(theme, 60)
  assert.equal(at60.bg, theme.backgroundColor)
  assert.equal(at60.accent, theme.accent)
  // 12 帧 @30fps = 400ms，@60fps = 200ms
  assert.equal(themeTokens(theme, 30).motionUnit, '400ms')
  assert.equal(at60.motionUnit, '200ms')
})

// ── T-38 判据 2：`resolveTheme` 静默回落必须被单独断言（§6.6 第 4 条） ──
test('T-38 回落：未知 themeId 静默回落 cold-tech 且 fellBack=true（不许静默换色）', () => {
  const direct = resolveTheme('no-such-theme')
  assert.equal(direct.fellBack, true)
  assert.equal(direct.theme.id, DEFAULT_THEME_ID)

  const generated = tokensCss({ themeId: 'no-such-theme' })
  assert.equal(generated.fellBack, true, 'tokensCss 必须把回落事实回传给调用方')
  assert.equal(generated.theme.id, DEFAULT_THEME_ID)
  assert.match(generated.css, /已静默回落/u, '回落时 tokens.css 头部必须留痕')

  // 显式空串 / undefined 不是「回落」—— 那是「没指定，用缺省」，两者必须能区分。
  assert.equal(resolveTheme('').fellBack, false)
  assert.equal(resolveTheme(undefined).fellBack, false)
  assert.equal(tokensCss({}).fellBack, false)
  assert.doesNotMatch(tokensCss({}).css, /已静默回落/u)
  // 合法 id 不许误报回落。
  assert.equal(tokensCss({ themeId: 'ink-press' }).fellBack, false)
})

// ── T-38 判据 3：30 行风格映射 0 空值 + 与 style-library.md 双向对账 ──
test('T-38 风格覆盖：30 条风格行的键与 style-library.md 逐字一致（双向）', async () => {
  const md = await readFile(STYLE_LIBRARY, 'utf8')
  const lines = md.split('\n')
  // 表头是「| 风格 | 适用 | Look tokens（5 项） | 风格段与镜头要点 |」，从这里往下取数据行。
  const headerAt = lines.findIndex((line) => /^\|\s*风格\s*\|/u.test(line))
  assert.ok(headerAt >= 0, 'style-library.md 里找不到「| 风格 |」表头')
  const rows = []
  for (const line of lines.slice(headerAt + 2)) {
    if (!line.startsWith('|')) break
    const name = line.split('|')[1]?.trim()
    if (name !== undefined && name.length > 0) rows.push(name)
  }
  assert.equal(rows.length, 30, `style-library.md 应有 30 行，实际 ${String(rows.length)}`)

  const keys = Object.keys(STYLE_OVERRIDES)
  assert.equal(keys.length, 30, `STYLE_OVERRIDES 应有 30 条，实际 ${String(keys.length)}`)
  assert.deepEqual([...keys].sort(), [...rows].sort(), '风格键与 md 行名必须一一对应（多/少/错字都算）')
})

test('T-38 风格覆盖：30 条 0 空值 —— 颜色合法、字号倾向枚举内、依据非空', () => {
  const allowed = new Set(['compact', 'normal', 'display'])
  const entries = Object.entries(STYLE_OVERRIDES)
  assert.equal(entries.length, 30, `STYLE_OVERRIDES 应有 30 条，实际 ${String(entries.length)}`)
  for (const [name, override] of entries) {
    assert.match(override.accent, HEX, `${name} 的 accent 不是 #RRGGBB：${override.accent}`)
    assert.match(override.accent2, HEX, `${name} 的 accent2 不是 #RRGGBB：${override.accent2}`)
    assert.notEqual(override.accent, override.accent2, `${name} 的两个强调色撞了，图表两条线会分不清`)
    assert.ok(allowed.has(override.display), `${name} 的字号倾向越界：${override.display}`)
    assert.ok(override.basis.trim().length >= 6, `${name} 缺「凭什么定这个色」的依据`)
  }
  // 逐条能取到（键名带空格 / 中文的作品最容易在查表时静默 miss）。
  for (const name of Object.keys(STYLE_OVERRIDES)) {
    assert.equal(resolveStyleOverride(name)?.accent, STYLE_OVERRIDES[name].accent)
  }
  assert.equal(resolveStyleOverride('不存在的风格'), undefined)
  assert.equal(resolveStyleOverride(undefined), undefined)
})

test('T-38 风格覆盖：覆盖只动颜色不动 motion（跨镜节奏锚不得被风格改写）', () => {
  const theme = THEMES[DEFAULT_THEME_ID]
  const base = tokensCss({ themeId: theme.id })
  const styled = tokensCss({ themeId: theme.id, styleRow: '终端代码雨' })
  assert.equal(styled.style?.accent, STYLE_OVERRIDES['终端代码雨'].accent)
  assert.equal(varOf(styled.css, '--wn-color-accent'), STYLE_OVERRIDES['终端代码雨'].accent)
  assert.equal(varOf(styled.css, '--wn-ease'), varOf(base.css, '--wn-ease'))
  assert.equal(varOf(styled.css, '--wn-motion-unit'), varOf(base.css, '--wn-motion-unit'))
  // 底色/正文色仍来自主题（风格行只给强调色，不许改整屏底色）。
  assert.equal(varOf(styled.css, '--wn-color-bg'), theme.backgroundColor)
  assert.equal(varOf(styled.css, '--wn-color-fg'), theme.textColor)
  // 头部要写明用了哪一行 + 依据，否则创作者无法自查「为什么是这个色」。
  assert.match(styled.css, /风格覆盖：终端代码雨/u)
  assert.match(styled.css, new RegExp(STYLE_OVERRIDES['终端代码雨'].basis, 'u'))
})

// ── T-38 判据 4：3 条成片预设（主题 + 风格行组合）全部可解析 ──
test('T-38 成片预设：3 条预设的 themeId / styleRow 全部命中真值表', () => {
  assert.equal(FILM_PRESETS.length, 3, `成片预设应为 3 条，实际 ${String(FILM_PRESETS.length)}`)
  const seen = new Set()
  for (const preset of FILM_PRESETS) {
    assert.ok(Object.hasOwn(THEMES, preset.themeId), `${preset.id} 的 themeId 不存在：${preset.themeId}`)
    assert.ok(
      Object.hasOwn(STYLE_OVERRIDES, preset.styleRow),
      `${preset.id} 的 styleRow 不在 30 条里：${preset.styleRow}`,
    )
    assert.ok(!seen.has(preset.themeId), `预设 ${preset.id} 与其它预设主题重复，3 条预设应覆盖不同基座`)
    seen.add(preset.themeId)
    assert.equal(resolveFilmPreset(preset.id)?.name, preset.name)

    // 预设优先：同时给 themeId / styleRow 时以预设为准（否则组合语义就散了）。
    const generated = tokensCss({ filmPreset: preset.id, themeId: 'warm-ember', styleRow: '黑色电影' })
    assert.equal(generated.theme.id, preset.themeId, `${preset.id} 未被预设覆盖`)
    assert.equal(generated.style?.accent, STYLE_OVERRIDES[preset.styleRow].accent)
  }
  assert.equal(resolveFilmPreset('no-such-preset'), undefined)
})

// ── T-38 判据 5：白名单与「HTML 专属」标注（边界必须写明） ──
test('T-38 白名单：18 个变量三分（主题对齐 / HTML 专属 / 其余），并写进 CSS 注释', () => {
  assert.equal(TOKEN_VARIABLES.length, 18)
  assert.equal(TOKEN_SET.size, 18, '白名单不得有重复项')
  for (const name of TOKEN_VARIABLES) assert.match(name, /^--wn-[a-z0-9-]+$/u, `变量名不合规：${name}`)

  // 主题对齐与 HTML 专属必须**恰好**把白名单切两半：漏一个 = 有人以为它跟 Remotion 对得上。
  const union = new Set([...THEME_ALIGNED_VARIABLES, ...HTML_ONLY_VARIABLES])
  assert.deepEqual([...union].sort(), [...TOKEN_VARIABLES].sort(), '两份标注并集必须等于白名单全集')
  for (const name of THEME_ALIGNED_VARIABLES) {
    assert.ok(!HTML_ONLY_VARIABLES.has(name), `${name} 同时被标成两类`)
  }
  assert.equal(THEME_ALIGNED_VARIABLES.size, 6)
  assert.equal(HTML_ONLY_VARIABLES.size, 12)

  const css = tokensCss().css
  for (const name of HTML_ONLY_VARIABLES) {
    assert.ok(css.includes(name), `tokens.css 头部应标注 ${name} 为 HTML 专属`)
  }
  assert.match(css, /HTML 专属变量/u)
  // 按白名单顺序输出（白名单是 SSOT，排版跟它走）。
  const positions = TOKEN_VARIABLES.map((name) => css.indexOf(`${name}:`))
  assert.deepEqual(positions, [...positions].sort((a, b) => a - b), 'tokens.css 的变量顺序应与白名单一致')
})

test('T-38 白名单：未知 --wn-* 变量被点名（不阻断，供自查）', () => {
  assert.deepEqual(unknownTokenVariables(['--wn-color-bg', '--wn-nope']), ['--wn-nope'])
  // 非 --wn- 前缀的自定义属性不在白名单口径内（§6.6 第 1 条：不做硬闸）。
  assert.deepEqual(unknownTokenVariables(['--my-own-thing', '--x']), [])
})

// ── T-38 判据 6：派生色是纯函数、可复算 ──
test('T-38 派生色：mixHex / deriveAccent2 / deriveMuted 纯函数且输出合法', () => {
  assert.equal(mixHex('#000000', '#FFFFFF', 0), '#000000')
  assert.equal(mixHex('#000000', '#FFFFFF', 1), '#FFFFFF')
  assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080')
  assert.equal(mixHex('#FFF', '#000', 1), '#000000', '三位缩写应被展开')

  for (const id of Object.keys(THEMES)) {
    const theme = THEMES[id]
    const tokens = themeTokens(theme)
    assert.match(tokens.accent2, HEX)
    assert.match(tokens.muted, HEX)
    // 两次调用必须一致（含浮点舍入）—— 否则同一主题两次生成会漂色。
    assert.equal(themeTokens(theme).accent2, tokens.accent2)
    assert.equal(themeTokens(theme).muted, tokens.muted)
    assert.notEqual(tokens.accent2, tokens.accent)
    assert.notEqual(tokens.muted, tokens.fg)
  }
  // 推导函数本身就是「按输入算」，不读全局。
  assert.equal(deriveAccent2('#22D3EE'), mixHex('#22D3EE', '#A78BFA', 0.55))
  assert.equal(deriveMuted('#E6EDF3'), mixHex('#E6EDF3', '#0B1220', 0.42))
})

// ── T-38 判据 7：3 镜样例生成后 WN-01 / WN-04 全绿 ──
test('T-38 脚手架：3 镜样例落盘（tokens.css + 字体）后 WN-01/WN-04 全绿', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-tokens-'))
  try {
    const shots = FILM_PRESETS.map((preset, index) => ({ preset, shotId: `shot-${String(index + 1).padStart(2, '0')}` }))
    for (const { preset, shotId } of shots) {
      const result = await scaffoldShotWorkspace(join(root, 'p1'), shotId, { filmPreset: preset.id })
      assert.ok(existsSync(result.tokensPath), `${shotId} 应生成 tokens.css`)
      assert.equal(result.themeId, preset.themeId)
      assert.equal(result.fellBack, false)
      assert.equal(result.styleRow, preset.styleRow)
      assert.ok(result.fonts.linked + result.fonts.copied >= FONT_FILES.length, '字体应全部落位')

      const shotDir = result.shotDir
      for (const file of FONT_FILES) {
        assert.ok(existsSync(join(shotDir, 'fonts', file)), `${shotId} 缺字体 ${file}`)
      }

      const css = await readTokensCss(result.tokensPath)
      assert.equal(varOf(css, '--wn-color-bg'), THEMES[preset.themeId].backgroundColor)
      // @font-face 必须指到镜页自己的 ./fonts/（决策 B：禁系统字体，来源得在本地）。
      const faces = css.match(/@font-face\s*\{[\s\S]*?\}/gu) ?? []
      assert.equal(faces.length, 2, `${shotId} 应有 400/700 两个 @font-face`)
      for (const face of faces) {
        assert.match(face, /font-family:\s*'Noto Sans SC'/u)
        assert.match(face, /url\('\.\/fonts\/noto-sans-sc-(400|700)\.woff2'\)/u)
        assert.match(face, /font-display:\s*block/u, 'font-display 必须 block：首帧不许闪回退字体')
      }

      // 镜页 HTML 只用 tokens.css + 本地字体 ⇒ WN-01（零外链）/ WN-04（资产齐全）必须全绿。
      const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
<link rel="stylesheet" href="./tokens.css"></head>
<body data-canvas="1920x1080" data-shot-seconds="6"><div data-bind="title">样例</div></body></html>`
      const htmlPath = join(shotDir, 'index.html')
      await writeFile(htmlPath, html, 'utf8')
      const doc = await loadHtmlDocument(htmlPath)
      const verdict = runPreflight(doc, {
        only: ['WN-01', 'WN-04'],
        canvas: { width: 1920, height: 1080 },
        shotSeconds: 6,
      })
      for (const entry of verdict.results) {
        // `severity` 是规则声明的等级（WN-01/04 都是 error），过没过看 `ok`。
        assert.equal(entry.ok, true, `${shotId} 的 ${entry.id} 应 PASS：${entry.detail ?? ''}`)
      }
      assert.match(String(verdict.results.find((entry) => entry.id === 'WN-01')?.detail), /零外链/u)
      assert.equal(verdict.ok, true)

      // 回执一句话要能读懂（工具返回给 agent 的就是它）。
      const note = scaffoldNote({ ...result, fonts: result.fonts })
      assert.match(note, new RegExp(preset.themeId, 'u'))
      assert.match(note, new RegExp(preset.styleRow, 'u'))
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-38 脚手架：重复调用幂等（tokens.css 覆盖写、字体不重复落）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-tokens-idem-'))
  try {
    const first = await scaffoldShotWorkspace(join(root, 'p2'), 's1', { themeId: 'ink-press' })
    const before = await readTokensCss(first.tokensPath)
    const second = await scaffoldShotWorkspace(join(root, 'p2'), 's1', { themeId: 'neon-data' })
    const after = await readTokensCss(second.tokensPath)
    assert.equal(second.fonts.linked + second.fonts.copied, 0, '字体已存在时不应再链/拷一遍')
    assert.notEqual(before, after, '第二次生成应覆盖 tokens.css（单向生成，不读回）')
    assert.equal(varOf(after, '--wn-color-bg'), THEMES['neon-data'].backgroundColor)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
