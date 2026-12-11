/**
 * 积分流水视图派生单测（`src/ledger-view.ts`，2026-12-11 账务页复刻交互稿）。
 *
 * 覆盖的是**账本可解释性**，不是渲染：
 *   - 未知条目类型仍出现在「全部」（多一个类型 = 多一行，不是凭空消失）；
 *   - 计数只对已加载条目成立（分页没拉完时不能把它们说成全量）；
 *   - 按天分组保持服务端顺序，跨年补年份，解析失败归「未知时间」。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LEDGER_FILTERS,
  filterLedgerEntries,
  groupLedgerByDay,
  ledgerCounts,
} from '../lib/ledger-view.js'

/** 本地时间构造（避免测试机时区把「今天」算到前一天）。 */
function localIso(year, month, day, hour = 10, minute = 0) {
  return new Date(year, month - 1, day, hour, minute).toISOString()
}

function entry(id, entryType, createdAt) {
  return {
    id,
    entry_type: entryType,
    amount: 0,
    lot_id: 'lot_1',
    lot_balance_after: 0,
    created_at: createdAt,
  }
}

const entries = [
  entry(1, 'commit', localIso(2026, 12, 11, 10, 5)),
  entry(2, 'grant', localIso(2026, 12, 11, 9, 0)),
  entry(3, 'hold', localIso(2026, 12, 10, 21, 0)),
  entry(4, 'release', localIso(2026, 12, 10, 20, 0)),
  entry(5, 'refund', localIso(2026, 12, 9, 8, 0)),
]

test('筛选：四个页签的归属，未知类型只出现在「全部」', () => {
  assert.deepEqual(LEDGER_FILTERS, ['all', 'spend', 'topup', 'freeze'])
  assert.deepEqual(filterLedgerEntries(entries, 'all').map((item) => item.id), [1, 2, 3, 4, 5])
  assert.deepEqual(filterLedgerEntries(entries, 'spend').map((item) => item.id), [1])
  assert.deepEqual(filterLedgerEntries(entries, 'topup').map((item) => item.id), [2])
  assert.deepEqual(filterLedgerEntries(entries, 'freeze').map((item) => item.id), [3, 4], '冻结与退回同属一格')
  assert.ok(
    !filterLedgerEntries(entries, 'spend').some((item) => item.entry_type === 'refund'),
    '未知类型不落进任何具体页签',
  )
})

test('筛选：返回新数组，不改动调用方（页面把它当只读源）', () => {
  const source = entries.slice()
  const filtered = filterLedgerEntries(source, 'all')
  filtered.pop()
  assert.equal(source.length, 5, 'all 分支必须复制，不能把源数组交出去')
})

test('计数：只统计已加载条目，未知类型计入总数不进分桶', () => {
  assert.deepEqual(ledgerCounts(entries), { all: 5, spend: 1, topup: 1, freeze: 2 })
  assert.deepEqual(ledgerCounts([]), { all: 0, spend: 0, topup: 0, freeze: 0 })
})

test('分组：按本地日期归堆并保持服务端顺序', () => {
  const today = new Date(2026, 11, 11, 18, 0)
  const groups = groupLedgerByDay(entries, today)
  assert.deepEqual(groups.map((group) => group.key), ['2026-12-11', '2026-12-10', '2026-12-09'])
  assert.deepEqual(groups.map((group) => group.entries.length), [2, 2, 1])
  assert.deepEqual(groups[0].entries.map((item) => item.id), [1, 2], '组内顺序 = 输入顺序')
})

test('分组：今天 / 昨天 / 跨年带年份', () => {
  const today = new Date(2026, 11, 11, 18, 0)
  const groups = groupLedgerByDay(entries, today)
  assert.equal(groups[0].label, '今天 · 12月11日')
  assert.equal(groups[1].label, '昨天 · 12月10日')
  const lastYear = groupLedgerByDay([entry(9, 'grant', localIso(2025, 3, 4, 12, 0))], today)
  assert.equal(lastYear[0].label, '2025年3月4日')
})

test('分组：时间解析失败归「未知时间」而不是丢掉', () => {
  const broken = [entry(1, 'grant', '不是时间'), entry(2, 'commit', '2026-12-11T02:00:00.000Z')]
  const groups = groupLedgerByDay(broken, new Date(2026, 11, 11, 12, 0))
  assert.equal(groups.length, 2)
  const unknown = groups.find((group) => group.key === 'unknown')
  assert.ok(unknown !== undefined, '坏时间要有自己的分组')
  assert.equal(unknown.label, '未知时间')
  assert.deepEqual(unknown.entries.map((item) => item.id), [1])
})
