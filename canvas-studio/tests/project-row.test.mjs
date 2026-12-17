/**
 * DD-08 / R3 侧栏项目卡守卫（relative-time / project-cover / project-row /
 * workflowStateStageLabel）。
 *
 * 这几条是**每次渲染都在跑**的派生逻辑，口径钉在纯函数上，不靠肉眼回归。
 * 每个用例对应一条真实会出错的边界：
 *
 * 1. **非法 / 未来时间戳** —— 显示「Invalid Date」或「-3 分钟前」比不显示更糟。
 *    老记录的 updatedAt 是可选字段（契约里必填，但 registry 里的历史文档未必）。
 * 2. **分档边界** —— 59s/60s、59min/60min、23h/24h、47h/48h、7d 各是一条真边界；
 *    少写一个 `<` 就得到「0 分钟前」或「24 小时前」这种读起来像 bug 的文案。
 * 3. **跨年** —— 去年 12 月的项目显示 `12/20` 会被误读成今年，必须带年份。
 * 4. **代理对** —— `charAt(0)` 会把 emoji 切出半个码点，渲染成豆腐块。
 * 5. **色档由 id 派生** —— 改名后封面不能换色（视觉记忆靠颜色），这是
 *    「按 id 不按名字」的唯一理由，必须被钉住。
 * 6. **档位数量三处同源** —— 纯函数的 COVER_TONES = brand.ts 的令牌数 =
 *    styles.ts 的类数。任一处单独加一档都会让末档项目静默无色块。
 * 7. **阶段词与六段轨道同源** —— 列表说「分镜」轨道就必须说「分镜」；
 *    且审阅态的地板就停在它所在那一段（待批准不是已完成，不许抢跑一格）。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { relativeTime } from '../lib/relative-time.js'
import { COVER_TONES, coverInitial, coverTone, coverToneClass } from '../lib/project-cover.js'
import { planSummaryOf, projectRowMeta } from '../lib/project-row.js'
import {
  workflowStateStageLabel,
  WORKFLOW_STAGE_LABELS,
} from '../lib/workflow-stage.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** 固定的「现在」，所有断言都相对它 —— 绝不取 Date.now()（跨整点会让断言抖动）。 */
const NOW = new Date('2026-09-14T10:00:00')

/** NOW 之前 ms 毫秒的 ISO 串（用绝对时刻回推，绕开本地时区对日期段的干扰）。 */
const ago = (ms) => new Date(NOW.getTime() - ms).toISOString()

const readSrc = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** 最小可用项目记录（只填被测字段，其余走契约的必填项）。 */
function project(extra = {}) {
  return {
    id: 'p-1',
    name: '测试项目',
    createdAt: ago(DAY),
    updatedAt: ago(DAY),
    dir: '/tmp/p-1',
    ...extra,
  }
}

/* ---------------- relative-time ---------------- */

test('relativeTime：非法与缺失时间戳返回 null，不吐 Invalid Date', () => {
  assert.equal(relativeTime('not-a-date', NOW), null)
  assert.equal(relativeTime('', NOW), null)
  assert.equal(Date.parse('not-a-date'), Number.NaN, '前提：这个词确实解析不了')
})

test('relativeTime：未来时间戳按「刚刚」处理，不出现负数', () => {
  assert.equal(relativeTime(new Date(NOW.getTime() + 5 * MINUTE).toISOString(), NOW), '刚刚')
  assert.equal(relativeTime(new Date(NOW.getTime() + 30 * DAY).toISOString(), NOW), '刚刚')
})

