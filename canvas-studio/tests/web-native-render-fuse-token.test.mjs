/**
 * W3 强化 P1-1 / P1-2：
 * 1. F3 同目标熔断按「目标 + 镜页内容摘要」计次 —— 改稿后重新计次，同内容照旧熔断；
 * 2. `computeShotContentDigest` 只算镜页源内容（不含渲染参数），读失败返回 null（fail open）；
 * 3. 渲染成功回执补「下次先看三帧再渲」一行；§7 Q2 与 §7.7 的 CV-507 口径统一。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  judgeStageBudget, markStoryboardDelivered, recordToolOutcome, resetStageBudgetForTests,
} from '../lib/stage-budget.js'
import { STAGE_BUDGET_POLICY } from '../lib/stage-budget-policy.js'
import { computeShotContentDigest, computeRenderFingerprint } from '../lib/web-native/source-fingerprint.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = dirname(HERE)
const KEY = 's-content-token'
const FUSE = STAGE_BUDGET_POLICY.fuse
const base = (over = {}) => ({ creationSession: true, sessionKey: KEY, now: 1_000_000, ...over })

function enterPhase2() {
  resetStageBudgetForTests()
  judgeStageBudget('confirm_intent_card', {}, base())
  judgeStageBudget('write_storyboard', {}, base())
  markStoryboardDelivered(KEY)
}

const ARGS = { shotId: 'S1-Sh1', quality: 'high' }

test('F3 内容令牌：同内容达阈值后熔断；改稿（换令牌）重新计次；同内容仍按新令牌累计', () => {
  enterPhase2()
  const draftA = 'a'.repeat(16)
  const draftB = 'b'.repeat(16)
  for (let i = 0; i < FUSE.sameTargetSuccesses; i += 1) {
    const verdict = judgeStageBudget('web_render_shot', ARGS, base({ targetToken: draftA }))
    assert.equal(verdict.block, false, `第 ${i + 1} 次同内容渲染应放行`)
    recordToolOutcome('web_render_shot', ARGS, true, KEY)
  }
  const blocked = judgeStageBudget('web_render_shot', ARGS, base({ targetToken: draftA }))
  assert.equal(blocked.block, true, '同一内容（同一令牌）达阈值后必须熔断')
  assert.match(blocked.reason, /同目标重复生成/u)
  assert.match(blocked.reason, /web_render_shot/u)
  assert.match(blocked.reason, /改稿重渲不会被这条拦/u, '熔断回执要说明改稿会重新计次')
  assert.doesNotMatch(blocked.reason, /\|c:/u, '回执里不暴露内部令牌拼接')

  // 改稿（内容变了 ⇒ 新令牌）⇒ 新目标，计次从 0 起
  const afterEdit = judgeStageBudget('web_render_shot', ARGS, base({ targetToken: draftB }))
  assert.equal(afterEdit.block, false, '改稿后按新内容重新计次，不得被旧内容的熔断拦住')
  recordToolOutcome('web_render_shot', ARGS, true, KEY)
  // 新令牌累计到阈值后照旧熔断（同内容反复渲仍被拦）
  for (let i = 1; i < FUSE.sameTargetSuccesses; i += 1) {
    assert.equal(judgeStageBudget('web_render_shot', ARGS, base({ targetToken: draftB })).block, false)
    recordToolOutcome('web_render_shot', ARGS, true, KEY)
  }
  assert.equal(judgeStageBudget('web_render_shot', ARGS, base({ targetToken: draftB })).block, true, '改稿后的同一内容重复渲仍要熔断')
  // 回到旧令牌：旧计数仍在（未因新令牌清零）
  assert.equal(judgeStageBudget('web_render_shot', ARGS, base({ targetToken: draftA })).block, true, '旧内容的计数不因改稿而清零')
})

test('F3 内容令牌：没有令牌时回落到旧目标键（行为不变）', () => {
  enterPhase2()
  for (let i = 0; i < FUSE.sameTargetSuccesses; i += 1) {
    assert.equal(judgeStageBudget('web_render_shot', ARGS, base()).block, false)
    recordToolOutcome('web_render_shot', ARGS, true, KEY)
  }
  const blocked = judgeStageBudget('web_render_shot', ARGS, base())
  assert.equal(blocked.block, true, '无令牌时仍按旧目标键熔断')
  // 带令牌与不带令牌是两套计数键：带了令牌不算命中旧键的计数
  assert.equal(judgeStageBudget('web_render_shot', ARGS, base({ targetToken: 'fresh' })).block, false)
})

test('computeShotContentDigest：只算镜页源内容；改 HTML / data / assets 变摘要；读失败返回 null', async () => {
  const files = {
    '/p/s1/index.html': '<body>v1</body>',
    '/p/s1/data.json': '{"a":1}',
    '/p/s1/tokens.css': ':root{}',
  }
  const read = async (path) => {
    if (path in files) return files[path]
    const err = new Error('missing')
    err.code = 'ENOENT'
    throw err
  }
  const paths = { htmlPath: '/p/s1/index.html', dataPath: '/p/s1/data.json', tokensPath: '/p/s1/tokens.css', dir: '/p/s1' }
  const first = await computeShotContentDigest(paths, read)
  assert.equal(typeof first, 'string')
  assert.equal(await computeShotContentDigest(paths, read), first, '同内容摘要稳定')

  files['/p/s1/index.html'] = '<body>v2</body>'
  const edited = await computeShotContentDigest(paths, read)
  assert.notEqual(edited, first, '改 HTML ⇒ 新摘要（改稿重新计次）')

  files['/p/s1/data.json'] = '{"a":2}'
  const dataEdited = await computeShotContentDigest(paths, read)
  assert.notEqual(dataEdited, edited, '改 data.json ⇒ 新摘要')

  // 缺文件用哨兵入账（不等于空内容，也不返回 null）
  delete files['/p/s1/data.json']
  const missing = await computeShotContentDigest(paths, read)
  assert.equal(typeof missing, 'string', 'ENOENT 用哨兵入账，仍能算出摘要')

  // 非 ENOENT 读失败 ⇒ null（调用方 fail open：不传令牌）
  const broken = await computeShotContentDigest(paths, async (path) => {
    if (path.endsWith('tokens.css')) throw new Error('EACCES')
    return 'x'
  })
  assert.equal(broken, null)
})

test('computeShotContentDigest 与渲染指纹同源：只改渲染参数不改内容摘要、改内容两者都变', async () => {
  const files = {
    '/p/s1/index.html': '<body>v1</body>',
    '/p/s1/data.json': '{}',
    '/p/s1/tokens.css': ':root{}',
  }
  const read = async (path) => {
    if (path in files) return files[path]
    const err = new Error('missing')
    err.code = 'ENOENT'
    throw err
  }
  const paths = { htmlPath: '/p/s1/index.html', dataPath: '/p/s1/data.json', tokensPath: '/p/s1/tokens.css', dir: '/p/s1' }
  const params = { shotId: 'S1-Sh1', quality: 'high', fps: 30, shotSeconds: 6, canvas: { width: 1920, height: 1080 } }
  const digest = await computeShotContentDigest(paths, read)
  const fpHigh = await computeRenderFingerprint(paths, params, read)
  const fpDraft = await computeRenderFingerprint(paths, { ...params, quality: 'draft' }, read)
  assert.notEqual(fpHigh, fpDraft, '渲染参数（档位）进渲染指纹')
  assert.equal(await computeShotContentDigest(paths, read), digest, '内容摘要不受渲染参数影响')
  files['/p/s1/index.html'] = '<body>v2</body>'
  assert.notEqual(await computeShotContentDigest(paths, read), digest, '改内容 ⇒ 内容摘要变')
  assert.notEqual(await computeRenderFingerprint(paths, params, read), fpHigh, '改内容 ⇒ 渲染指纹也变')
})

test('P1-2 回执提示：web_render_shot 成功回执带「下次先看三帧再渲」与 patch 改稿', async () => {
  const host = await readFile(join(PKG, 'src', 'host-tools-web-native.ts'), 'utf8')
  assert.match(host, /\*\*下次先看三帧再渲\*\*/u, '渲染回执必须把预览闸门再点一次')
  assert.match(host, /web_write_shot_html\(\{ shotId, patch: \[\{ find, replace \}\] \}\)/u, '回执要给 patch 改稿的形状')
  assert.match(host, /web_preview_open\(\{ shotId \}\)[^\n]*read_image[^\n]*逐张看/u, '回执要指到三帧 PNG + read_image')
})

test('P1-2 口径统一：§7 Q2 与 §7.7 的 CV-507 写稿循环例外措辞一致', async () => {
  const doc = await readFile(join(PKG, 'skills', 'canvas-studio-creation', 'references', 'web-native-authoring.md'), 'utf8')
  const q2 = doc.slice(doc.indexOf('边界（Q2）'), doc.indexOf('- **不要在 draft 上打转**'))
  const selfReview = doc.slice(doc.indexOf('### 7.7'), doc.indexOf('### 7.8'))
  for (const [name, section] of [['Q2', q2], ['§7.7', selfReview]]) {
    assert.match(section, /首帧自检告警且未声明 `data-open-black`/u, `${name} 必须点名首帧自检告警也是写稿循环触发条件`)
    assert.match(section, /验收要素缺失、几何不成立、机位看不见/u, `${name} 必须用同一组写稿循环判据`)
    assert.match(section, /不得凭[^\n]*评审图[^\n]*自行重渲|不得据此发起重渲/u, `${name} 必须保留「评审图不据此重渲」`)
  }
  assert.match(selfReview, /评审图本身不是触发条件/u, '§7.7 要说清评审图不是重渲触发条件')
})
