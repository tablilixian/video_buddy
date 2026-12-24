/**
 * CV-502 · S3：web-native 工具契约的一致性闸（schema ↔ skill 登记面）。
 *
 * ## 病灶（真机 2026-12-04，会话 ca6489da）
 *
 * `web_render_timeline` 的描述写「这条链路只接画面，旁白/BGM 由后续混音加」，同一份定义的
 * 参数却写着「给了 `narrationPath` 就混音并校正响度」，实现也确实会混音。模型在推理里
 * 明确计划调用它，下一步却改走手写 ffmpeg —— 全会话 `web_render_timeline` 0 次调用。
 * 同一份契约三处（描述 / 参数 / 实现）各说各话，而 skill 的登记面也在说「它只做 concat」。
 *
 * ## 这条闸锁两件事
 *
 * 1. **参数名两个方向都对得上**：schema 里有的参数，`toolchain.md` 对应表格行必须登记；
 *    表格里登记的参数，schema 里必须真的有（登记面在表格，散文不算）。
 *    开批时就咬住了存量漂移：`web_write_shot_html.script`、`web_render_shot` 的
 *    `width/height/fps/withCover/withSnapshot/shards`、`web_preview_open` 的 `width/height`
 *    都没登记。
 * 2. **自相矛盾的说法不许回潮**：描述与四处 skill 里不许再出现「只接画面 / 由后续混音加 /
 *    音频不在这一步 / 它只做 concat」这类与实现相反的句子。
 *
 * 纯文本对账，不 import lib —— 改了 schema 或文档任一侧、没同步另一侧，这里立刻变红。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = readFileSync(resolve(HERE, '../src/host-tools-web-native.ts'), 'utf8')
const SKILL_DIR = resolve(HERE, '../skills/canvas-studio-creation/references')
// P1-3（2026-12-15）：web-native 工具表在 toolchain-assemble.md；底座 toolchain.md 不再放工具行。
const TOOLCHAIN = ['toolchain.md', 'toolchain-storyboard.md', 'toolchain-shots.md', 'toolchain-voice.md', 'toolchain-assemble.md']
  .map((file) => readFileSync(join(SKILL_DIR, file), 'utf8')).join('\n')

const WEB_NATIVE_TOOLS = ['web_write_shot_html', 'web_render_shot', 'web_preview_open', 'web_render_timeline']

/** 反引号里的标识符（去掉 `[]` 与 `?`）：`shotIds[]` → shotIds，`quality?` → quality。 */
function identifiers(text) {
  return [...text.matchAll(/`([A-Za-z_][A-Za-z0-9_]*)(?:\[\])?\??`/gu)].map((match) => match[1])
}

/**
 * 取某个工具定义的描述文本与 `parameters` 块的**顶层**键。
 * 顶层键的缩进恰好 8 个空格；`items` / `properties` 里的嵌套键缩进更深，不会被算进来。
 * 描述里的 `//` 注释行先剥掉 —— 注释是在解释「为什么改」，允许引用旧说法。
 */
