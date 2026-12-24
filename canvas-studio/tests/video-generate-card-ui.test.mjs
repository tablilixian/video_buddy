/**
 * 视频生成卡底栏改版（2026-12-24 用户拍板）。
 *
 * 三件事：
 *   1. 头部「音频」开关重做 —— 带绿点的胶囊 → 明确开关按钮；关 = 整体灰（无亮色），
 *      开 = 滑块右移 + 主题色；暗/亮两套主题都要有覆盖；
 *   2. 底栏高级入口隐藏（模型选择 / 风格 / 摄像机 / 运镜 / ✦）—— **只隐藏入口、能力保留**
 *      （`SHOW_VIDEO_CARD_ADVANCED = false`，改回 true 即恢复；参数写入 / 弹层组件原样在）；
 *   3. 原「画幅 · 时长 · 清晰度」三合一 spec chip 拆成三个独立控件（原顺序：横竖屏 → 时长 →
 *      分辨率），各自向上弹出；时长增加「自定义」输入（5–15 整数，与 Host clampDuration 同尺），
 *      不引入「不锁定」。
 *
 * 源码级字符串断言（与 canvas-video-chips-req031.test.mjs 同款手法）。
 * 运行：corepack yarn test:smoke（纯读源码，不需要 build）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

/** 剥掉 JS/TSX 注释（只留代码），避免注释里的说明文字误伤「不得出现」类断言。 */
const codeOnly = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

