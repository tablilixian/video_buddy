/**
 * REQ-028：首页规格草稿域（src/lobby-spec.ts）的真值测试。
 *
 * 与源码文本守卫（lobby-claim / lobby-stash）不同，这里**真 import** 编译产物：
 * 分辨率「展示口径 ↔ 真值档位」映射是拍板钉死的口径（2026-10-06：展示跟演示
 * 480P/720P/1080P，内部映射 480p/736p/2k，不新增 1080P 实体档位），写错一个
 * 字面量就是「界面说 1080P、出图按 736p」这类只有生成之后才暴露的错位 ——
 * 必须用直连断言钉住，读源码文本守不住。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke（先 build 再测，
 * import 的是 lib/lobby-spec.js）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  RESOLUTION_DISPLAY,
  DEFAULT_LOBBY_RESOLUTION,
  resolutionDisplay,
  LOBBY_ASPECTS,
  LOBBY_MODELS,
  DEFAULT_LOBBY_MODEL,
  lobbyModelLabel,
  LOBBY_DURATION_PRESETS,
  LOBBY_DURATION_CUSTOM,
  defaultLobbySpec,
  buildLobbyPlan,
  durationChipOf,
  formatChipLabel,
  LOBBY_MODE_COPY_KEYS,
} from '../lib/lobby-spec.js'

test('REQ-028 拍板②：分辨率展示口径 ↔ 真值档位映射（720P→720p、1080P→1080p）', () => {
  // 三档展示名与倍数 meta 逐字对齐演示 HTML（480P 0.4× / 720P 推荐 / 1080P 2.0×）。
  assert.deepEqual(
    RESOLUTION_DISPLAY.map(item => [item.label, item.meta]),
    [['480P', '0.4×'], ['720P', '推荐'], ['1080P', '2.0×']],
  )
  // 2026-10-27 起展示名与内部键**同名**（不再有「界面说 720P、内部写 736p」这层翻译）。
  assert.deepEqual(
    RESOLUTION_DISPLAY.map(item => item.value),
    ['480p', '720p', '1080p'],
  )
  // 菜单顺序即数组顺序（480P → 720P → 1080P）。默认档 = 大厅改版后的 1080P（2026-12-21）
  // （2026-10-27 拍板：首页这个面板只管视频，图片档位在图片节点里定）。
  assert.equal(DEFAULT_LOBBY_RESOLUTION, '1080p')
  // 真值 → 展示往返一致；未知值回落默认档而不是 undefined（脏数据不炸 chip）。
  for (const item of RESOLUTION_DISPLAY) {
    assert.equal(resolutionDisplay(item.value).value, item.value)
  }
  assert.equal(resolutionDisplay('whatever').value, '720p')
  // 历史键读路径归一（老项目草稿里可能还存着旧键）。
  assert.equal(resolutionDisplay('736p').value, '720p')
  assert.equal(resolutionDisplay('2k').value, '1080p')
})

test('REQ-028 模型三选：MiniMax H3（推荐）/ SeedDance 2.0 / SeedDance 2.5', () => {
  assert.deepEqual(
    LOBBY_MODELS.map(model => [model.id, model.label, model.metaKey ?? null]),
    [
      ['h3', 'MiniMax H3', 'lobbyModelRecommended'],
      ['seeddance-2.0', 'SeedDance 2.0', null],
      ['seeddance-2.5', 'SeedDance 2.5', null],
    ],
  )
  assert.equal(DEFAULT_LOBBY_MODEL, 'h3')
  assert.equal(lobbyModelLabel('seeddance-2.0'), 'SeedDance 2.0')
  // 未知 id 回落默认展示名（脏数据不渲染成 undefined）。
  assert.equal(lobbyModelLabel('nope'), 'MiniMax H3')
})

test('REQ-028 画幅两卡 + 时长三态：预设 10/15/30/60、自定义哨兵、不锁定', () => {
  assert.deepEqual(LOBBY_ASPECTS.map(item => item.value), ['16:9', '9:16'])
  assert.deepEqual(
    LOBBY_ASPECTS.map(item => item.labelKey),
    ['lobbyAspectLandscape', 'lobbyAspectPortrait'],
    '画幅副行文案走字典 key（展示真值在 studio.ui 字典）',
  )
  assert.deepEqual([...LOBBY_DURATION_PRESETS], [10, 15, 30, 60])
  assert.equal(LOBBY_DURATION_CUSTOM, 'custom')
})

test('buildLobbyPlan：画幅恒写、清晰度只在显式选过时写、时长夹取 300 上限、自定义非法丢弃', () => {
  // 演示初始态：16:9 · 未选清晰度 · 15s —— 画幅 / 时长落 plan，**清晰度不落**。
  // 不写的理由：视频缺省链是 设置页 → 出厂 480P，恒写会让首页默认档顶掉用户的
  // 设置页偏好，「没选就用 480P」永远走不到（2026-10-27 拍板）。
  const plan = buildLobbyPlan(defaultLobbySpec('auto'))
  assert.deepEqual(plan, { aspectRatio: '16:9', targetDuration: 15 })
  assert.equal('videoResolution' in (plan ?? {}), false, '没显式选过就不许写 plan（否则压掉设置页默认）')
  // 自定义秒数照落；超上限按 MAX_TARGET_DURATION=300 夹取（分镜预算既有约束，
  // 演示的 600 不跟进 —— 见 lobby-spec.ts 文件头）。
  assert.deepEqual(
    buildLobbyPlan({ ...defaultLobbySpec('auto'), duration: 'custom', durationCustom: '45' }),
    { aspectRatio: '16:9', targetDuration: 45 },
  )
  assert.equal(
    buildLobbyPlan({ ...defaultLobbySpec('auto'), duration: 'custom', durationCustom: '600' })?.targetDuration,
    300,
  )
  // 自定义非法（空串 / 非数字 / 0 / 负数）→ 时长项被丢弃，画幅仍写（规格是伴随
  // 参数，不拦开工）。
  for (const bad of ['', 'abc', '0', '-3']) {
    const result = buildLobbyPlan({ ...defaultLobbySpec('auto'), duration: 'custom', durationCustom: bad })
    assert.deepEqual(result, { aspectRatio: '16:9' }, `durationCustom=${JSON.stringify(bad)}`)
  }
  // 显式选过（resolutionDirty）→ 落 `plan.videoResolution`，且只影响视频。
  const withModel = buildLobbyPlan({
    ...defaultLobbySpec('auto'),
    model: 'seeddance-2.5',
    resolution: '1080p',
    resolutionDirty: true,
  })
  assert.equal('model' in (withModel ?? {}), false)
  assert.equal(withModel?.videoResolution, '1080p', '首页显式选的清晰度必须落 plan —— 否则生成链读不到，还是按设置页出片')
  // 键名是 videoResolution 而不是 resolution：语义收窄为「只作用于视频」，
  // 图片走节点参数 / 设置页图片默认（下限 720P），两条链路互不相干。
  assert.equal('resolution' in (withModel ?? {}), false, '旧键名不得再产出')
})

test('chip 读数：时长三态随动（15s / 45s / 不锁定）、画幅·分辨率合并读数', () => {
  const base = defaultLobbySpec('auto')
  assert.deepEqual(durationChipOf(base), { kind: 'text', text: '15s' })
  assert.deepEqual(durationChipOf({ duration: '', durationCustom: '' }),
    { kind: 'key', key: 'lobbyDurationChipUnlocked' })
  // 自定义态只写秒数、不写「自定义」前缀：长文案会把工具行 chip 挤到换行。
  assert.deepEqual(durationChipOf({ duration: 'custom', durationCustom: '45' }), { kind: 'text', text: '45s' })
  assert.deepEqual(durationChipOf({ duration: 'custom', durationCustom: '300' }), { kind: 'text', text: '300s' })
  // 自定义未填秒数时只写「自定义」（不渲染 "自定义 NaNs" 这类残句）。
  assert.deepEqual(durationChipOf({ duration: 'custom', durationCustom: '' }),
    { kind: 'key', key: 'lobbyDurationChipCustom' })
  // 跟随默认与显式选过 → 读数统一为「画幅 · 档位」，不带「默认」前缀：
  // 前缀多两个中文字会把 chip 撑宽、连带工具行换行；i18n 下 Default 更宽。
  assert.equal(formatChipLabel({ aspect: '16:9', resolution: '736p' }), '16:9 · 720P')
  assert.equal(formatChipLabel({ aspect: '9:16', resolution: '2k' }), '9:16 · 1080P')
  assert.equal(formatChipLabel({ aspect: '16:9', resolution: '720p', resolutionDirty: true }), '16:9 · 720P')
})

test('执行模式口径：模式名/说明/脚注均走字典 key（展示真值在 studio.ui 字典）', () => {
  // 两项只写模式名（菜单行不带副标题，差异在脚注与 hover 气泡）。
  assert.deepEqual(LOBBY_MODE_COPY_KEYS.auto, {
    name: 'lobbyModeAutoName',
    reason: 'lobbyModeAutoReason',
    foot: 'lobbyModeAutoFoot',
  })
  assert.deepEqual(LOBBY_MODE_COPY_KEYS.confirm, {
    name: 'lobbyModeConfirmName',
    reason: 'lobbyModeConfirmReason',
    foot: 'lobbyModeConfirmFoot',
  })
})
