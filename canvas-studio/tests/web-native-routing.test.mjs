/**
 * §2.4 渲染路线裁决：**唯一事实源** + 描述层插值 + 分册同口径（CV-500 真机回灌）。
 *
 * 2026-12-02 session-9003dd38（`帮我做一支约 60 秒的产品风格短片`）：60 次工具调用
 * **0 次** `web_*` —— 判据三份散文副本互相打架（`clarification.md` #6 把代码动效整包
 * 判给模板档且在最上游执行；`intent-card.md` 裁决行与工具描述写相反），而旧版本的
 * 本测试只断言「描述里有『不要两条路线混拼』这行字」，等于把 bug 钉成了判据。
 *
 * 现在的断言方式：
 * - **行为**：`routeOfFeatures()` 对各类画面特征的判定（含验收话术的三镜回归）；
 * - **接线**：工具描述必须插值 `WEB_ROUTE_SUMMARY`（≥2 处），不是各写一份散文；
 * - **同口径**：`intent-card.md` 裁决表逐行与代码表对账，改一边就红。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const { defineWebNativeTools } = await import(resolve(HERE, '../lib/host-tools-web-native.js'))
const {
  MIX_RULE,
  SHOT_ROUTE_RULES,
  WEB_ROUTE_SUMMARY,
  routeOfFeatures,
} = await import(resolve(HERE, '../lib/web-native/routing.js'))

const SKILL_DIR = resolve(HERE, '../skills/canvas-studio-creation/references')

/** 只取定义不需要真 registry（工厂在定义期不解引用 deps）。 */
function tools() {
  const stub = {
    registry: {
      projectDir: () => '/tmp/p1',
      readCanvas: async () => ({ version: 4, nodes: [] }),
    },
    resolveProjectId: async () => 'p1',
    port: 1234,
  }
  return defineWebNativeTools(stub)
}

test('四个 web_* 工具都在（命名空间与 Remotion 隔离）', () => {
  const names = tools().map((tool) => tool.name).sort()
  assert.deepEqual(names, ['web_preview_open', 'web_render_shot', 'web_render_timeline', 'web_write_shot_html'])
})

test('判据摘要由代码表生成，覆盖全部规则（改表即改文案）', () => {
  for (const rule of SHOT_ROUTE_RULES) {
    const hit = rule.signals.some((signal) => WEB_ROUTE_SUMMARY.includes(signal))
    assert.ok(hit, `摘要没覆盖规则 ${rule.id}（signals 一个都没出现）`)
  }
  assert.ok(WEB_ROUTE_SUMMARY.includes('web-native 路线逐镜 HTML'), '摘要必须标明 web-native 逐镜 HTML 路线')
  assert.ok(WEB_ROUTE_SUMMARY.includes('route: "mixed"'), '摘要必须说明混排需要意图卡切 mixed')
})

test('描述层插值同一份摘要（≥2 处），不再各写一份散文', () => {
  const sentinel = '【渲染路线 · web-native 路线逐镜 HTML】'
  const hits = tools().filter((tool) => String(tool.description).includes(sentinel)).length
  assert.ok(hits >= 2, `至少两个工具描述要插值 WEB_ROUTE_SUMMARY（当前 ${hits} 处）`)
})

test('混排是允许的：描述层不得残留「不要混拼」旧纪律', () => {
  assert.ok(MIX_RULE.includes('允许逐镜混排'), '混排纪律必须明确允许')
  for (const tool of tools()) {
    const d = String(tool.description)
    assert.ok(!d.includes('不要两条路线混拼'), `${tool.name} 仍禁止混排（§2.3 允许逐镜混排，禁止会让 T-36 无法验收）`)
    assert.ok(!/不要混拼/u.test(d), `${tool.name} 仍有「不要混拼」类禁令`)
  }
  assert.ok(!WEB_ROUTE_SUMMARY.includes('不要两条路线混拼'))
})

