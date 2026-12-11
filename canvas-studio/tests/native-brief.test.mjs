/**
 * CV-518（REQ-043 阶段 A1）：节点母语意图快照（params.brief）—— 纯函数直连。
 *
 * 铁律锚点（方案 §2）：
 * - **选项存 id 不存文本**：`briefRevOf` 只吃母语三字段 + 四个选项 id，不吃
 *   `sourceHash` / `forwards` / `briefRev` 自身。
 * - **写口唯一且不污染 prompt**：`withBrief` / `patchBrief` 只动 `brief` 键。
 * - **英文过期 = briefRev ≠ promptRev**，与 CV-516 的 `promptRev` 同源，不发明第二套。
 * - **读宽容不猜**：`v` 不匹配 ⇒ `null`（旧代码安静退 legacy），不抛、不部分采用。
 *
 * 反向变异锚：① 把 `briefOf` 的 `v` 校验放宽到「任意对象」→「非 v1 视为无 brief」必红；
 * ② `briefRevOf` 把 `forwards` 也算进指纹 →「forwards 不影响过期」必红；
 * ③ `parseShotCardText` 的标签抄错 →「卡面反解」必红。
 *
 * 运行：corepack yarn test:smoke（先 corepack yarn build —— 从 ../lib 导入）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  briefOf,
  briefRevOf,
  isBriefDriven,
  isBriefStale,
  isSourceStale,
  parseShotCardText,
  patchBrief,
  snapshotBriefFromCard,
  withBrief,
} from '../lib/native-brief.js'
import { promptRevOf } from '../lib/prompt-spec.js'

/** 造一份原始 generationPrompt（真实节点形状：prompt + promptSpec + brief + 血缘）。 */
function rawOf(params) {
  return JSON.stringify(params)
}

const BROAD = {
  v: 1,
  scene: '雨夜的旧公寓客厅，暖黄台灯，窗外霓虹在湿玻璃上晕开',
  cameraText: '镜头缓慢推近到女主角面部',
  audio: '雨声与远处车流，室内安静',
  look: { styleId: 'ink-wash', moves: ['slowzoomin'], pace: 'Single shot' },
  sourceShotId: 'node_shot_1',
  sourceHash: 'abc12345',
}

test('briefOf：v1 结构逐字段读出，空串母语保留（合法中间态）', () => {
  const brief = briefOf(rawOf({ brief: BROAD }))
  assert.notEqual(brief, null)
  assert.equal(brief.v, 1)
  assert.equal(brief.scene, BROAD.scene)
  assert.equal(brief.cameraText, BROAD.cameraText)
  assert.equal(brief.audio, BROAD.audio)
  assert.equal(brief.look.styleId, 'ink-wash')
  assert.deepEqual(brief.look.moves, ['slowzoomin'])
  assert.equal(brief.look.pace, 'Single shot')
  assert.equal(brief.sourceShotId, 'node_shot_1')

  const empty = briefOf(rawOf({ brief: { v: 1, scene: '', cameraText: '', audio: '' } }))
  assert.notEqual(empty, null, '三个母语字段允许空串')
  assert.equal(empty.scene, '')
  assert.deepEqual(empty.look, {}, '缺 look 给稳定空态，不给 undefined')
})

test('briefOf：非 v1 / 缺 brief / 非对象一律 null（读宽容不猜）', () => {
  assert.equal(briefOf(undefined), null)
  assert.equal(briefOf(''), null)
  assert.equal(briefOf('not json'), null)
  assert.equal(briefOf(rawOf({ prompt: 'x' })), null)
  assert.equal(briefOf(rawOf({ brief: 'string' })), null)
  assert.equal(briefOf(rawOf({ brief: [] })), null)
  // 反向变异靶：放宽 v 校验这里会变成非 null
  assert.equal(briefOf(rawOf({ brief: { ...BROAD, v: 2 } })), null, '版本不匹配必须退 legacy')
  assert.equal(briefOf(rawOf({ brief: { ...BROAD, v: undefined } })), null, '缺版本号同样退 legacy')
})

test('briefOf：脏字段逐项丢弃（不塞空串、不去污染指纹）', () => {
  const brief = briefOf(rawOf({
    brief: {
      v: 1,
      scene: 42,
      cameraText: '  推进  ',
      audio: null,
      look: {
        styleId: '',
        rig: { body: 'ARRI Alexa 35', lens: '  ', focal: 40, aperture: 'T2.8' },
        moves: ['slowzoomin', 'slowzoomin', '', 7, 'dollyout'],
        pace: '   ',
      },
      acceptance: ['观众必须看见门缝的光', '', 9],
    },
  }))
  assert.equal(brief.scene, '', '非字符串母语 → 空串')
  assert.equal(brief.cameraText, '  推进  ', '母语字段原样保留（裁剪是 write 时的事，读不动它）')
  assert.equal(brief.audio, '', 'null → 空串')
  assert.equal(brief.look.styleId, undefined, '空串 styleId 不落键')
  assert.deepEqual(brief.look.rig, { body: 'ARRI Alexa 35', aperture: 'T2.8' }, '四轴逐项读宽容')
  assert.deepEqual(brief.look.moves, ['slowzoomin', 'dollyout'], '去重、丢非字符串、保序')
  assert.equal(brief.look.pace, undefined, '纯空白 pace 不落键')
  assert.deepEqual(brief.acceptance, ['观众必须看见门缝的光'])
})