function toolBlock(name) {
  const nameAt = SOURCE.indexOf(`name: '${name}'`)
  assert.ok(nameAt >= 0, `源码里找不到工具 ${name}`)
  const descriptionAt = SOURCE.indexOf('description:', nameAt)
  const parametersAt = SOURCE.indexOf('parameters: {', descriptionAt)
  const outputAt = SOURCE.indexOf('output: {', parametersAt)
  const description = SOURCE.slice(descriptionAt, parametersAt)
    .split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
  const keys = [...SOURCE.slice(parametersAt, outputAt).matchAll(/^ {8}([A-Za-z_][A-Za-z0-9_]*): \{/gmu)]
    .map((match) => match[1])
  return { description, keys }
}

function toolchainRow(name) {
  const row = TOOLCHAIN.split('\n').find((line) => line.startsWith(`| \`${name}\` |`))
  assert.ok(row !== undefined, `toolchain.md 里找不到 ${name} 的表格行（登记面在表格，散文不算）`)
  const cells = row.split(' | ')
  assert.ok(cells.length >= 4, `${name} 的表格行应有 4 列（工具 / 什么时候用 / 关键参数 / 边界），实得 ${String(cells.length)}`)
  return { row, paramsCell: cells[2] }
}

/**
 * 「关键参数」列里登记的参数名：按「、」分项，每项只取括号说明**之前**的反引号标识符。
 * （括号里的是取值说明 —— `` `quality?`（`high` / `standard` / `draft`） `` 里的 high 不是参数名。）
 */
function documentedParams(cell) {
  const names = []
  for (const item of cell.split('、')) names.push(...identifiers((item.split('（')[0] ?? '')))
  return names
}

// ── 参数名双向对账 ──

for (const name of WEB_NATIVE_TOOLS) {
  test(`S3 契约对账：${name} 的 schema 参数 ⊆ toolchain.md 表格行登记的参数`, () => {
    const { keys } = toolBlock(name)
    assert.ok(keys.length > 0, `${name} 的参数块没解析到任何顶层键（缩进形态变了？）`)
    const documented = new Set(documentedParams(toolchainRow(name).paramsCell))
    const missing = keys.filter((key) => !documented.has(key))
    assert.deepEqual(missing, [], `schema 里有、表格行没登记：${missing.join('、')} —— 加参数 = 六处登记，表格行是其中之一`)
  })

  test(`S3 契约对账：${name} 表格行登记的参数 ⊆ schema 参数（文档不许登记不存在的参数）`, () => {
    const { keys } = toolBlock(name)
    const schema = new Set(keys)
    const ghost = documentedParams(toolchainRow(name).paramsCell).filter((id) => !schema.has(id))
    assert.deepEqual(ghost, [], `表格行登记了 schema 里没有的参数：${ghost.join('、')} —— 模型照着传会被未知参数闸拒收`)
  })
}

test('S3 契约对账：解析器自检 —— 能认出 4 个工具的参数块，且 web_render_timeline 含三个音频参数', () => {
  for (const name of WEB_NATIVE_TOOLS) assert.ok(toolBlock(name).keys.length > 0, name)
  const timeline = toolBlock('web_render_timeline').keys
  for (const expected of ['shotIds', 'quality', 'fps', 'outputName', 'narrationPath', 'bgmPath', 'bgmVolume']) {
    assert.ok(timeline.includes(expected), `web_render_timeline 应有参数 ${expected}，实得 ${timeline.join(',')}`)
  }
})

// ── 自相矛盾的说法不许回潮 ──

test('S3 描述与实现同口径：web_render_timeline 不再声称「只接画面」，且写明就地混音与自动校正响度', () => {
  const { description } = toolBlock('web_render_timeline')
  assert.doesNotMatch(description, /只接画面|由后续混音加|音频在后/u, '描述不许再说画面与音频分两步')
  assert.match(description, /narrationPath/u)
  assert.match(description, /bgmPath/u)
  assert.match(description, /混音/u, '给了音源就地混音是既成实现，描述必须说出来')
  assert.match(description, /−16 LUFS/u, '自动校正响度是既成实现，描述必须说出来')
})

test('S3 skill 四处不再把 web_render_timeline 说成「只做拼接、音频另加」', () => {
  for (const file of ['toolchain.md', 'toolchain-assemble.md', 'intent-card.md', 'quick-reference.md', 'web-native-authoring.md']) {
    const text = readFileSync(join(SKILL_DIR, file), 'utf8')
    assert.doesNotMatch(text, /它只做 `concat -c copy`|音频不在这一步|只接画面|由后续混音加/u, `${file} 里仍有与实现相反的说法`)
  }
})

// ── S2 接线守卫：timeline 的旧产物判定必须带上 data.json / tokens.css ──

test('2026-12-22 镜时长口径（P1 #14）：web_render_shot 描述写明已实测镜忽略显式 shotSeconds；回执走统一 helper', () => {
  const { description } = toolBlock('web_render_shot')
  assert.match(description, /核对 acceptance/u, 'CV-507：评审图只核对不重渲')
  assert.ok(!description.includes('read_image` 自查'), '旧「可 read_image 自查」不得回潮')
  assert.match(SOURCE, /shotSeconds: \{ type: 'number' as const, description: '[^']*该镜已有旁白实测时忽略显式传入/u, 'web_render_shot 的 shotSeconds 参数描述必须写已实测镜忽略显式传入')
  assert.match(SOURCE, /shotSecondsOverrideNote\(\{/u, '回执提示必须走 shotSecondsOverrideNote')
  assert.match(SOURCE, /action: '渲染'/u, 'web_render_shot 必须用「渲染」口径的提示')
  // 2026-12-22 交付时长分级接线（#12）：web_render_timeline 的 blocker 与 deliverable 同一判据
  assert.match(SOURCE, /shouldDowngradeDurationMismatch\(\{/u, 'web_render_timeline 的 deliveryBlockers 必须复用同一降级判据')
  assert.match(SOURCE, /strictDuration: deliveryStrictDuration/u, '必须把故事板 strictDuration 传给 deliverWebNativeFilm')
  assert.match(SOURCE, /Math\.abs\(delta\) > durationToleranceSec && !downgraded/u, '降级后不得再往 deliveryBlockers 里推时长断言（否则会被写进未决项）')
})

test('S2 接线：web_render_timeline 调 judgeSegmentReuse 时传入 dataMtimeMs 与 tokensMtimeMs', () => {
  const start = SOURCE.indexOf('judgeSegmentReuse({')
  assert.ok(start >= 0, '找不到 judgeSegmentReuse 的调用')
  // 调用体一直取到紧随其后的复用分支（J4 起是 `if (reuse.reuse)`）：
  // 参数里散布着 `… : { … })`，非贪婪正则会在第一个 `})` 就停。
  const end = SOURCE.indexOf('if (reuse.reuse)', start)
  assert.ok(end > start, '找不到 judgeSegmentReuse 调用的结束位置（接线形态变了？）')
  const call = SOURCE.slice(start, end)
  assert.match(call, /dataMtimeMs:/u, '只比 index.html 会把「只改文案」的镜当成现成成片复用')
  assert.match(call, /tokensMtimeMs:/u, '只比 index.html 会把「只换全局色」的镜当成现成成片复用')
})


// ── 第 1 批 P0（2026-12-24）：成片字幕一次烧（subtitles 参数 + 交付前烧入）──

test('P0 字幕一次烧：web_render_timeline 暴露 subtitles 参数，拼片/混音后对最终 filmPath 烧一次再交付', () => {
  const { keys, description } = toolBlock('web_render_timeline')
  assert.ok(keys.includes('subtitles'), `web_render_timeline 应有 subtitles 参数，实得 ${keys.join(',')}`)
  assert.match(description, /subtitles/u, '描述必须写明 subtitles 用法')
  assert.match(description, /不要另调 `subtitle_burn`|不要\*\*另调 `subtitle_burn`|字幕一次烧/u, '描述必须挡住「另调 subtitle_burn 烧整片」的回潮')
  // 接线：入参在渲染前解析校验；混音后对 filmPath 调 burnSubtitlesToFile，并把 filmPath 指向烧好的文件
  assert.match(SOURCE, /parseSubtitleCuesParam\(a\.subtitles\)/u, 'subtitles 入参必须走 parseSubtitleCuesParam（渲染前校验）')
  const burnAt = SOURCE.indexOf('burnSubtitlesToFile({')
  assert.ok(burnAt > 0, '找不到 burnSubtitlesToFile 调用')
  assert.match(SOURCE, /filmPath = burnedPath/u, '烧完必须把交付用的 filmPath 指到带字幕产物')
  assert.ok(SOURCE.indexOf('filmPath = burnedPath') > burnAt, 'filmPath 赋值应在烧录之后')
  assert.match(SOURCE.slice(burnAt, burnAt + 900), /cues: subtitleCues/u, '烧录必须用解析后的 subtitleCues')
})
