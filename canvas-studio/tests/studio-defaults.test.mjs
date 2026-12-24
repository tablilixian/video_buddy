/**
 * 制作默认规格取值表（studio-defaults.ts）判定表 + 接线守卫。
 *
 * 2026-12-22：执行模式（auto / confirm）已移除。本模块现在只剩：
 *  - 缺省规格三层优先级表（项目预置 > 设置页 > 兜底，脏值不传播）；
 *  - 规格文案（带来源标记，保证优先级表真的送达模型）；
 *  - 推荐项挑选（`recommendedOptionOf`，超时兜底与意图卡共用）；
 *  - 旧会话回放的只读兼容常量（`AUTO_ANSWER_MARKER` / `AUTO_ANSWER_OPTION_PATTERN`）。
 *
 * 自动应答（`autoAnswerFor` / `autoIntentCardAnswerFor`）已随模式一起删除；
 * 本文件守两件事：
 *
 * 1. **优先级表逐格**（纯函数）；
 * 2. **删除不回流 + 接线真的在**（`host-tools.ts` 不再按模式自动应答；
 *    规格仍同时喂项目预置与设置页）。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  FALLBACK_ASPECT_RATIO,
  FALLBACK_RESOLUTION,
  FALLBACK_VIDEO_RESOLUTION,
  FALLBACK_TARGET_DURATION,
  AUTO_ANSWER_MARKER,
  AUTO_ANSWER_OPTION_PATTERN,
  describeStudioDefaults,
  recommendedOptionOf,
  resolveStudioDefaults,
} from '../lib/studio-defaults.js'
import { MAX_TARGET_DURATION } from '../lib/contracts/project.js'

/** 只剥块注释与整行注释（与 approval-gate.test 同一理由：叮嘱会长在注释里）。 */
function readSource(rel) {
  return readFileSync(new URL(rel, import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

// ── 一、优先级表 ────────────────────────────────────────────────────────────

test('优先级：项目预置 > 设置页 > 兜底（逐项独立生效）', () => {
  const defaults = resolveStudioDefaults({
    plan: { aspectRatio: '9:16', targetDuration: 60 },
    settings: { defaultAspectRatio: '1:1', defaultVideoResolution: '1080p' },
  })
  // 画幅：预置压过设置页
  assert.equal(defaults.aspectRatio, '9:16')
  assert.equal(defaults.aspectRatioSource, 'plan')
  // 时长：只有预置与兜底两层
  assert.equal(defaults.targetDuration, 60)
  assert.equal(defaults.targetDurationSource, 'plan')
  // 分辨率 CV-190a 起拆双轨：视频走设置页；图片未设置 → 兜底 —— 两字段逐项独立，
  // plan 里没有分辨率字段（不是「预置压过一切」的粗暴版）
  assert.equal(defaults.videoResolution, '1080p')
  assert.equal(defaults.videoResolutionSource, 'settings')
  assert.equal(defaults.imageResolution, FALLBACK_RESOLUTION)
  assert.equal(defaults.imageResolutionSource, 'fallback')
  // 60s ÷ 10s/镜 = 6 镜
  assert.equal(defaults.shotCount, 6)
})

test('设置页存的是历史键（2k / 736p）→ 读出来必须是规范键（老配置不失效）', () => {
  // 用户在旧版本选过的值原样躺在设置 JSON 里；读路径不归一的话，这会直接落到兜底，
  // 用户「设置过 1080P」被静默降级 —— 而且改设置页也看不出为什么。
  const defaults = resolveStudioDefaults({ settings: { defaultVideoResolution: '2k', defaultImageResolution: '736p' } })
  assert.equal(defaults.videoResolution, '1080p')
  assert.equal(defaults.videoResolutionSource, 'settings')
  assert.equal(defaults.imageResolution, '720p')
  assert.equal(defaults.imageResolutionSource, 'settings')
})

test('项目没预置画幅时落到设置页（两层能各自生效，不是全有或全无）', () => {
  const defaults = resolveStudioDefaults({
    plan: { targetDuration: 15 },
    settings: { defaultAspectRatio: '9:16' },
  })
  assert.equal(defaults.aspectRatio, '9:16')
  assert.equal(defaults.aspectRatioSource, 'settings')
  assert.equal(defaults.targetDuration, 15)
  assert.equal(defaults.targetDurationSource, 'plan')
})

test('什么都不知道时用兜底常量（16:9 / 30s / 图片 720p / 视频 1080p，导出常量即真值）', () => {
  const defaults = resolveStudioDefaults()
  assert.equal(defaults.aspectRatio, FALLBACK_ASPECT_RATIO)
  assert.equal(defaults.targetDuration, FALLBACK_TARGET_DURATION)
  assert.equal(defaults.imageResolution, FALLBACK_RESOLUTION)
  assert.equal(defaults.videoResolution, FALLBACK_VIDEO_RESOLUTION)
  assert.equal(defaults.aspectRatioSource, 'fallback')
  assert.equal(defaults.targetDurationSource, 'fallback')
  assert.equal(defaults.imageResolutionSource, 'fallback')
  assert.equal(defaults.videoResolutionSource, 'fallback')
  assert.equal(defaults.shotCount, 3, '30s ÷ 10s/镜 = 3 镜')
})

test('脏值不传播：非法画幅 / 非法时长 / 非法档位一律回落，不写进规格', () => {
  const defaults = resolveStudioDefaults({
    plan: { aspectRatio: '4:3', targetDuration: -5 },
    // '4k' / '1080P'（大写）：表外值，一律不算「指定过」。
    settings: { defaultAspectRatio: 'junk', defaultVideoResolution: '4k', defaultImageResolution: '1080P' },
  })
  assert.equal(defaults.aspectRatio, FALLBACK_ASPECT_RATIO, '4:3 不是合法画幅（enum 只有三档）')
  assert.equal(defaults.targetDuration, FALLBACK_TARGET_DURATION, '负数时长必须丢弃')
  assert.equal(defaults.videoResolution, FALLBACK_VIDEO_RESOLUTION, '4k 是表外档位，不许复活')
  assert.equal(defaults.imageResolution, FALLBACK_RESOLUTION, '脏档位不得串到图片侧')
  assert.equal(defaults.aspectRatioSource, 'fallback')
  assert.equal(defaults.targetDurationSource, 'fallback')
  assert.equal(defaults.imageResolutionSource, 'fallback')
  assert.equal(defaults.videoResolutionSource, 'fallback')
})

test('历史脏时长按上限夹取，不因脏输入撑爆分镜预算', () => {
  const defaults = resolveStudioDefaults({ plan: { targetDuration: 9999 } })
  assert.equal(defaults.targetDuration, MAX_TARGET_DURATION)
})

// ── 二、判定与文案 ──────────────────────────────────────────────────────────

test('规格文案必须带来源标记 —— 优先级表要真的送达模型，不能只是内部约定', () => {
  const text = describeStudioDefaults(resolveStudioDefaults({
    plan: { aspectRatio: '9:16' },
    settings: { defaultVideoResolution: '1080p' },
  }))
  assert.match(text, /画幅 9:16（项目预置）/u)
  assert.match(text, /目标时长 30s（兜底）/u)
  assert.match(text, /建议 3 镜/u)
  // CV-190a 起分辨率拆双轨，两段各自的来源标记都要在
  assert.match(text, /视频分辨率 1080p（设置页）/u)
  assert.match(text, /图片分辨率 720p（兜底）/u)
})

test('推荐项挑选：带「推荐」的优先，否则首项（超时兜底与意图卡共用这一份）', () => {
  assert.equal(recommendedOptionOf(['15s', '30s（推荐）']), '30s（推荐）')
  assert.equal(recommendedOptionOf(['15s', '30s']), '15s')
  assert.equal(recommendedOptionOf([]), undefined)
})

test('旧会话回放兼容常量保留：只读识别历史自动应答，不再生成新前缀', async () => {
  const mod = await import('../lib/studio-defaults.js')
  assert.equal(typeof mod.AUTO_ANSWER_MARKER, 'string')
  assert.equal(AUTO_ANSWER_MARKER, '（放手跑模式）')
  assert.match('已直接按默认值取「30s（推荐）」', AUTO_ANSWER_OPTION_PATTERN)
  assert.equal(mod.autoAnswerFor, undefined, '自动应答生成函数已删除，不得回流')
  assert.equal(mod.autoIntentCardAnswerFor, undefined, '意图卡自动应答生成函数已删除，不得回流')
})

// ── 三、接线守卫（判定对了但没接 = 等于没做）─────────────────────────────────

test('ask_user_choice：不再按模式自动应答 —— 提问必须真实阻塞等用户', () => {
  const src = readSource('../src/host-tools.ts')
  assert.ok(!src.includes('autoAnswerFor'), 'host-tools 不得再引用 autoAnswerFor')
  assert.ok(!src.includes('autoIntentCardAnswerFor'), 'host-tools 不得再引用 autoIntentCardAnswerFor')
  assert.ok(!src.includes('workflow.mode'), 'host-tools 不得再读 workflow.mode')
})

test('ask_user_choice：不再把默认规格自动回给模型（自动应答整条路径已删除）', () => {
  const src = readSource('../src/host-tools.ts')
  assert.ok(!src.includes('resolveStudioDefaults'), 'host-tools 不得再走自动应答的规格兜底')
  assert.ok(!src.includes('锁定规格'), '自动应答文案不得残留')
})

test('模式链路已整体拆除：首页 / api / 路由 / registry 均不再传 mode', () => {
  const clientIndex = readSource('../src/client/index.ts')
  assert.ok(!clientIndex.includes('spec.mode'), 'lobby 拦截不得再读 spec.mode')
  assert.ok(!clientIndex.includes('setWorkflowMode'), 'client 不得再暴露 setWorkflowMode')
  const api = readSource('../src/client/api.ts')
  assert.ok(!/body\.mode\s*=/.test(api), 'api 不得再把 mode 放进请求体')
  const routes = readSource('../src/routes.ts')
  assert.ok(!routes.includes('normalizeWorkflowMode'), '路由不得再归一化 mode')
  assert.ok(!routes.includes('setMode'), '路由不得再保留 setMode 动作')
  const projects = readSource('../src/projects.ts')
  assert.ok(!projects.includes('defaultWorkflowMode'), 'registry 不得再持有默认执行模式')
})

test('设置页「默认执行模式」已随模式一起删除（文案与字段都不再出现）', () => {
  const src = readSource('../src/client/SettingsModal.tsx')
  assert.ok(!src.includes('workflowMode'), '设置页不得再渲染默认执行模式字段')
})