test('routeOfFeatures：视觉风格镜 → web-native，模板命中不改道', () => {
  assert.equal(routeOfFeatures(['渐变', '光效粒子', '大字标题']).route, 'web-native')
  assert.equal(routeOfFeatures(['复刻已有网页']).route, 'web-native')
  assert.equal(routeOfFeatures(['观感优先', '氛围感']).route, 'web-native')
  // 模板有 ✅ 也不能把视觉风格镜拽去旧路线
  assert.equal(routeOfFeatures(['渐变', '光效', '模板命中']).route, 'web-native')
})

test('B1（2026-12-24）：代码路线内部所有画面特征统一走 web-native（Remotion 已退出）', () => {
  assert.equal(routeOfFeatures(['数据图表', '数字必须精确']).route, 'web-native')
  assert.equal(routeOfFeatures(['流程讲解', '字幕可读']).route, 'web-native')
  assert.equal(routeOfFeatures(['转场编排', '多轨叠加']).route, 'web-native')
  assert.equal(routeOfFeatures(['模板', '配方', '卡']).route, 'web-native')
})

test('routeOfFeatures：多语言 / 多版本重出 → web-native（数据词不抢判）', () => {
  assert.equal(routeOfFeatures(['一镜多语言', '多数据版本反复重出']).route, 'web-native')
})

test('B1：代码路线内三镜全部 web-native；混排改为整片 route=mixed（不再逐镜判 Remotion）', () => {
  const shots = [
    ['渐变背景', '光效粒子', '大字标题动画', '观感优先'],
    ['渐变背景', '光效粒子', '氛围感'],
    ['数据图表', '用户数', '留存率', '转化率', '数字必须精确'],
  ]
  const routes = shots.map((features) => routeOfFeatures(features).route)
  assert.deepEqual(routes, ['web-native', 'web-native', 'web-native'])
  assert.equal(new Set(routes).size, 1)
})

test('分册同口径：intent-card 裁决表逐行与代码表一致', () => {
  const doc = readFileSync(resolve(SKILL_DIR, 'intent-card.md'), 'utf8')
  const start = doc.indexOf('裁决行（HTML 原生渲染路线')
  const end = doc.indexOf('混排纪律', start)
  assert.ok(start >= 0 && end > start, 'intent-card.md 必须保留裁决行与混排纪律两段')
  const rows = doc.slice(start, end).split('\n').filter((line) => line.startsWith('| ') && !line.startsWith('|---'))
  // 去掉表头行
  const body = rows.filter((line) => !line.includes('画面特征（命中即走该路线）'))
  assert.ok(body.length >= 4, `裁决表行数异常（${body.length}）`)
  let checked = 0
  for (const row of body) {
    const cells = row.split('|').map((cell) => cell.trim())
    const feature = cells[1] ?? ''
    const routeCell = cells[2] ?? ''
    const docRoute = routeCell.includes('web-native') ? 'web-native' : routeCell.includes('Remotion') ? 'remotion' : undefined
    assert.ok(docRoute !== undefined, `行没写路线：${feature}`)
    const codeRoute = routeOfFeatures([feature]).route
    assert.equal(codeRoute, docRoute, `分册与代码表不同口径：「${feature.slice(0, 24)}…」文档=${docRoute} 代码=${codeRoute}`)
    checked += 1
  }
  assert.ok(checked >= 4, '至少核对了 4 行')
})

test('入口分流 #6 不再把视觉风格镜整包判给模板档', () => {
  const doc = readFileSync(resolve(SKILL_DIR, 'clarification.md'), 'utf8')
  const start = doc.indexOf('6. **知识型图文短片')
  const end = doc.indexOf('**只在对话里说', start)
  assert.ok(start >= 0 && end > start, '入口分流 #6 必须存在')
  const entry = doc.slice(start, end)
  assert.ok(
    !entry.includes('无论描述得多「定制」'),
    '恢复旧口径会让「代码动效整包归模板档」复活：视觉风格镜必须先判 web-native',
  )
  assert.ok(entry.includes('视觉风格'), '入口分流必须覆盖视觉风格镜')
  assert.ok(entry.includes('web-native'), '入口分流必须点名 web-native 去处')
  assert.ok(entry.includes('web_write_shot_html'), '入口分流必须给出 web-native 工具链')
  assert.ok(!entry.includes('不要两条路线混拼'), '入口分流不得再禁止混排')
})
