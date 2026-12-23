/**
 * CV-545：纯器乐 BGM caption 静态体检（客户端侧）契约冒烟。
 *
 * 事实源：src/music-caption-lint.ts（纯函数）+ host-tools.ts renderMusicResult 的纯器乐回执。
 * 校验：风险词命中 / 否定短语先剥除 / 缺排除词 / 安全骨架零告警 / 回执行为（真调用 output.render）。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lintInstrumentalCaption } from '../lib/music-caption-lint.js'
import { createStudioTools } from '../lib/host-tools.js'

const PROJECT_DIR = '/tmp/cs-music-lint-project'

const stubRegistry = () => ({
  list: async () => [],
  getProject: async () => ({ id: 'p1', dir: PROJECT_DIR, createdAt: '1', updatedAt: '1' }),
})

const renderMusic = (args, value) => {
  const tool = createStudioTools(stubRegistry(), 0).find((t) => t.name === 'music_generation')
  assert.ok(tool !== undefined, 'music_generation 必须真实注册')
  const blocks = tool.output.render(args, value)
  return blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n')
}

const instrumentalValue = {
  nodeId: 'n-bgm',
  url: 'http://127.0.0.1/bgm.mp3',
  filename: 'yue2_00001_.mp3',
  duration: 24,
  declaredDuration: 24,
  lyrics: '[Instrumental]',
  attempts: 1,
}

test('体检：命中易人声化词，否定短语（no vocals / no vocal pad）不误报', () => {
  const lint = lintInstrumentalCaption(
    'instrumental, no vocals, warm ambient electronic with gentle synth pad and soft felt piano, no choir, no hum, no vocal pad',
  )
  assert.deepEqual(lint.risky, ['ambient', 'synth pad'], '应只报 ambient 与 synth pad；否定短语里的 vocals / vocal pad 不算')
  assert.deepEqual(lint.missingExclusions, [], '已写 instrumental 与 no vocals，不应报缺排除词')
})

test('体检：安全骨架零告警（可直接抄的纯器乐 Caption 骨架不自相矛盾）', () => {
  const safe = 'instrumental, no vocals, warm analog synth arpeggio, plucked strings, felt piano, light shaker, 96 BPM, C major, bright and curious tone, no choir, no hum, no wordless vocal, no vocal pad, no ad-libs. Story: a short science explainer. Start: soft arpeggio enters from near silence at 0:00. End: natural decay with 2s fade-out tail.'
  const lint = lintInstrumentalCaption(safe)
  assert.deepEqual(lint.risky, [], '安全骨架不得命中风险词（若命中说明词表或骨架有一方写歪）')
  assert.deepEqual(lint.missingExclusions, [], '安全骨架不得缺排除词')
  assert.deepEqual(lintInstrumentalCaption(''), { risky: [], missingExclusions: [] }, '空 prompt 不报')
})

test('体检：缺排除词逐项点名；ambient 属风险词', () => {
  const lint = lintInstrumentalCaption('uplifting piano arpeggio, 120 BPM, electronic ambient')
  assert.deepEqual(lint.risky, ['ambient'])
  assert.deepEqual(lint.missingExclusions, ['instrumental', 'no vocals'])
})

test('回执：纯器乐 prompt 残留风险词 / 缺排除词写进当轮结果文本（行为断言）', () => {
  const riskyReceipt = renderMusic(
    { prompt: 'instrumental, no vocals, gentle synth pad and ambient strings, 90 BPM' },
    instrumentalValue,
  )
  assert.match(riskyReceipt, /prompt 含易人声化词/u, '回执必须报「prompt 含易人声化词」')
  assert.match(riskyReceipt, /`synth pad`/u, '回执必须点名命中的风险词')
  assert.match(riskyReceipt, /最多重试 2 次/u, '回执必须带 C-7 有界重试口径')

  const missingReceipt = renderMusic({ prompt: 'uplifting piano arpeggio, 120 BPM' }, instrumentalValue)
  assert.match(missingReceipt, /prompt 缺 C-7 必写排除词/u, '缺排除词必须写进回执')
  assert.match(missingReceipt, /`instrumental`、`no vocals`/u, '缺哪几个排除词必须逐一点名')

  const safeReceipt = renderMusic(
    { prompt: 'instrumental, no vocals, warm analog synth arpeggio, plucked strings, felt piano, 96 BPM, no choir, no hum, no wordless vocal, no vocal pad, no ad-libs' },
    instrumentalValue,
  )
  assert.ok(!safeReceipt.includes('易人声化词'), '安全 prompt 不得误报风险词')
  assert.ok(!safeReceipt.includes('缺 C-7 必写排除词'), '安全 prompt 不得误报缺排除词')
  assert.match(safeReceipt, /纯器乐 BGM 待试听确认/u, '试听验收提示（CV-544）仍必须在')

  const songReceipt = renderMusic(
    { prompt: 'gentle synth pad, piano ballad' },
    { ...instrumentalValue, lyrics: '[Verse 1]\n月朗风清' },
  )
  assert.ok(!songReceipt.includes('易人声化词'), '有歌词（非纯器乐）不跑纯器乐体检')
})
