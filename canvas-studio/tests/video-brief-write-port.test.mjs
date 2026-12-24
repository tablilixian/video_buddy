/**
 * REQ-043 写口①（2026-12-24）：视频节点**首次生成落盘**时同批落母语 brief 快照。
 *
 * 对应方案：`docs/plans/REQ-043-视频节点母语编辑面-方案-20261211.md` §2 铁律 2 写口①
 * 与 `docs/plans/2026-12-24-视频节点修改UI-类型盘点与形态方案.md`「母语编辑闭环」。
 *
 * 断言：
 * - 有分镜卡 + 卡面可反解 → 落 `params.brief`（scene/cameraText/audio/sourceShotId/
 *   sourceHash/briefRev/syncedRev），`isBriefStale === false`、`isBriefDriven === true`；
 *   原有参数（prompt / shotNodeIds / aspectRatio / duration）逐键保留；
 * - 无分镜卡 / 卡面不像分镜卡 / 参数不可解析 → 原样返回（不落 brief，不猜）；
 * - 接线守卫：写口①只在**新节点分支**调用，重试分支不重抓（避免冲掉用户改过的 brief）。
 *
 * 前置：先 build（本文件 import `lib/**`）。
 * 运行：`corepack yarn workspace canvas-studio test:smoke`
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { attachBriefSnapshot } from '../lib/generate.js'
import { briefOf, isBriefDriven, isBriefStale } from '../lib/native-brief.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const SHOT_CARD_TEXT = [
  '【镜 2】冷色调室内近景：玻璃杯里的冰块与深绿色茶罐，水汽缓缓上升。',
  '【运镜】镜头缓慢推近，焦点从杯壁滑向茶罐标签。',
  '【声音】环境声：冰块轻碰杯壁的脆响，无旁白。',
  '【英文 prompt】Cold-toned interior close-up: ice cubes in a glass, steam rising.',
].join('\n')

const BASE_PARAMS = {
  prompt: 'Cold-toned interior close-up: ice cubes in a glass, steam rising.',
  shotNodeIds: ['S1-Sh2'],
  aspectRatio: '16:9',
  duration: 5,
  promptSpec: { summary: 'x', description: 'y' },
}

test('写口①：有分镜卡且卡面可反解 → 落 brief 快照，syncedRev=briefRev（视为已同步），原参数保留', () => {
  const raw = JSON.stringify(BASE_PARAMS)
  const next = attachBriefSnapshot(raw, { id: 'S1-Sh2', text: SHOT_CARD_TEXT })
  assert.notEqual(next, raw, '有分镜卡时必须写入 brief')

  const parsed = JSON.parse(next)
  // 原参数逐键保留
  for (const [key, value] of Object.entries(BASE_PARAMS)) {
    assert.deepEqual(parsed[key], value, `${key} 必须原样保留`)
  }
  const brief = briefOf(next)
  assert.ok(brief !== null, 'brief 必须可被 briefOf 读回')
  assert.equal(brief.scene, '冷色调室内近景：玻璃杯里的冰块与深绿色茶罐，水汽缓缓上升。')
  assert.equal(brief.cameraText, '镜头缓慢推近，焦点从杯壁滑向茶罐标签。')
  assert.equal(brief.audio, '环境声：冰块轻碰杯壁的脆响，无旁白。')
  assert.equal(brief.sourceShotId, 'S1-Sh2', '血统 = 分镜卡节点 id')
  assert.match(brief.sourceHash ?? '', /\S/u, '必须带卡面指纹（分镜更新时可判 sourceStale）')
  assert.equal(brief.look && Object.keys(brief.look).length, 0, '分镜卡上没有选项，look 留空')
  assert.ok(brief.briefRev !== undefined && brief.syncedRev === brief.briefRev, '载入即同步：syncedRev === briefRev')

  assert.equal(isBriefStale(next), false, '刚生成的节点英文就是按这张卡写的，不得一上来就标过期')
  assert.equal(isBriefDriven('video_generate', next), true)
  assert.equal(isBriefDriven('video_composite', next), true)
})

test('写口①：无分镜卡 / 卡面不像分镜卡 / 参数不可解析 → 原样返回（不落 brief，不猜）', () => {
  const raw = JSON.stringify(BASE_PARAMS)
  assert.equal(attachBriefSnapshot(raw, undefined), raw, '无分镜卡不落 brief')
  assert.equal(attachBriefSnapshot(raw, { id: 'n1', text: undefined }), raw, '卡面正文缺失不落 brief')
  assert.equal(attachBriefSnapshot(raw, { id: 'n1', text: '普通文本节点，不是分镜卡' }), raw, '反解不出不落 brief')
  assert.equal(attachBriefSnapshot('not-json', { id: 'S1-Sh2', text: SHOT_CARD_TEXT }), 'not-json', '参数不可解析放弃写入')
  assert.equal(briefOf(raw), null, '原参数本身不得凭空多出 brief')
})

test('写口①接线：只在 generate.ts 新节点分支调用，重试分支不重抓（保留用户改过的 brief）', async () => {
  const source = await readFile(join(ROOT, 'src/generate.ts'), 'utf8')
  assert.match(
    source,
    /const nodeGenerationPrompt = isVideo\s*\n\s*\? attachBriefSnapshot\(baseGenerationPrompt, shotCards\[0\]\)/u,
    '新节点分支必须按 isVideo + 所属分镜卡调 attachBriefSnapshot',
  )
  assert.match(source, /generationPrompt: nodeGenerationPrompt,/u, '新节点 generationPrompt 必须用带 brief 的版本')
  const healed = source.match(/replaceValuesInPromptJson\(generationPromptOf\(params\), healedNames\)/gu) ?? []
  assert.equal(healed.length, 2, '只应有两处：新节点 baseGenerationPrompt + 重试分支（重试不经过 attachBriefSnapshot）')
  const callSites = source.match(/attachBriefSnapshot\(/gu) ?? []
  assert.equal(callSites.length, 2, '只有定义 + 新节点分支一处调用（重试分支不得重抓快照）')
})
