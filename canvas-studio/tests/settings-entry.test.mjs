/**
 * 设置页护栏（2026-12-14 设置页重排 · 唯一入口）。
 *
 * 守的是**结构性不变量**，不是界面长相：
 * 1. **设置只有一个入口**：画布就是这个 app 的全部界面 ⇒ 左下角齿轮是唯一物理
 *    入口，用户面板里不许再出现主题切换组或「设置」行（同一项两处可改 ⇒ 用户
 *    改一处、另一处显示旧值，分不清哪个是准的）。
 * 2. **状态角标由元数据驱动**：界面里不许手写角标文案。上一版「最大并行生成数」
 *    标着「待接入 + 本项不会生效」，而它实际是已接入的 —— 手写的角标必然漂移。
 * 3. **能勾的必然真能执行**：没有消费方的字段不许再出现在界面上；但**字段不许删**
 *    （用户旧配置里已经写过这些值，删字段会让那份文档校验失败）。
 * 4. **出厂默认值单一来源**：schema 与客户端的「恢复默认」必须同源。
 *
 * 与 `ui-hardening.test.mjs` 同一套路：client 由 tsdown 打成 `lib/client.js`，
 * 内部模块没有可 import 的编译产物 ⇒ 这一层用源码结构断言。删掉任一实现点，
 * 或把某个字段重新塞回界面，本文件都应红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT = join(PKG_ROOT, 'src', 'client')
const SRC = join(PKG_ROOT, 'src')
const read = (rel) => readFileSync(join(CLIENT, rel), 'utf8')
const readSrc = (rel) => readFileSync(join(SRC, rel), 'utf8')

/** 去掉块注释与整行注释：文件头「为什么不再用」的说明不该被当成违规调用。 */
function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .split('\n')
    .map((line) => line.replace(/^\s*\/\/.*$/u, ''))
    .join('\n')
}