test('relativeTime：分档边界（59s/60s · 59min/60min · 23h/24h · 47h/48h）', () => {
  assert.equal(relativeTime(ago(0), NOW), '刚刚')
  assert.equal(relativeTime(ago(59_000), NOW), '刚刚')
  assert.equal(relativeTime(ago(MINUTE), NOW), '1 分钟前')
  assert.equal(relativeTime(ago(59 * MINUTE), NOW), '59 分钟前')
  assert.equal(relativeTime(ago(HOUR), NOW), '1 小时前')
  assert.equal(relativeTime(ago(23 * HOUR), NOW), '23 小时前')
  assert.equal(relativeTime(ago(24 * HOUR), NOW), '昨天')
  assert.equal(relativeTime(ago(47 * HOUR), NOW), '昨天')
  assert.equal(relativeTime(ago(48 * HOUR), NOW), '2 天前')
  assert.equal(relativeTime(ago(6 * DAY), NOW), '6 天前')
})

test('relativeTime：满 7 天开始走日期，同自然年省年份、跨年带年份', () => {
  assert.equal(relativeTime(ago(7 * DAY), NOW), '09/07')
  // 跨年：去年 12 月20 日距今 16 天，必须带年份，否则会被读成今年
  const jan = new Date('2026-01-05T10:00:00')
  const then = new Date(jan.getTime() - 16 * DAY).toISOString()
  assert.equal(relativeTime(then, jan), '2025/12/20')
})

/* ---------------- project-cover ---------------- */

test('coverInitial：空/纯空白名字给 ?，不返回空串', () => {
  assert.equal(coverInitial(''), '?')
  assert.equal(coverInitial('   '), '?')
})

test('coverInitial：按码点切首字（代理对不被切半）', () => {
  assert.equal(coverInitial('🎬测试'), '🎬')
  assert.equal(coverInitial('赛博朋克 30s'), '赛')
  assert.equal(coverInitial('  cyberpunk'), 'C')
  assert.equal(Array.from('🎬测试').length, 3, '前提：emoji 是 1 个码点 2 个 UTF-16 单元')
  assert.equal('🎬测试'.charAt(0), '\uD83C', '前提：charAt 会切出半个码点（所以要按码点切）')
})

test('coverTone：档位稳定、落在 1..COVER_TONES、且真的用到全部档位', () => {
  assert.equal(coverTone('p-1'), coverTone('p-1'), '同一 id 两次调用必须同档')
  const seq = []
  for (let i = 0; i < 300; i += 1) seq.push(coverTone(`p-${i}`))
  for (const tone of seq) {
    assert.ok(Number.isInteger(tone) && tone >= 1 && tone <= COVER_TONES, `档位越界：${tone}`)
  }
  // 300 个顺序 id 实测覆盖 1..6 —— 散列退化（例如拿负数取模）会让档位塌缩
  assert.equal(new Set(seq).size, COVER_TONES, `顺序 id 只覆盖了 ${new Set(seq).size} 档`)
  // Host 铸的是 UUID，同样必须覆盖满
  const uuids = []
  for (let i = 0; i < 200; i += 1) uuids.push(coverTone(`3f2a1b4c-0000-4000-8000-${String(i).padStart(12, '0')}`))
  assert.equal(new Set(uuids).size, COVER_TONES, `UUID 只覆盖了 ${new Set(uuids).size} 档`)
})

test('coverTone：色档由 id 派生而不是名字 —— 改名不换色', () => {
  const a = project({ id: 'same-id', name: '旧名字' })
  const b = project({ id: 'same-id', name: '完全不同的新名字' })
  assert.equal(coverTone(a.id), coverTone(b.id))
  assert.equal(coverToneClass(a.id), coverToneClass(b.id))
  assert.equal(coverToneClass('p-1'), `csCoverTone${coverTone('p-1')}`)
})

