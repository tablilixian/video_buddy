/**
 * W5 成片合成去重与交付降噪（2026-12-26）。
 *
 * 守七件事：
 *  ① 内容指纹：镜片 / 音源 / 字幕 / 参数任一变化 ⇒ 指纹变；同输入稳定；
 *  ② 状态档读写（`writeFileAtomic`）+ 版本不匹配忽略；
 *  ③ F3 内容令牌：改镜页 ⇒ 新令牌；只改 outputName ⇒ 令牌不变；
 *  ④ 字幕烧录指纹缓存：同源片 + 同字幕第二次 0 次 ffmpeg；源片改了重新烧；
 *  ⑤ 成片节点去重：重复交付复用同一个 `videoRoute scope:film` 节点（不新增副本）；
 *  ⑥ 外链下载超时映射 CS-NET-013（不再裸 AbortError），且下载工具进 F4 retryTools；
 *  ⑦ 同 URL 官网视频下载缓存；`build/PROGRESS.md` 优先 + 根目录 PROGRESS.md 兼容读。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib')
const {
  computeTimelineFingerprint, computeTimelineContentToken, hashOpenIssues, readTimelineState,
  stateArtifactsExist, timelineStatePath, writeTimelineState, TIMELINE_STATE_VERSION,
} = await import(join(LIB, 'web-native/timeline-state.js'))
const { burnSubtitlesToFile } = await import(join(LIB, 'subtitle-burn.js'))
const { deliverWebNativeFilm } = await import(join(LIB, 'web-native-delivery.js'))
const { downloadExternalBytes } = await import(join(LIB, 'net-guard.js'))
const { lookupSiteVideo, rememberSiteVideo } = await import(join(LIB, 'web-native/site-download-cache.js'))
const { readDeliveryOpenIssues, appendDeliveryOpenIssues } = await import(join(LIB, 'render-anchor.js'))
const { STAGE_BUDGET_POLICY, targetKeyOf } = await import(join(LIB, 'stage-budget-policy.js'))
const { w7CheckHint } = await import(join(LIB, 'host-tools-web-native.js'))
await import(join(LIB, 'errors/catalog.js'))

const CUES = [{ start: 0, end: 1.5, zh: '你好', en: 'hello' }]

test('W5 内容指纹：同输入稳定；镜片 / 音源 / 字幕 / 参数任一变化即不同', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn-fp-'))
  try {
    const shotA = join(dir, 's1.mp4')
    const shotB = join(dir, 's2.mp4')
    const bgm = join(dir, 'bgm.mp3')
    await writeFile(shotA, 'AAAA')
    await writeFile(shotB, 'BBBB')
    await writeFile(bgm, 'MP3')
    const base = {
      shotIds: ['s1', 's2'],
      shotPaths: [shotA, shotB],
      quality: 'high',
      fps: 30,
      width: 1920,
      height: 1080,
      outputName: 'timeline-2shots.mp4',
      narrations: [],
      bgmPath: bgm,
      bgmVolume: 0.35,
      subtitleCues: CUES,
    }
    const a = await computeTimelineFingerprint(base)
    const b = await computeTimelineFingerprint({ ...base, shotIds: ['s1', 's2'] })
    assert.equal(a, b, '同输入必须得到同一指纹')

    // 镜片重渲（文件内容变化）
    await writeFile(shotA, 'AAAA-v2')
    const afterShot = await computeTimelineFingerprint(base)
    assert.notEqual(afterShot, a, '镜片变了必须换指纹')

    // 字幕变了
    const afterCues = await computeTimelineFingerprint({ ...base, subtitleCues: [{ start: 0, end: 1.5, zh: '改稿' }] })
    assert.notEqual(afterCues, afterShot, '字幕变了必须换指纹')

    // bgmVolume 变了
    const afterVol = await computeTimelineFingerprint({ ...base, bgmVolume: 0.5 })
    assert.notEqual(afterVol, afterShot, '混音比变了必须换指纹')

    // BGM 文件重合成（大小变化）
    await writeFile(bgm, 'MP3-LONGER')
    const afterBgm = await computeTimelineFingerprint(base)
    assert.notEqual(afterBgm, afterShot, '音源变了必须换指纹')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('W5 状态档：路径按成片名落盘；读写往返；版本不符/缺字段忽略', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn-state-'))
  try {
    const path = timelineStatePath(dir, 'timeline-2shots.mp4')
    assert.equal(path, join(dir, 'timeline-2shots.timeline-state.json'))
    const filmPath = join(dir, 'film.mp4')
    const deliverPath = join(dir, 'deliver', 'final.mp4')
    await writeFile(filmPath, 'FILM')
    await mkdir(join(dir, 'deliver'), { recursive: true })
    await writeFile(deliverPath, 'FINAL')
    const state = {
      version: TIMELINE_STATE_VERSION,
      fingerprint: 'abc',
      outputName: 'timeline-2shots.mp4',
      filmPath,
      deliverablePath: deliverPath,
      assetUrl: '/canvas-studio/assets/p1/x.mp4',
      assetFile: 'x.mp4',
      nodeId: 'n1',
      durationSec: 12.5,
      width: 1920,
      height: 1080,
      fps: 30,
      hasAudio: true,
      loudnessLine: '响度 -16.0 LUFS / 真峰 -2.10 dBTP',
      openIssuesHash: hashOpenIssues(null),
      summaryLines: ['**判据**：✅ ok'],
      updatedAt: 1,
    }
    await writeTimelineState(path, state)
    const read = await readTimelineState(path)
    assert.deepEqual(read, state)
    assert.equal(stateArtifactsExist(read), true)

    await writeFile(path, JSON.stringify({ version: 99, fingerprint: 'x' }))
    assert.equal(await readTimelineState(path), null, '版本不符必须忽略（旧状态档不误命中）')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('W5 hashOpenIssues：空值与空串/空白等价（PROGRESS 未填不算变动）', () => {
  assert.equal(hashOpenIssues(null), hashOpenIssues(''))
  assert.equal(hashOpenIssues('  '), hashOpenIssues(null))
  assert.notEqual(hashOpenIssues('- 一条未决'), hashOpenIssues(null))
})

test('W5 F3 内容令牌：改镜页换令牌；只改 outputName 令牌不变；targetKey 忽略 outputName', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn-token-'))
  try {
    const projectDir = join(dir, 'proj')
    const shotDir = join(projectDir, 'web-native', 'S1-Sh1')
    await mkdir(shotDir, { recursive: true })
    await writeFile(join(shotDir, 'index.html'), '<html>v1</html>')
    await writeFile(join(shotDir, 'data.json'), '{}')
    await writeFile(join(shotDir, 'tokens.css'), ':root{}')
    const args = { shotIds: ['S1-Sh1'], quality: 'high', outputName: 'a.mp4' }
    const t1 = await computeTimelineContentToken(projectDir, 'p1', args)
    assert.ok(typeof t1 === 'string' && t1.length > 0)
    const t2 = await computeTimelineContentToken(projectDir, 'p1', { ...args, outputName: 'b.mp4' })
    assert.equal(t1, t2, '令牌不含 outputName（改文件名绕不过熔断）')
    await writeFile(join(shotDir, 'index.html'), '<html>v2</html>')
    const t3 = await computeTimelineContentToken(projectDir, 'p1', args)
    assert.notEqual(t3, t1, '改过镜页 ⇒ 新令牌（重新计次）')
    assert.equal(await computeTimelineContentToken(projectDir, 'p1', { shotIds: [] }), undefined)

    // F3 base 目标键：同 shotIds 不同 outputName 同键；换镜序即换键
    assert.equal(
      targetKeyOf('web_render_timeline', { shotIds: ['a', 'b'], outputName: 'x.mp4' }),
      targetKeyOf('web_render_timeline', { shotIds: ['a', 'b'], outputName: 'y.mp4' }),
    )
    assert.notEqual(
      targetKeyOf('web_render_timeline', { shotIds: ['a', 'b'] }),
      targetKeyOf('web_render_timeline', { shotIds: ['b', 'a'] }),
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

const FAKE_FFMPEG = [
  '#!/bin/sh',
  'if [ -n "$FAKE_BURN_LOG" ]; then echo call >> "$FAKE_BURN_LOG"; fi',
  'HAS_Y=0; LAST=""',
  'for arg in "$@"; do',
  '  if [ "$arg" = "-y" ]; then HAS_Y=1; fi',
  '  LAST="$arg"',
  'done',
  'if [ "$HAS_Y" = "1" ]; then',
  '  printf "OUTMP4" > "$LAST"',
  '  exit 0',
  'fi',
  'echo "  Duration: 00:00:05.00, start: 0.000000, bitrate: 100 kb/s" >&2',
  'echo "  Stream #0:0: Video: h264, yuv420p, 480x864, 30 fps" >&2',
  'exit 1',
].join('\n')

test('W5 字幕烧录缓存：同源片同字幕第二次命中（0 次 ffmpeg）；源片改了重新烧', { skip: process.platform === 'win32' && 'sh 脚本' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn-burn-'))
  try {
    const ffmpeg = join(dir, 'fake-ffmpeg.sh')
    await writeFile(ffmpeg, FAKE_FFMPEG)
    await chmod(ffmpeg, 0o755)
    const log = join(dir, 'calls.log')
    process.env.FAKE_BURN_LOG = log
    const input = join(dir, 'in.mp4')
    const output = join(dir, 'out-sub.mp4')
    await writeFile(input, 'SRC-V1')
    const first = await burnSubtitlesToFile({
      inputPath: input, outputPath: output, cues: CUES, ffmpegPath: ffmpeg,
      width: 480, height: 864, durationSeconds: 5,
    })
    assert.equal(first.cached, undefined)
    assert.equal(existsSync(`${output}.burn-cache.json`), true, '首次烧录必须落 sidecar 缓存')
    const callsAfterFirst = readFileSync(log, 'utf8').trim().split('\n').length

    const second = await burnSubtitlesToFile({
      inputPath: input, outputPath: output, cues: CUES, ffmpegPath: ffmpeg,
      width: 480, height: 864, durationSeconds: 5,
    })
    assert.equal(second.cached, true, '同源片 + 同字幕 + 同画幅必须命中缓存')
    assert.equal(second.cueCount, 2)
    assert.equal(second.duration, first.duration)
    const callsAfterSecond = readFileSync(log, 'utf8').trim().split('\n').length
    assert.equal(callsAfterSecond, callsAfterFirst, '命中缓存不得再跑 ffmpeg')

    // 源片变化 ⇒ 缓存失效重新烧
    await writeFile(input, 'SRC-V2-LONGER')
    const third = await burnSubtitlesToFile({
      inputPath: input, outputPath: output, cues: CUES, ffmpegPath: ffmpeg,
      width: 480, height: 864, durationSeconds: 5,
    })
    assert.notEqual(third.cached, true, '源片变了必须重新烧')
    assert.ok(readFileSync(log, 'utf8').trim().split('\n').length > callsAfterSecond)
  } finally {
    delete process.env.FAKE_BURN_LOG
    await rm(dir, { recursive: true, force: true })
  }
})

test('W5 成片节点去重：重复交付复用同一个 film 节点，不新增副本', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wn-dedupe-'))
  try {
    const filmPath = join(dir, 'timeline-2shots.mp4')
    writeFileSync(filmPath, 'fake-mp4-bytes', 'utf8')
    let nodes = []
    const registry = {
      list: async () => [{ id: 'p1', name: 'proj', dir }],
      projectDir: () => dir,
      assetsDir: () => join(dir, 'assets'),
      getProject: async () => ({ id: 'p1', plan: {} }),
      readCanvas: async () => ({ nodes }),
      mutateCanvasNodes: async (_projectId, mutate) => { nodes = mutate(nodes) },
      appendCanvasNode: async (_projectId, node) => { nodes = [...nodes, node] },
    }
    const input = {
      registry,
      projectId: 'p1',
      filmPath,
      durationSec: 5,
      width: 1080,
      height: 1920,
      fps: 30,
      hasAudio: false,
      targetDurationSec: 5,
      openIssues: null,
    }
    const first = await deliverWebNativeFilm(input)
    assert.notEqual(first.result, null, first.lines.join(' / '))
    assert.equal(nodes.length, 1, '首次交付建 1 个成片节点')
    assert.deepEqual(nodes[0].videoRoute, { route: 'web-native', scope: 'film' })

    const second = await deliverWebNativeFilm(input)
    assert.notEqual(second.result, null, second.lines.join(' / '))
    assert.equal(nodes.length, 1, '第二次交付必须复用现有成片节点，不得新增')
    assert.equal(second.nodeId, first.nodeId)
    assert.match(second.lines.join('\n'), /复用现有成片节点|已复用现有成片节点/u)

    // card-only：existingDelivery 复用资产与节点，不再新增节点
    const before = nodes.length
    const cardOnly = await deliverWebNativeFilm({
      ...input,
      openIssues: '- 手动写的未决',
      existingDelivery: { url: first.url, assetFile: first.assetFile, nodeId: first.nodeId },
    })
    assert.notEqual(cardOnly.result, null, cardOnly.lines.join(' / '))
    assert.equal(nodes.length, before, 'card-only 刷新不得新增节点')
    assert.equal(cardOnly.nodeId, first.nodeId)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('W5 外链下载超时：映射 CS-NET-013（不裸抛 AbortError），且下载工具进 F4 retryTools', async () => {
  // AbortSignal.timeout 的定时器是 unref 的：挂一个 keep-alive 让事件循环等得到超时。
  const keepAlive = setInterval(() => {}, 1000)
  try {
    const fetchImpl = (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')))
    })
    const error = await downloadExternalBytes('https://example.com/a.mp4', undefined, {
      maxBytes: 1024, timeoutMs: 20, label: '站点视频下载', fetchImpl,
    }).then(() => null, (cause) => cause)
    assert.ok(error, '超时必须抛错')
    assert.equal(error.code, 'CS-NET-013')
    assert.match(error.message, /站点视频下载/u)
    assert.match(error.message, /超时/u)

    // 调用方主动 abort 不冒充超时
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 5)
    const aborted = await downloadExternalBytes('https://example.com/a.mp4', controller.signal, {
      maxBytes: 1024, timeoutMs: 5000, label: '站点视频下载', fetchImpl,
    }).then(() => null, (cause) => cause)
    assert.ok(aborted)
    assert.notEqual(aborted.code, 'CS-NET-013', '用户取消不能报成下载超时')

    assert.ok(STAGE_BUDGET_POLICY.fuse.retryTools.includes('download_site_video'))
    assert.ok(STAGE_BUDGET_POLICY.fuse.retryTools.includes('download_image'))
  } finally {
    clearInterval(keepAlive)
  }
})

test('W5 同 URL 官网视频缓存：记下后命中；本地文件被删视为未命中', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn-sitecache-'))
  try {
    const localPath = join(dir, 'assets', 'v.mp4')
    await mkdir(join(dir, 'assets'), { recursive: true })
    await writeFile(localPath, 'MP4')
    const entry = {
      url: 'https://example.com/a.mp4',
      nodeId: 'n1',
      localPath,
      assetUrl: '/canvas-studio/assets/p1/v.mp4',
      bytes: 3,
      durationSec: 5,
      title: '官网视频',
      cachedAt: 1,
    }
    await rememberSiteVideo(dir, entry)
    assert.deepEqual(await lookupSiteVideo(dir, entry.url), entry)
    assert.equal(await lookupSiteVideo(dir, 'https://example.com/other.mp4'), null)
    await rm(localPath)
    assert.equal(await lookupSiteVideo(dir, entry.url), null, '本地文件不在 ⇒ 未命中（回落重新下载）')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('W5 接线守卫：timeline 内容指纹 / force / card-only / W6 并入 / F3 令牌 / 下载超时均已接线', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const host = readFileSync(join(root, 'src/host-tools-web-native.ts'), 'utf8')
  const timelineSlice = host.slice(host.indexOf("name: 'web_render_timeline'"))
  assert.match(timelineSlice, /force: \{\s*\n\s*type: 'boolean'/u, 'web_render_timeline 必须暴露 force 参数')
  assert.match(timelineSlice, /readTimelineState\(statePath\)/u, '必须先读状态档做 no-op 判据')
  assert.match(timelineSlice, /computeTimelineFingerprint\(fingerprintInput\)/u, '前置指纹必须算')
  assert.match(timelineSlice, /timelineNoOpReceipt\(prior, projectDir\)/u, '命中必须 0 耗时返回')
  assert.match(timelineSlice, /existingDelivery: \{ url: prior\.assetUrl/u, '仅 PROGRESS 变化必须走 card-only 刷新')
  assert.match(timelineSlice, /writeTimelineState\(statePath/u, '交付成功后必须落状态档')
  assert.match(timelineSlice, /无需再调 `media_probe`/u, 'W6 并入：回执必须写明无需再 media_probe')
  assert.match(timelineSlice, /const force = a\.force === true/u, 'force 必须解析为布尔')

  const index = readFileSync(join(root, 'src/index.ts'), 'utf8')
  assert.match(index, /computeTimelineContentToken\(/u, 'index.ts 必须给 timeline 注入 F3 内容令牌')
  const policy = readFileSync(join(root, 'src/bash-command-policy.ts'), 'utf8')
  assert.match(policy, /exec\.name === 'web_render_timeline'/u, 'pre-execute 必须对 timeline 计算内容令牌')
  const burn = readFileSync(join(root, 'src/subtitle-burn.ts'), 'utf8')
  assert.match(burn, /burn-cache\.json/u, '字幕烧录必须落指纹缓存 sidecar')
  const site = readFileSync(join(root, 'src/host-tools-site-resources.ts'), 'utf8')
  assert.match(site, /lookupSiteVideo\(projectDir, url\)/u, 'download_site_video 必须先查同 URL 缓存')
  assert.match(site, /rememberSiteVideo\(projectDir/u, '成功下载必须记缓存')
  const net = readFileSync(join(root, 'src/net-guard.ts'), 'utf8')
  assert.match(net, /throwError\('CS-NET-013'/u, '下载超时必须映射 CS-NET-013')
})

test('W5 PROGRESS 路径：build/PROGRESS.md 优先，根目录 PROGRESS.md 兼容读；自动写入落 build/', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn-progress-'))
  try {
    await writeFile(join(dir, 'PROGRESS.md'), '# 进度锚\n\n## 已知未决\n- 根目录未决\n')
    assert.equal(readDeliveryOpenIssues(dir), '- 根目录未决')
    await mkdir(join(dir, 'build'), { recursive: true })
    await writeFile(join(dir, 'build', 'PROGRESS.md'), '# 进度锚\n\n## 已知未决\n- 构建目录未决\n')
    assert.equal(readDeliveryOpenIssues(dir), '- 构建目录未决', 'build/PROGRESS.md 优先')

    // 只有根目录文件时自动写入：落 build/PROGRESS.md，且不覆盖根目录已写内容
    const dir2 = await mkdtemp(join(tmpdir(), 'wn-progress2-'))
    try {
      await writeFile(join(dir2, 'PROGRESS.md'), '# 进度锚\n\n## 已知未决\n- 根目录未决\n')
      const written = appendDeliveryOpenIssues(dir2, ['新 blocker'])
      assert.equal(written.ok, true)
      assert.match(written.path, /build[\\/]PROGRESS\.md$/u)
      const merged = readFileSync(written.path, 'utf8')
      assert.match(merged, /根目录未决/u, '根目录已写内容必须保留')
      assert.match(merged, /新 blocker/u)
    } finally {
      await rm(dir2, { recursive: true, force: true })
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('W0–W7 收尾 P1：W5 回执带 W7 提示、交付卡未决项口径指向 build/PROGRESS.md 并说明「无」', async () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const host = readFileSync(join(root, 'src/host-tools-web-native.ts'), 'utf8')
  const timelineSlice = host.slice(host.indexOf("name: 'web_render_timeline'"))
  assert.match(host, /export function w7CheckHint\(/u, '必须导出 w7CheckHint 便于断言')
  assert.match(host, /w7CheckHint\(projectDir\)/u, 'no-op 回执也要带 W7 提示')
  assert.ok((timelineSlice.match(/w7CheckHint\(projectDir\)/gu) ?? []).length >= 2, '正常交付 / card-only 回执都要带 W7 提示')
  const hint = w7CheckHint('/tmp/proj')
  assert.match(hint, /code-video-check\.mjs/u, 'W7 提示必须给出 CLI 路径')
  assert.match(hint, /--strip/u, 'W7 提示必须带 --strip 出拼条')
  assert.match(hint, /"\/tmp\/proj"/u, 'W7 提示要带项目目录，模型可直接复制执行')

  const deliverable = readFileSync(join(root, 'src/deliverable.ts'), 'utf8')
  assert.match(deliverable, /把未决项写进 `build\/PROGRESS\.md`「已知未决」再交付/u, '未决项口径必须指向 build/PROGRESS.md')
  assert.match(deliverable, /确实没有未决项就写「无」/u, '必须说明没有未决项时写「无」')
})