test('设置入口唯一：已登录态齿轮收进面板「设置」行，未登录态保留独立齿轮', () => {
  const userCard = stripComments(read('UserCard.tsx'))
  const modal = stripComments(read('SettingsModal.tsx'))
  const meta = stripComments(read('settings-field-meta.ts'))
  assert.doesNotMatch(userCard, /csUserThemeBtn/u, '旧主题三态类名不得复活')
  assert.match(userCard, /<SettingsGear/u, '未登录态仍需独立齿轮（没有面板可点）')
  assert.match(userCard, /csUserBarRow/u, '用户条本身仍要渲染')
  assert.match(userCard, /<GearGlyph \/>[\s\S]{0,120}t\('setNavTitle'\)/u, '面板内「设置」行必须接齿轮图标')
  assert.match(userCard, /t\('userAppearanceLabel'\)/u, '外观入口必须在用户面板里')
  assert.doesNotMatch(userCard, /user(Memory|Tutorial|Changelog|External)Label/u, '未接入项不得出现在面板里')
  assert.doesNotMatch(meta, /\{ id: 'look'/u, '设置页不得重新挂回外观页签')
  assert.doesNotMatch(modal, /activeTab === 'look'/u, '设置弹窗不得重挂外观分区')
})

test('状态角标由字段元数据驱动，界面里不手写角标文案', () => {
  const modal = stripComments(read('SettingsModal.tsx'))
  const meta = stripComments(read('settings-field-meta.ts'))
  assert.match(modal, /SETTINGS_FIELD_STATUS/u, '角标必须读元数据表')
  for (const label of ['生效', '条件生效', '当前用不上', '高级']) {
    assert.doesNotMatch(modal, new RegExp(`>${label}<`, 'u'), `界面里不该手写角标文案「${label}」`)
  }
  assert.match(meta, /type SettingsFieldStatus = 'live' \| 'cond' \| 'legacy' \| 'adv'/u)
  assert.match(meta, /SETTINGS_FIELD_STATUS: Readonly<Record<string, SettingsFieldStatus>>/u)
  for (const status of ['live', 'cond', 'legacy', 'adv']) {
    assert.match(meta, new RegExp(`: '${status}',`, 'u'), `状态表里应有 '${status}' 这一态`)
  }
})

test('最大并行生成数不再被写成「本项不会生效」（它实际是已接入的）', () => {
  const modal = stripComments(read('SettingsModal.tsx'))
  assert.doesNotMatch(modal, /本项不会生效/u)
  assert.match(modal, /maxParallel/u)
  assert.match(read('settings-field-meta.ts'), /maxParallel: 'live'/u)
})

test('没有消费方的字段从界面撤下，但字段仍留在 schema 里', () => {
  const modal = stripComments(read('SettingsModal.tsx'))
  const schema = stripComments(readSrc('host-config.ts'))
  for (const key of ['exportFormat', 'exportDir', 'videoQuality', 'autoSave', 'autoSaveInterval', 'hitlKeyframe', 'autoRetry']) {
    assert.doesNotMatch(modal, new RegExp(`scope\\.set\\('${key}'`, 'u'), `${key} 不该再出现在界面上`)
    assert.match(schema, new RegExp(`${key}:`, 'u'), `${key} 必须留在 schema（旧配置读得出来）`)
  }
  // 撤下的清单在界面上可查（高级与诊断 → 规划中的设置项）。
  assert.match(read('settings-field-meta.ts'), /SETTINGS_PLANNED_ITEMS/u)
  for (const key of ['exportFormat', 'exportDir', 'videoQuality', 'autoSave', 'autoSaveInterval', 'hitlKeyframe', 'autoRetry']) {
    assert.match(read('settings-field-meta.ts'), new RegExp(`key: '${key}'`, 'u'), `${key} 应出现在规划中清单里`)
  }
})

test('生效但没入口的字段已露出：业务面 / 登录配置可编辑，网关凭据可见状态', () => {
  const modal = stripComments(read('SettingsModal.tsx'))
  assert.match(modal, /scope\.set\('businessApiBase'/u)
  assert.match(modal, /scope\.set\('supabaseUrl'/u)
  assert.match(modal, /scope\.set\('supabasePublishableKey'/u)
  assert.match(modal, /GATEWAY_CREDENTIAL_REF/u)
})

test('出厂默认值单一来源：schema 与「恢复默认」都读 settings-shared', () => {
  const shared = stripComments(readSrc('settings-shared.ts'))
  const schema = stripComments(readSrc('host-config.ts'))
  const index = stripComments(readSrc('index.ts'))
  assert.match(schema, /from '\.\/settings-shared\.js'/u, 'schema 默认值必须引用共享常量')
  assert.match(schema, /maxVideoSeconds: z\.number\(\)\.step\(1\)\.min\(1\)\.max\(15\)\.default\(DEFAULT_MAX_VIDEO_SECONDS\)/u)
  assert.match(schema, /maxParallel: z\.number\(\)\.step\(1\)\.min\(1\)\.max\(8\)\.default\(DEFAULT_MAX_PARALLEL\)/u)
  assert.match(index, /maxParallel: DEFAULT_MAX_PARALLEL/u, 'Host 兜底层与 schema 同源')
  assert.doesNotMatch(index, /maxParallel: 2/u, '旧兜底值 2 已与 schema 不一致')
  assert.match(shared, /DEFAULT_MAX_PARALLEL = 1/u)
  // 客户端的「恢复默认」也读同一份常量。
  assert.match(stripComments(read('settings-field-meta.ts')), /from '\.\.\/settings-shared\.js'/u)
})

test('唯一 LLM：设置页不提供「模型与 AI」页签，用户无处改写模型路由', () => {
  const meta = stripComments(read('settings-field-meta.ts'))
  const modal = stripComments(read('SettingsModal.tsx'))
  // SettingsTab 联合类型与页签表都不再有 'model'。
  assert.doesNotMatch(meta, /type SettingsTab = [^;]*'model'/u, 'SettingsTab 不得重新引入 model 页签')
  assert.doesNotMatch(meta, /\{ id: 'model'/u, 'SETTINGS_TABS 不得重新挂回 model 页签')
  assert.doesNotMatch(meta, /\bmodel: \['defaultModel'\]/u, '页签字段表不得重新挂回 model')
  // 渲染层不得有 model 分支或 ModelSettingsPanel 消费。
  assert.doesNotMatch(modal, /activeTab === 'model'/u, '设置弹窗不得再渲染模型页签')
  assert.doesNotMatch(modal, /<ModelSettingsPanel/u, '设置弹窗不得再挂载 provider 编辑面板')
})

test('深链定位：错误卡「去设置」带错误码跳进同一个设置面', () => {
  const focus = stripComments(read('settings-focus.ts'))
  assert.match(focus, /CS-PROV-001/u)
  assert.match(focus, /tab: 'conn'/u)
  assert.match(focus, /fieldId: 'falApiKey'/u)
  assert.match(stripComments(read('ProjectList.tsx')), /onOpenSettings\(code\?: string\)/u)
  assert.match(stripComments(read('SettingsModal.tsx')), /focus\?: SettingsFocus/u)
  assert.match(stripComments(read('StudioFrame.tsx')), /settingsFocusForCode/u)
})
