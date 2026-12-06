/**
 * CV-502 · H：路线修正只重问 `route` 字段。
 *
 * 真机第二张完整意图卡耗时 113s、信息增益为零 —— 路线改动不该让用户重新核对
 * duration / voice / audience 这些已经裁决过的字段。这里用 skill 文案闸把
 *「单字段卡 + 显式 route + 不重发原卡」钉死，行为侧见 spec-gate-route.test.mjs。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const refs = (name) => readFileSync(join(ROOT, 'skills', 'canvas-studio-creation', 'references', name), 'utf8')

test('H 路线修正只重问 route 字段，禁止 confirm 模式第二张完整卡', () => {
  const intentCardText = refs('intent-card.md')
  assert.match(intentCardText, /路线修正（CV-502 H）：只重问 `route` 字段/u)
  assert.match(intentCardText, /\{"key":"route","label":"产出路线"/u)
  assert.match(intentCardText, /只需确认路线改动/u)
  assert.match(intentCardText, /禁止把 `duration` \/ `voice` \/ `audience` \/ `aspect` 等原卡字段再发一遍/u)
  assert.match(intentCardText, /同时传显式 `route: "mixed"`/u)
  assert.match(intentCardText, /已写好的 HTML 镜 \/ manifest 不丢/u)
})

test('H 意图卡与工具拒收回执说同一件事：单字段 route 修正而非重发整张卡', () => {
  const hostTools = readFileSync(join(ROOT, 'src', 'host-tools.ts'), 'utf8')
  const boundary = readFileSync(join(ROOT, 'src', 'tool-error-boundary.ts'), 'utf8')
  assert.match(hostTools, /路线修正只重调本工具并提交\*\*一个\*\* key=route 的字段/u)
  assert.match(hostTools, /不要把原卡全字段再发一遍/u)
  assert.match(boundary, /只重调 `confirm_intent_card` 提交\*\*一个\*\* `route` 字段/u)
  assert.match(boundary, /不要重发整张意图卡/u)
})
