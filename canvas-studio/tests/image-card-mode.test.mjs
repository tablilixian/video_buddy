/**
 * 图片节点输入卡的**三形态判据**（`src/image-card-mode.ts`，CV-549）。
 *
 * 改版口径（docs/demos/2026-12-23-图片节点编辑卡-改版原型.html）：
 * - `edit`：有可编辑提示词（生成图）→ 完整编辑卡（参考图 + 提示词 + 画幅/清晰度 + 重新生成）；
 * - `sheet`：`character_sheet` 且可重放（四视图）→ 轻量卡（来源图 + 固定价 + 重新生成）；
 * - `agent`：其余无提示词的图片（上传 / agent 下载 / 抽末帧 / 导入）→ 交给 agent 处理卡。
 *
 * 另外锁住编辑卡的「原始设置快照 / 已修改 / 恢复原设置」纯函数：已修改徽标与
 * 恢复按钮如果算错，用户就会以为没改却按新参数重生成，或者点恢复却没恢复干净。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  formatCardTime,
  imageCardModeOf,
  imageEditModifiedOf,
  imageEditSnapshotOf,
  imageSourceTagOf,
  nodeSizeTextOf,
  restoreImageEditRaw,
  sheetSourceNodeOf,
} from '../lib/image-card-mode.js'
import { REFERENCE_SLOTS } from '../lib/node-params.js'

const node = (overrides) => ({
  id: 'n1',
  kind: 'image',
  x: 0,
  y: 0,
  width: 320,
  height: 240,
  createdAt: 1760000000000,
  origin: 'agent',
  sourceIds: [],
  ...overrides,
})

const json = (value) => JSON.stringify(value)

test('CV-549 imageCardModeOf：三形态分流（有提示词=edit / 四视图可重放=sheet / 其余=agent）', () => {
  // 生成图（有提示词字段）→ 完整编辑卡。
  assert.equal(
    imageCardModeOf(node({ toolName: 'image_generate', generationPrompt: json({ prompt: '一只猫' }) })),
    'edit',
  )
  // 提示词暂时为空串也仍是编辑卡（工具声明了 prompt 字段，框不能凭空消失）。
  assert.equal(
    imageCardModeOf(node({ toolName: 'image_generate', generationPrompt: json({ prompt: '' }) })),
    'edit',
  )
  // 四视图：参数只有 {image, step}，可重放 → 轻量卡。
  assert.equal(
    imageCardModeOf(node({ toolName: 'character_sheet', generationPrompt: json({ image: 'ref.png', step: 'four-view' }) })),
    'sheet',
  )
  // 四视图参数坏了 / 不可重放 → 落到 agent 卡（不假装能重新生成）。
  assert.equal(imageCardModeOf(node({ toolName: 'character_sheet', generationPrompt: 'not json' })), 'agent')
  assert.equal(imageCardModeOf(node({ toolName: 'character_sheet' })), 'agent')

  // 无提示词的图片：上传 / 下载 / 抽末帧 / 导入素材 → 统一 agent 卡。
  assert.equal(imageCardModeOf(node({ origin: 'manual' })), 'agent')
  assert.equal(imageCardModeOf(node({ toolName: 'download_image' })), 'agent')
  assert.equal(imageCardModeOf(node({ toolName: 'extract_last_frame', generationPrompt: json({ videoUrl: 'v.mp4', seek: 1 }) })), 'agent')
  assert.equal(imageCardModeOf(node({ toolName: 'attach_canvas_asset', generationPrompt: json({ sourceUrl: 'x' }) })), 'agent')

  // 非图片节点不走图片三形态（video / audio 保持各自既有编辑卡）。
  assert.equal(imageCardModeOf(node({ kind: 'video', toolName: 'video_generate' })), 'edit')
  assert.equal(imageCardModeOf(node({ kind: 'audio', toolName: 'music_generation' })), 'edit')
})

test('CV-549 imageSourceTagOf：五种来源归类（抽末帧 / 下载 / 上传 / 生成 / 导入）', () => {
  assert.equal(imageSourceTagOf(node({ toolName: 'extract_last_frame' })), 'frame')
  assert.equal(imageSourceTagOf(node({ toolName: 'download_image' })), 'download')
  assert.equal(imageSourceTagOf(node({ origin: 'manual' })), 'upload', '手动且无 toolName = 用户上传')
  assert.equal(imageSourceTagOf(node({ toolName: 'image_generate', generationPrompt: json({ prompt: 'p' }) })), 'generated')
  assert.equal(imageSourceTagOf(node({ toolName: 'character_sheet', generationPrompt: json({ image: 'a.png', step: 'four-view' }) })), 'generated')
  // 有 toolName 但没 generationPrompt（agent 挂进来的素材）→ 导入；手动 + toolName 也不算上传。
  assert.equal(imageSourceTagOf(node({ toolName: 'attach_canvas_asset' })), 'imported')
  assert.equal(imageSourceTagOf(node({ origin: 'manual', toolName: 'attach_canvas_asset' })), 'imported')
  // 判据优先级：抽帧/下载先于生成（它们也可能带 generationPrompt）。
  assert.equal(imageSourceTagOf(node({ toolName: 'download_image', generationPrompt: json({ url: 'u' }) })), 'download')
})

test('CV-549 sheetSourceNodeOf：来源图反查优先级（refSources 按 id → filename → sourceIds → null）', () => {
  const source = node({ id: 'src', filename: 'ref.png' })
  const other = node({ id: 'other', filename: 'other.png' })
  const sheet = node({
    id: 'sheet',
    toolName: 'character_sheet',
    generationPrompt: json({
      image: 'ref.png',
      step: 'four-view',
      refSources: [{ handle: 'ref.png', sourceRef: 'src' }],
    }),
  })
  const nodes = [source, other, sheet]

  // ① refSources 按节点 id 命中（节点自愈换名也不断链）。
  assert.equal(sheetSourceNodeOf(sheet, nodes)?.id, 'src')
  const renamed = node({ id: 'src', filename: 'renamed.png' })
  assert.equal(sheetSourceNodeOf(sheet, [renamed, sheet])?.id, 'src', 'sourceRef 指向节点 id，不靠 filename 相等')

  // ② 无来源记录 / 来源是资产库（lib:）时退回 filename 相等匹配。
  const legacy = node({
    id: 'sheet2',
    toolName: 'character_sheet',
    generationPrompt: json({ image: 'ref.png', step: 'four-view' }),
  })
  assert.equal(sheetSourceNodeOf(legacy, [other, source, legacy])?.id, 'src')
  const fromLib = node({
    id: 'sheet3',
    toolName: 'character_sheet',
    generationPrompt: json({
      image: 'ref.png',
      step: 'four-view',
      refSources: [{ handle: 'ref.png', sourceRef: 'lib:asset-1' }],
    }),
  })
  assert.equal(sheetSourceNodeOf(fromLib, [other, source, fromLib])?.id, 'src', 'lib: 句柄不是画布节点 id，必须退回 filename')

  // ③ filename 也对不上时退回血缘 sourceIds 的第一个存活节点。
  const bloodline = node({
    id: 'sheet4',
    toolName: 'character_sheet',
    generationPrompt: json({ image: 'gone.png', step: 'four-view' }),
    sourceIds: ['deleted', 'src'],
  })
  assert.equal(sheetSourceNodeOf(bloodline, [source, bloodline])?.id, 'src')

  // 都查不到 → null（卡片显式展示「来源已不在画布上」，不伪造来源）。
  const orphan = node({
    id: 'sheet5',
    toolName: 'character_sheet',
    generationPrompt: json({ image: 'gone.png', step: 'four-view' }),
  })
  assert.equal(sheetSourceNodeOf(orphan, [other, orphan]), null)
  assert.equal(sheetSourceNodeOf(node({ id: 'bad', generationPrompt: 'not json' }), [other]), null)
})

test('CV-549 formatCardTime / nodeSizeTextOf：头部 meta 读数', () => {
  assert.equal(formatCardTime(0), '')
  assert.equal(formatCardTime(Number.NaN), '')
  assert.equal(formatCardTime(-1), '')
  const stamp = new Date(2026, 11, 23, 9, 5).getTime()
  assert.equal(formatCardTime(stamp), '12-23 09:05')

  assert.equal(nodeSizeTextOf(node({ mediaWidth: 1024, mediaHeight: 1024 })), '1024 × 1024', '优先实测分辨率')
  assert.equal(nodeSizeTextOf(node({ width: 320.4, height: 240.6 })), '320 × 241', '缺实测时退回节点框并四舍五入')
  assert.equal(nodeSizeTextOf(node({ mediaWidth: 1376, mediaHeight: 768, width: 320, height: 240 })), '1376 × 768')
})

test('CV-549 imageEditSnapshotOf：记录打开时的提示词 / 参考图 / 画幅 / 清晰度', () => {
  const raw = json({ prompt: '一只猫', aspectRatio: '9:16', resolution: '1080p', filename: 'a.png' })
  const snap = imageEditSnapshotOf(node({ id: 'n1', toolName: 'image_generate', generationPrompt: raw }))
  assert.deepEqual(snap, {
    nodeId: 'n1',
    prompt: '一只猫',
    aspectRaw: '9:16',
    resolutionRaw: '1080p',
    resolutionId: '1080p',
    refs: ['a.png'],
  })

  // 节点没写档位 → 生效档位按继承链解析（设置页 720P）；缺省画幅留空串（比较时按 16:9 归一）。
  const inherited = imageEditSnapshotOf(
    node({ id: 'n2', toolName: 'image_generate', generationPrompt: json({ prompt: 'p' }) }),
    { settings: '720p' },
  )
  assert.equal(inherited.aspectRaw, '')
  assert.equal(inherited.resolutionRaw, '')
  assert.equal(inherited.resolutionId, '720p')
  assert.deepEqual(inherited.refs, [])

  // 多参考（filenames）按原序进快照。
  const multi = imageEditSnapshotOf(
    node({ id: 'n3', toolName: 'image_generate', generationPrompt: json({ prompt: 'p', filenames: ['a.png', 'b.png'] }) }),
  )
  assert.deepEqual(multi.refs, ['a.png', 'b.png'])
})

test('CV-549 imageEditModifiedOf：提示词 / 参考图 / 画幅 / 生效清晰度任一变化 = 已修改', () => {
  const base = {
    nodeId: 'n1',
    prompt: '一只猫',
    aspectRaw: '16:9',
    resolutionRaw: '720p',
    resolutionId: '720p',
    refs: ['a.png'],
  }
  assert.equal(imageEditModifiedOf(base, { ...base }), false)
  // 换节点（快照属于上一个节点）不算修改 —— 避免切换节点时误亮「已修改」。
  assert.equal(imageEditModifiedOf(base, { ...base, nodeId: 'n2', prompt: '别的' }), false)

  assert.equal(imageEditModifiedOf(base, { ...base, prompt: '一只黑猫' }), true)
  // 缺省画幅 '' 与显式 16:9 等价（都是默认值，不算改过）。
  assert.equal(imageEditModifiedOf({ ...base, aspectRaw: '' }, { ...base, aspectRaw: '16:9' }), false)
  assert.equal(imageEditModifiedOf(base, { ...base, aspectRaw: '9:16' }), true)
  // 清晰度看生效档位（节点没点过、继承设置页变化也算改了）。
  assert.equal(imageEditModifiedOf(base, { ...base, resolutionId: '1080p' }), true)
  assert.equal(
    imageEditModifiedOf(
      { ...base, resolutionRaw: '', resolutionId: '720p' },
      { ...base, resolutionRaw: '720p', resolutionId: '720p' },
    ),
    false,
    '同一个生效档位（一个继承一个显式）不算改过',
  )
  // 参考图：数量变化 / 顺序变化都算改。
  assert.equal(imageEditModifiedOf(base, { ...base, refs: ['a.png', 'b.png'] }), true)
  assert.equal(imageEditModifiedOf(base, { ...base, refs: ['b.png'] }), true)
  assert.equal(imageEditModifiedOf({ ...base, refs: ['a.png', 'b.png'] }, { ...base, refs: ['b.png', 'a.png'] }), true)
})

test('CV-549 restoreImageEditRaw：一次写回原始设置（提示词 / 画幅 / 清晰度 / 参考图 / 来源）', () => {
  const originRaw = json({
    prompt: '原提示词',
    aspectRatio: '9:16',
    resolution: '1080p',
    filename: 'a.png',
    refSources: [{ handle: 'a.png', sourceRef: 'src-a' }],
  })
  const origin = imageEditSnapshotOf(node({ id: 'n1', toolName: 'image_generate', generationPrompt: originRaw }))
  const changedRaw = json({
    prompt: '改过的提示词',
    aspectRatio: '16:9',
    resolution: '720p',
    filenames: ['b.png', 'c.png'],
    refSources: [
      { handle: 'a.png', sourceRef: 'src-a' },
      { handle: 'b.png', sourceRef: 'src-b' },
      { handle: 'c.png', sourceRef: 'src-c' },
    ],
    modelOverride: 'krea2',
  })

  const restored = restoreImageEditRaw(changedRaw, origin, REFERENCE_SLOTS.image_generate)
  assert.notEqual(restored, null)
  const parsed = JSON.parse(restored)
  assert.equal(parsed.prompt, '原提示词')
  assert.equal(parsed.aspectRatio, '9:16')
  assert.equal(parsed.resolution, '1080p')
  assert.equal(parsed.filename, 'a.png')
  assert.equal('filenames' in parsed, false, '多参考归一化回单参考时 filenames 必须删掉')
  assert.equal(parsed.modelOverride, 'krea2', '不归快照管的键原样保留')
  assert.deepEqual(parsed.refSources, [{ handle: 'a.png', sourceRef: 'src-a' }], '只留仍在参考里的来源记录')

  // 原始快照里画幅 / 清晰度为空 → 恢复时删键（回到继承默认，而不是写死一个值）。
  const bare = imageEditSnapshotOf(
    node({ id: 'n2', toolName: 'image_generate', generationPrompt: json({ prompt: 'p', filename: 'a.png' }) }),
  )
  const bareRestored = JSON.parse(restoreImageEditRaw(
    json({ prompt: 'x', aspectRatio: '1:1', resolution: '1080p', filename: 'a.png' }),
    bare,
    REFERENCE_SLOTS.image_generate,
  ))
  assert.equal('aspectRatio' in bareRestored, false)
  assert.equal('resolution' in bareRestored, false)
  assert.equal(bareRestored.prompt, 'p')

  // slot 为 null（无参考槽）：参考位不动，其余照常恢复。
  const noSlot = JSON.parse(restoreImageEditRaw(
    json({ prompt: 'x', aspectRatio: '16:9', filename: 'keep.png' }),
    origin,
    null,
  ))
  assert.equal(noSlot.prompt, '原提示词')
  assert.equal(noSlot.filename, 'keep.png', '无槽位时不碰参考键')

  // 不可解析 / 缺失 → null（调用方不写，给出错误提示）。
  assert.equal(restoreImageEditRaw(undefined, origin, REFERENCE_SLOTS.image_generate), null)
  assert.equal(restoreImageEditRaw('not json', origin, REFERENCE_SLOTS.image_generate), null)
  // 必填槽 + 原始快照无参考（脏数据）→ withReferenceNames 拒绝，恢复整体失败返回 null。
  assert.equal(
    restoreImageEditRaw(json({ prompt: 'x', filename: 'a.png' }), { ...origin, refs: [] }, REFERENCE_SLOTS.character_generate),
    null,
  )
})