test('2026-12-24 底栏改版：高级入口只隐藏、不删除（SHOW_VIDEO_CARD_ADVANCED 开关）', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  assert.match(card, /const SHOW_VIDEO_CARD_ADVANCED = false/, '高级入口总开关必须是常量 false（以后恢复只改这一处）')
  // 五处入口：模型 / 风格+摄像机+运镜 / ✦ —— 都在开关保护下
  assert.match(card, /\{SHOW_VIDEO_CARD_ADVANCED && \(\s*<span className="csInputSel">\s*<button\s*type="button"\s*className=\{openPop === 'model'/, '模型选择入口必须被开关包住')
  assert.match(card, /\{SHOW_VIDEO_CARD_ADVANCED && brief === null && \(/, '风格/摄像机/运镜必须被开关包住（并与母语 brief 退场条件叠加）')
  assert.match(card, /\{SHOW_VIDEO_CARD_ADVANCED && \(\s*<span className="csInputPill csInputPillIcon"/, '✦ 入口必须被开关包住')
  // 能力保留：弹层组件 / 参数写入 / 清单数据都还在源码里
  assert.match(card, /const VIDEO_MODELS = \[/, '模型清单保留（恢复入口即用）')
  assert.match(card, /togglePop\('model'\)/, '模型弹层逻辑保留')
  assert.match(card, /<StylePicker selectedId=\{styleId\} onSelect=\{selectStyle\} \/>/, '风格选择器保留')
  assert.match(card, /cameraPopNode\(t\('vinCameraSubVideo'\)\)/, '摄像机面板保留')
  assert.match(card, /<FilmSetupPanel/, '运镜（影片设置）面板保留')
  assert.match(card, /title=\{t\('vinEnhanceTitle'\)\}/, '✦ 入口的提示文案保留')
})

test('2026-12-24 音频开关：role=switch + 关态全灰（无绿点/无亮色）+ 开态主题色 + 暗亮双主题覆盖', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  const styles = await read('src/client/styles.ts')
  const uiDicts = await read('src/client/studio-ui-dicts.ts')
  // 结构与行为：仍是 generateAudio 的开关，文案保留「音频」
  assert.match(card, /role="switch"/, '必须声明 role=switch')
  assert.match(card, /aria-checked=\{audioOn\}/, '必须报告开/关状态（aria-checked）')
  assert.match(card, /className=\{audioOn \? 'csAudioSwitch on' : 'csAudioSwitch'\}/, '开关用 csAudioSwitch / .on 两态')
  assert.match(card, /t\('vinAudioOnText'\)/, '文案「音频」保留')
  assert.match(card, /commitRaw\('generateAudio', next \? undefined : false\)/, '开关行为不变（开=删键 / 关=false）')
  // 旧绿点胶囊退役
  assert.equal(codeOnly(card).includes('csAudioChip'), false, '旧 csAudioChip 胶囊必须退役')
  assert.equal(codeOnly(card).includes('csAudioDot'), false, '旧 csAudioDot 绿点必须退役')
  assert.equal(codeOnly(styles).includes('.csAudioChip'), false, '样式里的旧 .csAudioChip 必须清掉')
  assert.equal(codeOnly(styles).includes('.csAudioDot'), false, '样式里的旧 .csAudioDot 必须清掉')
  // 关态规则体：只有中性灰（透明/描边/文字/轨道），没有橙/绿/白等亮色
  const offRule = styles.match(/\n\.csAudioSwitch \{[^}]*\}/)?.[0] ?? ''
  assert.ok(offRule.length > 0, '必须有 .csAudioSwitch 基础规则')
  const offColors = offRule.replace(/\/\*[\s\S]*?\*\//g, '').match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)/g) ?? []
  assert.ok(offColors.length > 0, '关态规则里应有色值（防止匹配错规则）')
  for (const color of offColors) {
    assert.match(color, /^#(2d343f|232830|343c48|6b737f|9aa2ae)$|^transparent$/i, `关态不得出现亮色元素：${color}`)
  }
  assert.match(styles, /\.csAudioSwitchKnob \{[^}]*background: #6b737f/, '关态滑块是中性灰')
  // 开态：滑块右移 + 主题色
  assert.match(styles, /\.csAudioSwitch\.on \.csAudioSwitchKnob \{[^}]*background: #ffb066[^}]*translateX\(12px\)/, '开态滑块右移 + 暗色主题橙')
  // 亮色覆盖成对（body:not([data-ds-dark-theme])）
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csAudioSwitch \{/, '亮色主题：开关文字/描边覆盖')
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csAudioSwitchTrack \{/, '亮色主题：轨道覆盖')
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csAudioSwitchKnob \{/, '亮色主题：滑块覆盖')
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csAudioSwitch\.on \.csAudioSwitchKnob \{[^}]*#c26a10/, '亮色主题：开态滑块用亮色橙')
  assert.match(uiDicts, /vinAudioOnText: '音频'/, '字典中文文案保留')
})

test('2026-12-24 三控件拆开：横竖屏 → 时长 → 分辨率，各自向上弹出，原三合一 spec 退役', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  const code = codeOnly(card)
  // 视频分支：三个独立弹层状态；原三合一（video 侧）不再出现
  for (const key of ['aspect', 'duration', 'resolution']) {
    assert.match(code, new RegExp(`openPop === '${key}'`), `缺少 ${key} 控件弹层`)
  }
  const videoStart = code.indexOf(") : (\n        <div className=\"csInputCardFoot\">")
  assert.ok(videoStart > 0, '必须能定位到 video 底栏分支')
  const videoBranch = code.slice(videoStart)
  assert.equal(videoBranch.includes("openPop === 'spec'"), false, '视频侧三合一 spec 弹层必须退役')
  assert.match(videoBranch, /togglePop\('aspect'\)[\s\S]*togglePop\('duration'\)[\s\S]*togglePop\('resolution'\)/, '顺序必须是 横竖屏 → 时长 → 分辨率（原顺序）')
  // 三个控件各自的弹层内容（向上弹出 = 复用 csChipPop，锚点 bottom: calc(100% + 11px)）
  assert.match(videoBranch, /csChipPop csVidAspectPop[\s\S]*?vinSectionAspect[\s\S]*?VIDEO_RATIOS/, '横竖屏弹层 = 画幅比例 + VIDEO_RATIOS')
  assert.match(videoBranch, /csChipPop csVidDurationPop[\s\S]*?vinSectionDuration[\s\S]*?VIDEO_DURATIONS/, '时长弹层 = 目标时长 + VIDEO_DURATIONS')
  assert.match(videoBranch, /csChipPop csVidResolutionPop[\s\S]*?vinSectionResolution[\s\S]*?RESOLUTION_DISPLAY/, '分辨率弹层 = 清晰度 + RESOLUTION_DISPLAY')
  assert.match(videoBranch, /vinSectionUpgrade[\s\S]*?upgradeTargets\.map/, '升档重出区保留在分辨率弹层')
})

test('2026-12-24 自定义时长：5–15 整数（与 clampDuration 同尺），无「不锁定」', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  const code = codeOnly(card)
  const uiDicts = await read('src/client/studio-ui-dicts.ts')
  assert.match(card, /const VIDEO_DURATION_MIN = 5/, '下限 = Host MIN_VIDEO_DURATION_SECONDS(5)')
  assert.match(card, /const VIDEO_DURATION_MAX = 15/, '上限 = H3 maxDur(15)')
  assert.match(code, /<input[\s\S]*?type="number"[\s\S]*?min=\{VIDEO_DURATION_MIN\}[\s\S]*?max=\{VIDEO_DURATION_MAX\}/, '自定义输入必须是数字框并带 5–15 范围')
  assert.match(code, /aria-label=\{t\('vinDurationCustomAria'\)\}/, '输入框要有无障碍名')
  assert.match(code, /const commitDurationCustom = \(\): void => \{[\s\S]*?Math\.min\(VIDEO_DURATION_MAX, Math\.max\(VIDEO_DURATION_MIN, Math\.round\(parsed\)\)\)[\s\S]*?commitRaw\('duration', clamped\)/, '提交时按 5–15 钳制再写 duration')
  assert.match(code, /onKeyDown=\{\(event\) => \{[\s\S]*?event\.key === 'Enter'[\s\S]*?commitDurationCustom\(\)/, 'Enter 提交')
  assert.match(code, /onBlur=\{\(\) => \{ commitDurationCustom\(\) \}\}/, '失焦提交')
  // 预设六档与「自定义」并存；不引入「不锁定」
  assert.match(card, /const VIDEO_DURATIONS = \[4, 6, 8, 10, 12, 15\] as const/, '预设六档保留')
  assert.match(code, /commitRaw\('duration', d\)/, '预设档仍写 duration')
  assert.match(code, /t\('vinDurationCustom'\)/, '自定义行文案走字典')
  assert.equal(code.includes('不锁定'), false, '视频时长不引入「不锁定」')
  assert.match(uiDicts, /vinDurationCustom: '自定义'[\s\S]*?vinDurationCustomAria: '自定义时长（秒）'/, '中文字典成对存在')
  assert.match(uiDicts, /vinDurationCustom: 'Custom'[\s\S]*?vinDurationCustomAria: 'Custom duration \(seconds\)'/, '英文字典成对存在')
})

test('2026-12-24 样式：自定义时长行暗亮双主题覆盖；字典三标题中英成对', async () => {
  const styles = await read('src/client/styles.ts')
  const uiDicts = await read('src/client/studio-ui-dicts.ts')
  assert.match(styles, /\.csVidDurCustom \{/, '自定义时长行样式存在')
  assert.match(styles, /\.csVidDurCustomOn \{ background: #2b323d; \}/, '选中自定义行暗色高亮')
  assert.match(styles, /\.csVidDurInput:focus \{ border-color: #ffb066; \}/, '输入框聚焦态')
  for (const sel of ['.csVidDurCustomOn', '.csVidDurInput', '.csVidDurInput::placeholder', '.csVidDurInput:focus', '.csVidDurUnit']) {
    assert.ok(styles.includes(`body:not([data-ds-dark-theme]) ${sel}`), `亮色主题缺少 ${sel} 覆盖`)
  }
  for (const key of ['vinAspectTitleVideo', 'vinDurationTitleVideo', 'vinResolutionTitleVideo', 'vinDurationCustom', 'vinDurationCustomAria']) {
    const hits = uiDicts.match(new RegExp(`\\b${key}:`, 'g')) ?? []
    assert.equal(hits.length, 2, `字典 ${key} 必须中英各一条（实得 ${hits.length}）`)
  }
  assert.match(uiDicts, /vinAspectTitleVideo: '画幅比例（16:9 横屏 \/ 9:16 竖屏 \/ 1:1 方幅）'/, '横竖屏标题中文')
  assert.match(uiDicts, /vinDurationTitleVideo: '时长（预设六档或自定义 5–15 秒整数；写 duration 走 clampDuration）'/, '时长标题中文')
  assert.match(uiDicts, /vinResolutionTitleVideo: '清晰度三档（480P \/ 720P \/ 1080P；未指定时跟随项目预置或设置页默认）'/, '分辨率标题中文')
})
