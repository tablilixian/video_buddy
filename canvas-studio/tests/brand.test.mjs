/**
 * brand 令牌纯函数冒烟测试（brand-identity-proposal.md §3）。
 * 直连 Host tsc 编译产物 lib/brand.js。运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BRAND_FIXED, BRAND_PRESETS, brandCssText, DEFAULT_BRAND_PRESET, FAVICON_DATA_URL, resolveBrandPreset,
} from '../lib/brand.js'

test('resolveBrandPreset：未知/空 id 一律回退默认（Spectrum 07 电光蓝）', () => {
  assert.equal(resolveBrandPreset(undefined).id, DEFAULT_BRAND_PRESET)
  assert.equal(resolveBrandPreset(null).id, DEFAULT_BRAND_PRESET)
  assert.equal(resolveBrandPreset('nope').id, DEFAULT_BRAND_PRESET)
  assert.equal(resolveBrandPreset('ocean-blue').id, 'ocean-blue')
  assert.equal(resolveBrandPreset('amber-creative').id, 'amber-creative')
})

test('Playsout 方案 A：默认 Spectrum 07，四套预设均取官方单色 Spectrum 且底色为 Anthracite', () => {
  const officialSpectrum = new Set(['#3A86FF', '#8338EC', '#FF006E', '#FFBE0B'])
  assert.equal(BRAND_PRESETS[DEFAULT_BRAND_PRESET].accent, '#3A86FF')
  for (const preset of Object.values(BRAND_PRESETS)) {
    assert.ok(officialSpectrum.has(preset.accent), `${preset.id} accent 必须是官方 Spectrum 色`)
    // 一屏只用一个 Spectrum 色：不造衍生强弱色
    assert.equal(preset.accentStrong, preset.accent)
    assert.equal(preset.accentDeep, preset.accent)
  }
  const css = brandCssText(DEFAULT_BRAND_PRESET)
  assert.ok(css.includes('--cs-bg: #25282A;'), '深色首页底必须是 Anthracite')
  assert.ok(css.includes('--cs-shell: #25282A;'), '深色画布壳必须是 Anthracite')
  assert.ok(css.includes('--cs-grad-text: var(--cs-accent);'), '标题文字色不得残留旧紫渐变')
  assert.ok(!/7C6CFF|5B4BD6|22d3ee|ff5fa2/iu.test(css), '令牌表不得残留旧紫/青/粉硬编码')
})

test('brandCssText：输出含预设选择器、双轨明暗、固定色与非配色令牌', () => {
  const css = brandCssText('cinema-violet')
  assert.ok(css.includes('body[data-cs-brand="cinema-violet"]'))
  assert.ok(css.includes('body[data-ds-dark-theme][data-cs-brand="cinema-violet"]'))
  // 固定功能色（不随预设切换）
  assert.ok(css.includes(`--cs-gold: ${BRAND_FIXED.gold};`))
  assert.ok(css.includes(`--cs-teal: ${BRAND_FIXED.teal};`))
  // 非配色令牌
  assert.ok(css.includes('--cs-radius-md: 8px;'))
  assert.ok(css.includes('--cs-duration-base: 200ms;'))
  assert.ok(css.includes('--cs-ease: cubic-bezier(0.2, 0, 0, 1);'))
  // 深色轨道取主 accent，浅色轨道取 deep
  assert.ok(css.includes(`--cs-accent: ${BRAND_PRESETS['cinema-violet'].accent};`))
  assert.ok(css.includes(`--cs-accent: ${BRAND_PRESETS['cinema-violet'].accentDeep};`))
  // 选中节点光环
  assert.ok(css.includes('--cs-glow-accent: 0 0 0 1px var(--cs-accent-soft)'))
})

/**
 * DD-03 踩到的真问题：`--cs-glow-accent` 一度**只在暗色轨定义**，浅色轨完全没有
 * —— 浅色主题下 var() 一路退到空值，选中态只剩一根 1px 描边，几乎读不出来。
 * 主题敏感的令牌必须两轨都在，否则「浅色主题同款效果」这句话在代码里是假的。
 */
test('DD-03：主题敏感令牌必须明暗两轨都定义（缺一轨 = 该效果在另一主题下消失）', () => {
  const css = brandCssText(DEFAULT_BRAND_PRESET)
  const darkAt = css.indexOf('body[data-ds-dark-theme]')
  assert.ok(darkAt > 0, 'brandCssText 必须产出暗色轨')
  const lightBlock = css.slice(0, darkAt)
  const darkBlock = css.slice(darkAt)
  const themeSensitive = [
    '--cs-glow-accent', // 选中光晕
    '--cs-gate',        // 片门暗带
    '--cs-scrim',       // 生成中遮罩
    '--cs-node', '--cs-node-hi', // 节点面 / 悬停面
    '--cs-line', '--cs-line-hi', // 发型线
    '--cs-canvas-bg',   // 画布最深档
    // DD-08：浮层档。它是**最该被这条守卫钉住**的一个 —— 浅色轨的值与壳同为
    // #FFFFFF（靠描边 + 投影区分，见 preview-rail.mjs 的分主题断言），缺了浅色轨
    // 不会「看不出问题」，而是浮层直接没有底色、菜单半透明糊在列表上。
    '--cs-float',
  ]
  for (const token of themeSensitive) {
    assert.ok(lightBlock.includes(`${token}:`), `浅色轨缺 ${token}`)
    assert.ok(darkBlock.includes(`${token}:`), `暗色轨缺 ${token}`)
  }
})

test('brandCssText：四套预设全部产出完整令牌（颜色 / 间距 / 圆角 / 阴影 / 动效）', () => {
  const required = [
    '--cs-accent:', '--cs-accent-strong:', '--cs-accent-deep:', '--cs-accent-soft:',
    '--cs-canvas-bg:', '--cs-canvas-bg-l1:', '--cs-canvas-grid:', '--cs-canvas-grid-major:',
    '--cs-gold:', '--cs-teal:', '--cs-radius-sm:', '--cs-radius-lg:', '--cs-shadow-1:', '--cs-shadow-3:',
    '--cs-duration-fast:', '--cs-duration-slow:', '--cs-ease:',
  ]
  for (const id of Object.keys(BRAND_PRESETS)) {
    const css = brandCssText(id)
    for (const token of required) {
      assert.ok(css.includes(token), `${id} 缺少 ${token}`)
    }
  }
})

test('brandCssText：未知预设回退默认选择器（设置文档损坏兜底）', () => {
  const css = brandCssText('bogus-preset')
  assert.ok(css.includes(`[data-cs-brand="${DEFAULT_BRAND_PRESET}"]`))
  assert.ok(!css.includes('bogus-preset'))
})

test('FAVICON_DATA_URL：合法 data: URL 且含红眼炭黑底图标', () => {
  assert.ok(FAVICON_DATA_URL.startsWith('data:image/svg+xml;charset=utf-8,'))
  assert.ok(FAVICON_DATA_URL.includes('%3Csvg'))
  const decoded = decodeURIComponent(FAVICON_DATA_URL.split(',')[1] ?? '')
  assert.ok(decoded.includes('viewBox="0 0 32 32"'))
  assert.ok(decoded.includes('#25282A'))
  assert.ok(decoded.includes('data:image/png;base64,'))
  assert.ok(!decoded.includes('#7C6CFF'), 'favicon 不得残留旧场记板紫色')
})