test('withBrief：只写 brief 键，prompt / promptSpec / 血缘原样保留', () => {
  const before = rawOf({
    prompt: 'subject_definitions:\n<Subject 1> …',
    promptSpec: { subjects: '<Subject 1> …', guard: '' },
    shotNodeIds: ['node_shot_1'],
    channel: 'fl2va',
    promptRev: 'deadbeef',
  })
  const after = withBrief(before, BROAD)
  assert.notEqual(after, null)
  const params = JSON.parse(after)
  assert.equal(params.prompt, 'subject_definitions:\n<Subject 1> …', 'prompt 一个字节都不动')
  assert.deepEqual(params.promptSpec, { subjects: '<Subject 1> …', guard: '' })
  assert.deepEqual(params.shotNodeIds, ['node_shot_1'])
  assert.equal(params.channel, 'fl2va')
  assert.equal(params.promptRev, 'deadbeef', 'briefRev 与 promptRev 是两个东西')
  assert.equal(params.brief.briefRev, briefRevOf(BROAD), '写回顺带刷新 briefRev')
})

test('withBrief：参数不可解析返回 null（放弃这次写入）', () => {
  assert.equal(withBrief(undefined, BROAD), null)
  assert.equal(withBrief('broken', BROAD), null)
  assert.equal(withBrief('[1,2]', BROAD), null)
})

test('briefRevOf：只吃母语 + 选项，不吃 sourceHash / forwards / briefRev', () => {
  const base = briefRevOf(BROAD)
  assert.equal(base, briefRevOf({ ...BROAD, sourceHash: 'ffffffff' }), 'sourceHash 不参与')
  assert.equal(base, briefRevOf({ ...BROAD, forwards: '把雨改成雪' }), 'forwards 不参与')
  assert.equal(base, briefRevOf({ ...BROAD, briefRev: 'stale' }), 'briefRev 不自指')
  // 每个真正影响英文的字段都必须变指纹
  assert.notEqual(base, briefRevOf({ ...BROAD, scene: `${BROAD.scene}。` }))
  assert.notEqual(base, briefRevOf({ ...BROAD, cameraText: '固定机位' }))
  assert.notEqual(base, briefRevOf({ ...BROAD, audio: '静音' }))
  assert.notEqual(base, briefRevOf({ ...BROAD, look: { ...BROAD.look, styleId: 'cinematic' } }))
  assert.notEqual(base, briefRevOf({ ...BROAD, look: { ...BROAD.look, moves: [] } }))
  assert.notEqual(base, briefRevOf({ ...BROAD, look: { ...BROAD.look, pace: 'Dynamic' } }))
  assert.notEqual(base, briefRevOf({ ...BROAD, look: { ...BROAD.look, rig: { body: 'iPhone' } } }))
})

test('patchBrief：只改传入的键，其余保持；undefined 显式传 = 删键', () => {
  const before = withBrief(rawOf({ prompt: 'x' }), BROAD)
  const next = patchBrief(before, { look: { styleId: 'cinematic', moves: undefined } })
  const brief = JSON.parse(next).brief
  assert.equal(brief.look.styleId, 'cinematic')
  assert.equal(brief.look.moves, undefined, '明确传 undefined = 删键，不是留空数组')
  assert.equal(brief.look.pace, 'Single shot', '没提的键不动')
  assert.equal(brief.scene, BROAD.scene, '母语不动')
  // 无既有 brief 时 patch 放弃（不让 legacy 节点凭空变 brief）
  assert.equal(patchBrief(rawOf({ prompt: 'x' }), { scene: '新画面' }), null)
})

