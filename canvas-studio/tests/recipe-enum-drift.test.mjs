/**
 * CV-496 · recipe enum 文档漂移闸（手册 §3.2-5，`card-*-drift` 同族先例）。
 *
 * ## 抓什么
 *
 * 配方 enum 落在 `src/remotion/recipes.ts` 的 `RECIPES` 注册表，但三份文档各写了一份
 * 手抄 enum —— CV-473 落 `product-promo-60s` 时漏改，三处全部停留在「三选一」旧口径
 * （真机会话据此绕开 promo 配方）。本闸把「文档 enum 必须覆盖注册表全集」钉成测试：
 * 以后往 `RECIPES` 加配方（含 §5.1 扩量批）不更新这三处就直接红。
 *
 * 覆盖面：
 * 1. `docs/canvas-studio-tools.md` —— scaffold_manifest 行的 recipe 枚举；
 * 2. `skills/code-driven-explainer/SKILL.md` —— 整片结构入口的配方清单；
 * 3. `skills/canvas-studio-creation/references/toolchain-assemble.md` —— 工具链表的 recipe 参数（P1-3 拆分后）；
 * 4. `src/param-guard.ts` —— `recipe` 豁免原因串里的枚举清单（登记面漂移同族）。
 *
 * 定向跑：node --test tests/recipe-enum-drift.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RECIPES } from '../lib/remotion/recipes.js'

const ids = Object.keys(RECIPES)

const DOC_SOURCES = [
  'docs/canvas-studio-tools.md',
  'skills/code-driven-explainer/SKILL.md',
  'skills/canvas-studio-creation/references/toolchain-assemble.md',
]

for (const doc of DOC_SOURCES) {
  test(`enum 漂移闸：${doc} 覆盖全部配方 id`, () => {
    const text = readFileSync(doc, 'utf8')
    for (const id of ids) {
      assert.ok(
        text.includes(id),
        `${doc} 缺配方 \`${id}\` —— RECIPES 注册表新增了配方但这份文档没跟着更新（修 enum 清单，别让模型拿旧口径绕开新配方）`,
      )
    }
  })
}

test('enum 漂移闸：param-guard 的 recipe 豁免原因串覆盖全部配方 id', () => {
  const text = readFileSync('src/param-guard.ts', 'utf8')
  for (const id of ids) {
    assert.ok(text.includes(id), `src/param-guard.ts 的 recipe 豁免原因缺 \`${id}\``)
  }
})