test('档位数量三处同源：COVER_TONES = brand.ts 令牌数 = styles.ts 类数', () => {
  const brand = readSrc('../src/brand.ts')
  const styles = readSrc('../src/client/styles.ts')
  const tokens = new Set([...brand.matchAll(/--cs-cover-(\d+)/g)].map((m) => Number(m[1])))
  const classes = new Set([...styles.matchAll(/\.csCoverTone(\d+)/g)].map((m) => Number(m[1])))
  assert.equal(tokens.size, COVER_TONES, `brand.ts 定义了 ${tokens.size} 档，纯函数有 ${COVER_TONES} 档`)
  assert.equal(classes.size, COVER_TONES, `styles.ts 定义了 ${classes.size} 档，纯函数有 ${COVER_TONES} 档`)
  for (let i = 1; i <= COVER_TONES; i += 1) {
    assert.ok(tokens.has(i), `brand.ts 缺第 ${i} 档色，末档项目会渲染成无色块`)
    assert.ok(classes.has(i), `styles.ts 缺第 ${i} 档类`)
  }
})

/* ---------------- workflowStateStageLabel ---------------- */

test('workflowStateStageLabel：用六段轨道的同一张词表，不另开第二份文案', () => {
  for (const state of ['storyboarding', 'keyframe_review', 'executing']) {
    assert.ok(WORKFLOW_STAGE_LABELS.includes(workflowStateStageLabel(state)), `${state} 的标签不在词表内`)
  }
  assert.equal(workflowStateStageLabel(undefined), '剧本', '缺 workflow 字段（老记录）退回第一段')
})

test('workflowStateStageLabel：待批准站在自己那一段，不抢跑一格', () => {
  // 审阅态 = 站在被审那一段；误读成「已进下一段」会让轨道凭空前进
  assert.equal(workflowStateStageLabel('keyframe_review'), '关键帧')
  // executing 是「在拍」，不是「拍完了」—— 成片段需要产物证据，侧栏拿不到就别说
  assert.equal(workflowStateStageLabel('executing'), '镜头')
})

/* ---------------- project-row ---------------- */

test('projectRowMeta：三段各自来自已有字段，零契约改动', () => {
  const meta = projectRowMeta(project({
    updatedAt: ago(3 * HOUR),
    workflow: { mode: 'confirm', state: 'keyframe_review' },
    plan: { aspectRatio: '16:9', targetDuration: 30 },
  }), NOW)
  assert.deepEqual(meta, {
    stage: '关键帧',
    stageKey: 'stageKeyframe',
    plan: '16:9 · 30s',
    planModel: [
      { kind: 'literal', text: '16:9' },
      { kind: 'literal', text: '30s' },
    ],
    time: '3 小时前',
    timeModel: { kind: 'key', key: 'relativeHoursAgo', count: 3 },
  })
})

test('projectRowMeta：未锁规格时 plan 为 null（而不是空串），时间戳坏掉时为 null', () => {
  assert.equal(projectRowMeta(project({ plan: undefined }), NOW).plan, null)
  assert.equal(projectRowMeta(project({ plan: {} }), NOW).plan, null, '空 plan 对象不许拼出空串')
  assert.equal(projectRowMeta(project({ plan: { aspectRatio: '9:16' } }), NOW).plan, '9:16', '只有画幅时不带悬空分隔符')
  assert.equal(projectRowMeta(project({ plan: { targetDuration: 60 } }), NOW).plan, '60s', '只有时长时不带悬空分隔符')
  assert.equal(projectRowMeta(project({ updatedAt: 'bad' }), NOW).time, null)
  assert.equal(projectRowMeta(project({ workflow: undefined }), NOW).stage, '剧本')
  assert.equal(projectRowMeta(project({ workflow: undefined }), NOW).stageKey, 'stageScript')
})

test('projectRowMeta：读的是 updatedAt（最后修改），且「打开项目」不再顶它（CV-264③）', () => {
  const meta = projectRowMeta(project({ createdAt: ago(10 * DAY), updatedAt: ago(HOUR) }), NOW)
  assert.equal(meta.time, '1 小时前', '行内时间与列表的「最后修改」序同口径')
})

/* ---------------- planSummaryOf（DD-09 / d 抽出） ---------------- */