test('isBriefStale：同链对比（syncedRev vs 当前内容指纹），无 brief 恒 false', () => {
  // 基线：写入时没给 syncedRev ⇒ 以本次内容为基线，立即「新鲜」。
  const fresh = rawOf({ prompt: 'x', brief: JSON.parse(withBrief(rawOf({ prompt: 'x' }), BROAD)).brief })
  assert.equal(isBriefStale(fresh), false, '刚写进去的内容就是英文所对应的版本')

  // 改母语（syncedRev 不跟着变）⇒ 过期。
  const edited = patchBrief(withBrief(rawOf({ prompt: 'x' }), BROAD), { scene: '换了画面' })
  assert.equal(isBriefStale(edited), true, '改内容未重写 = 过期')

  // 改选项同理（存 id 也要判过期）。
  const lookChanged = patchBrief(withBrief(rawOf({ prompt: 'x' }), BROAD), { look: { moves: [] } })
  assert.equal(isBriefStale(lookChanged), true, '改选项未重写 = 过期')

  // 重写成功：显式回填 syncedRev = 新内容指纹 ⇒ 恢复新鲜。
  const rewritten = withBrief(lookChanged, { ...JSON.parse(lookChanged).brief, syncedRev: briefRevOf(JSON.parse(lookChanged).brief) })
  assert.equal(isBriefStale(rewritten), false, '重写后必须恢复新鲜')

  // 缺 syncedRev（老数据 / 手改）⇒ 判过期，不假设英文是新的。
  assert.equal(isBriefStale(rawOf({ prompt: 'x', brief: { ...BROAD, briefRev: briefRevOf(BROAD) } })), true)
  // 无 brief 不参与。
  assert.equal(isBriefStale(rawOf({ prompt: 'x' })), false)
  // forwards 只是用户的一句要求，不该让英文失效。
  assert.equal(isBriefStale(patchBrief(withBrief(rawOf({ prompt: 'x' }), BROAD), { forwards: '把雨改成雪' })), false)
})

test('卡面反解：按 SHOT_TEXT_LABELS 取母语三字段，顺序无关、缺字段给空串', () => {
  const card = [
    '【镜 3】雨夜客厅，暖黄台灯',
    '【运镜】缓慢推近',
    '【声音】雨声',
    '【旁白】她说：门外有人',
  ].join('\n')
  assert.deepEqual(parseShotCardText(card), {
    visual: '雨夜客厅，暖黄台灯',
    camera: '缓慢推近',
    audio: '雨声',
  })
  // 缺运镜 / 声音行（老卡）
  assert.deepEqual(parseShotCardText('【镜 1】空镜\n【旁白】无'), {
    visual: '空镜', camera: '', audio: '',
  })
  // `—` 是 shotCardText 对空值的占位，必须还原成空串
  assert.deepEqual(parseShotCardText('【镜 1】—\n【运镜】—'), {
    visual: '', camera: '', audio: '',
  })
  // 反向变异靶：标签抄错 / 不是分镜卡
  assert.equal(parseShotCardText('这是在说画面，但没有标签'), null)
  assert.equal(parseShotCardText('【视觉艺术】不是标签'), null)
  // `【视觉】` 单标签形态也认（未来模板若把镜号与画面拆成两行）
  assert.deepEqual(parseShotCardText('【视觉】拆行形态\n【运镜】固定'), {
    visual: '拆行形态', camera: '固定', audio: '',
  })
})

test('snapshotBriefFromCard：血统与指纹落盘，选项留空（选项不在卡上）', () => {
  const card = '【镜 2】门缝的光\n【运镜】固定机位\n【声音】静'
  const brief = snapshotBriefFromCard(card, 'node_shot_2')
  assert.notEqual(brief, null)
  assert.equal(brief.scene, '门缝的光')
  assert.equal(brief.cameraText, '固定机位')
  assert.equal(brief.audio, '静')
  assert.equal(brief.sourceShotId, 'node_shot_2')
  assert.equal(brief.sourceHash, promptRevOf(card), '指纹 = 卡正文指纹（与 promptRev 同算法）')
  assert.deepEqual(brief.look, {}, '快照不带选项，别凭空造选中态')
  assert.equal(snapshotBriefFromCard('不是卡', 'x'), null)
})

test('isSourceStale：卡面变了才标「分镜已更新」，无哈希不猜', () => {
  const card = '【镜 2】门缝的光\n【运镜】固定机位'
  const brief = snapshotBriefFromCard(card, 'n1')
  assert.equal(isSourceStale(brief, card), false)
  assert.equal(isSourceStale(brief, `${card}\n【声音】新加的`), true)
  assert.equal(isSourceStale(brief, undefined), false, '卡找不到 = 不标（可能只是没加载）')
  const { sourceHash, ...withoutHash } = brief
  assert.equal(isSourceStale(withoutHash, 'anything'), false, '无哈希不猜')
})

test('isBriefDriven：只认两条视频车道 + 合法 brief（前缀退场的唯一判据）', () => {
  const raw = withBrief(rawOf({ prompt: 'x' }), BROAD)
  assert.equal(isBriefDriven('video_generate', raw), true)
  assert.equal(isBriefDriven('video_composite', raw), true)
  // 图片四车道即使带了 brief 也不退场（本期只做视频）
  for (const tool of ['image_generate', 'image_generate_withtxt', 'image_fix', 'character_generate']) {
    assert.equal(isBriefDriven(tool, raw), false, `${tool} 必须保持前缀注入`)
  }
  assert.equal(isBriefDriven(undefined, raw), false)
  assert.equal(isBriefDriven('video_generate', rawOf({ prompt: 'x' })), false, '无 brief 的老视频节点照旧')
  assert.equal(isBriefDriven('video_generate', rawOf({ prompt: 'x', brief: { ...BROAD, v: 9 } })), false)
})