test('planSummaryOf：规格摘要只有一份实现，左栏副行与输入区读数条共用', () => {
  assert.equal(planSummaryOf({ aspectRatio: '16:9', targetDuration: 75 }), '16:9 · 75s')
  assert.equal(planSummaryOf({ aspectRatio: '9:16' }), '9:16', '只有画幅时不带悬空分隔符')
  assert.equal(planSummaryOf({ targetDuration: 60 }), '60s', '只有时长时不带悬空分隔符')
  assert.equal(planSummaryOf(undefined), null, '老记录无 plan 字段 → 未锁定')
  assert.equal(planSummaryOf({}), null, '空对象不许拼出空串')
  // 委派关系必须真实成立：抽出来却还各留一份实现，等于白抽（CV-160 的教训）。
  const plan = { aspectRatio: '16:9', targetDuration: 30 }
  assert.equal(projectRowMeta(project({ plan }), NOW).plan, planSummaryOf(plan))
  // P5 收尾：视频清晰度走结构化读数，组件可按当前语言渲染「视频 / Video」前缀。
  const withVideo = { aspectRatio: '16:9', videoResolution: '1080p' }
  assert.deepEqual(projectRowMeta(project({ plan: withVideo }), NOW).planModel, [
    { kind: 'literal', text: '16:9' },
    { kind: 'videoResolution', label: '1080P' },
  ])
  assert.equal(planSummaryOf(withVideo), '16:9 · 视频 1080P', '中文真值保持给既有纯函数测试')
})

test('planSummaryOf：时长非法时不进摘要（`0s` / `NaNs` 长得像真值，比缺一段更糟）', () => {
  // 判据与 suggestShotCount 同一套（见 src/project-row.ts 的模块注释）：两处由同一
  // 份数据派生，一处出现 `0s`、另一处不给建议镜头数就是自相矛盾。
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(planSummaryOf({ aspectRatio: '16:9', targetDuration: bad }), '16:9', `时长 ${bad} 不应进摘要`)
  }
})

/* ---------------- ProjectRowMenu（DD-08 / R2 接线守卫） ---------------- */

test('ProjectRowMenu：必须 portal 到 document.body（fixed 浮层不许困在左栏子树里）', () => {
  // 2026-10-11 真机实测：行菜单超出左栏的部分被中栏故事板盖住 —— position:fixed
  // 逃得出行内 overflow 裁剪，逃不出「祖先建立层叠上下文/包含块」的子树（宿主壳层
  // 一旦给左栏链路加 transform/contain/will-change，fixed 的包含块就变成那个祖先）。
  // 浮层标准解 = portal 到 body，在根层叠上下文参与排序。判定对了但没接 = 等于没做。
  const source = readFileSync(new URL('../src/client/ProjectRowMenu.tsx', import.meta.url), 'utf8')
  assert.match(source, /import \{ createPortal \} from 'react-dom'/,
    '必须从 react-dom 引入 createPortal')
  assert.match(source, /return createPortal\(/,
    '菜单根节点必须经 createPortal 渲染')
  const portalAt = source.indexOf('return createPortal(')
  assert.ok(
    source.slice(portalAt).includes('document.body'),
    'portal 目标必须是 document.body（挂回插件子树等于没修）')
  // 关闭监听仍按 CV-167 结论挂 window pointerdown（portal 不改变该语义）。
  assert.match(source, /window\.addEventListener\('pointerdown', onPointerDown\)/,
    '外点关闭必须挂 window pointerdown（CV-167：mousedown 会被画布 preventDefault 吞掉）')
  // 样式侧保持 fixed + 浮层档 z-index：portal 后在根层叠上下文参与排序。
  const styles = readFileSync(new URL('../src/client/styles.ts', import.meta.url), 'utf8')
  const menuAt = styles.indexOf('.csContextMenu {')
  const menuBody = styles.slice(menuAt, menuAt + 700)
  assert.match(menuBody, /position: fixed/, '.csContextMenu 必须保持 fixed（视口坐标定位依赖它）')
  assert.match(menuBody, /z-index: 50/, '.csContextMenu 必须保持浮层档 z-index（低于模态 60/70/90）')
})
