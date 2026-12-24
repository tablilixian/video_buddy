/**
 * 2026-12-16（R3/R4）web-native 素材嵌入链路测试：
 * - `web-native/attach-asset.ts`：路径/文件名归一、图片复制、视频 copy/poster/frames；
 * - `host-tools-web-media.ts`：魔数判图（download_image 的落盘前校验）；
 * - WN-09：`<video>` 必须 muted（缺 muted 判 error，带 muted 仍 warning）；
 * - seek runtime：`hasVideo` 分支产出可求值脚本、默认参数输出不含 video 分支；
 * - 指纹：镜目录 `assets/**` 变更必须换指纹（含 newestAssetMtimeMs）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import '../lib/errors/catalog.js'
import { attachShotAsset, assertPathInProject, assetFileFromProjectUrl, framesLimitGuidance, normalizeAssetTargetName } from '../lib/web-native/attach-asset.js'
import { detectImageExt } from '../lib/host-tools-web-media.js'
import { seekRuntimeScript } from '../lib/web-native/render-seek.js'
import { injectSeekRuntime, hasVideoScene, hasSeekRuntime } from '../lib/web-native/inject-runtime.js'
import { computeRenderFingerprint, newestAssetMtimeMs } from '../lib/web-native/source-fingerprint.js'
import { preflightFile } from '../lib/web-native/preflight.js'
import { resolveFfmpegPath, runFfmpeg } from '../lib/ffmpeg-run.js'

const PARAMS = { shotId: 'S1-Sh1', quality: 'high', fps: 30, shotSeconds: 4, canvas: { width: 1920, height: 1080 } }

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'wn-assets-'))
  const projectDir = join(dir, 'proj')
  const projectId = 'p-1'
  const assetsDir = join(projectDir, 'assets')
  await mkdir(assetsDir, { recursive: true })
  await mkdir(join(projectDir, 'web-native', 'S1-Sh1'), { recursive: true })
  return { dir, projectDir, projectId, assetsDir, shotDir: join(projectDir, 'web-native', 'S1-Sh1') }
}

test('R4 目标名归一：只允许白名单，自动补扩展名，扩展名不一致拒收', () => {
  assert.equal(normalizeAssetTargetName(undefined, '.PNG', 'photo'), 'photo.png')
  assert.equal(normalizeAssetTargetName('hero', '.jpg', 'x'), 'hero.jpg')
  assert.equal(normalizeAssetTargetName('hero.png', '.png', 'x'), 'hero.png')
  assert.throws(() => normalizeAssetTargetName('../evil.png', '.png', 'x'), /name 非法/)
  assert.throws(() => normalizeAssetTargetName('.hidden.png', '.png', 'x'), /name 非法/)
  assert.throws(() => normalizeAssetTargetName('hero.mp4', '.png', 'x'), /扩展名/)
})

test('R4 来源校验：项目内路径放行、项目外拒收；跨项目资产 URL 拒收', () => {
  const root = '/tmp/proj-a'
  assert.equal(assertPathInProject(root, '/tmp/proj-a/assets/a.png'), '/tmp/proj-a/assets/a.png')
  assert.throws(() => assertPathInProject(root, '/tmp/proj-b/assets/a.png'), /不在当前项目目录内/)
  assert.throws(() => assertPathInProject(root, '/etc/passwd'), /不在当前项目目录内/)
  assert.equal(assetFileFromProjectUrl('/canvas-studio/assets/p-1/abc.png', 'p-1'), 'abc.png')
  assert.throws(() => assetFileFromProjectUrl('/canvas-studio/assets/p-2/abc.png', 'p-1'), /其它项目/)
  assert.equal(assetFileFromProjectUrl('https://example.com/a.png', 'p-1'), null)
})

test('R3 魔数判图：png / jpg / webp / gif / bmp 识别，未知/SVG 拒收', () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  const jpg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])
  const gif = new TextEncoder().encode('GIF89a......')
  const webp = new TextEncoder().encode('RIFF0000WEBPVP8 ')
  const bmp = new TextEncoder().encode('BM0000000000')
  const html = new TextEncoder().encode('<html><body>not image</body></html>')
  assert.equal(detectImageExt(png), 'png')
  assert.equal(detectImageExt(jpg), 'jpg')
  assert.equal(detectImageExt(gif), 'gif')
  assert.equal(detectImageExt(webp), 'webp')
  assert.equal(detectImageExt(bmp), 'bmp')
  assert.equal(detectImageExt(html), null)
  assert.equal(detectImageExt(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null)
})

test('R4 图片搬运：资产复制进镜目录 assets/ 并返回相对引用', async () => {
  const { projectDir, projectId, assetsDir, shotDir } = await fixture()
  const src = join(assetsDir, 'ref.png')
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  await writeFile(src, png)
  const out = await attachShotAsset({ projectDir, projectId, shotId: 'S1-Sh1', sourcePath: src, sourceLabel: 'ref.png', name: 'hero' })
  assert.equal(out.relativePath, './assets/hero.png')
  assert.equal(out.kind, 'image')
  assert.equal(out.mode, 'image')
  assert.equal(out.bytes, png.length)
  assert.ok(existsSync(join(shotDir, 'assets', 'hero.png')))
  assert.match(out.note, /<img src="\.\/assets\/hero\.png">/u)
  // 音频拒收（WN-09：页面音频进不了成片）
  const mp3 = join(assetsDir, 'voice.mp3')
  await writeFile(mp3, Buffer.from('ID3.....'))
  await assert.rejects(
    attachShotAsset({ projectDir, projectId, shotId: 'S1-Sh1', sourcePath: mp3 }),
    /音频不能放进镜页/u,
  )
})

test('R4 视频搬运：copy 去音轨 / poster 抽帧 / frames 帧序列（真 ffmpeg）', async () => {
  const { projectDir, projectId, assetsDir, shotDir } = await fixture()
  const clip = join(assetsDir, 'clip.mp4')
  const ffmpeg = resolveFfmpegPath()
  const made = await runFfmpeg(ffmpeg, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10:duration=0.8',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.8',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    clip,
  ], 60_000)
  assert.equal(made.code, 0, `素材生成失败：${made.stderr.slice(-200)}`)

  const copied = await attachShotAsset({
    projectDir, projectId, shotId: 'S1-Sh1', sourcePath: clip, name: 'intro', videoMode: 'copy',
  })
  assert.equal(copied.relativePath, './assets/intro.mp4')
  assert.equal(copied.kind, 'video')
  const probeOut = await runFfmpeg(ffmpeg, ['-i', join(shotDir, 'assets', 'intro.mp4')], 30_000)
  assert.doesNotMatch(probeOut.stderr, /Audio:/u, 'copy 模式必须 -an 去音轨（成片音轨只来自 mux）')
  assert.match(copied.note, /muted/u)

  const poster = await attachShotAsset({
    projectDir, projectId, shotId: 'S1-Sh1', sourcePath: clip, videoMode: 'poster', atSec: 0.2, width: 80,
  })
  assert.equal(poster.kind, 'image')
  assert.equal(poster.mode, 'poster')
  assert.match(poster.relativePath, /^\.\/assets\/.+\.jpg$/u)
  assert.ok(existsSync(poster.absolutePath))
  const posterBytes = await readFile(poster.absolutePath)
  assert.ok(posterBytes.length > 2 && posterBytes[0] === 0xff && posterBytes[1] === 0xd8, 'poster 应产出合法 JPEG')

  const frames = await attachShotAsset({
    projectDir, projectId, shotId: 'S1-Sh1', sourcePath: clip, videoMode: 'frames', frameFps: 5, maxFrames: 20,
  })
  assert.equal(frames.mode, 'frames')
  assert.ok((frames.frameCount ?? 0) >= 2)
  assert.match(frames.framePattern ?? '', /f_%04d\.jpg$/u)
  const firstFrame = join(shotDir, frames.relativePath.replace(/^\.\//u, '').replace(/f_\d{4}\.jpg$/u, 'f_0001.jpg'))
  assert.ok(existsSync(firstFrame), `帧序列首帧应存在：${firstFrame}`)

  // 帧序列超上限必须拒收而不是静默截断；提示按实测时长给可行解，不再硬编码「降 frameFps（如 8）」
  await assert.rejects(
    attachShotAsset({ projectDir, projectId, shotId: 'S1-Sh1', sourcePath: clip, videoMode: 'frames', frameFps: 30, maxFrames: 3 }),
    (err) => {
      const msg = String(err?.message ?? err)
      assert.match(msg, /帧序列超上限/u)
      assert.match(msg, /需 \d+ 帧 > maxFrames 3 帧/u)
      assert.match(msg, /maxFrames ≥ \d+/u)
      assert.match(msg, /videoMode="copy"/u)
      assert.doesNotMatch(msg, /降 frameFps（如 8）/u)
      return true
    },
  )
  // frames 模式收到 atSec 必须拒收，不再静默忽略
  await assert.rejects(
    attachShotAsset({ projectDir, projectId, shotId: 'S1-Sh1', sourcePath: clip, videoMode: 'frames', frameFps: 5, maxFrames: 20, atSec: 0.2 }),
    /frames 模式不支持 atSec/u,
  )
  assert.match(poster.note, /videoMode="copy"/u)
  assert.doesNotMatch(poster.note, /改用 videoMode="frames"/u)
})

test('R4 frames 超上限提示按实测时长算可行解：降 fps 无解时不再给假建议', () => {
  // 真机 12-23 4 连败的原参数：26.7s × 8fps > 12、26.7s × 6fps > 10，降 fps 数学上无解
  const impossible = framesLimitGuidance(26.7, 8, 12)
  assert.match(impossible, /需 214 帧 > maxFrames 12 帧/u)
  assert.match(impossible, /降 frameFps 也无解/u)
  assert.match(impossible, /maxFrames ≥ 214/u)
  assert.match(impossible, /videoMode="copy"/u)
  assert.doesNotMatch(impossible, /降 frameFps（如 8）/u)
  assert.match(framesLimitGuidance(26.7, 6, 10), /降 frameFps 也无解/u)

  // 存在可行 fps 时给出具体上界，且上界严格满足 ceil(duration * fps) <= maxFrames
  const feasible = framesLimitGuidance(74.4, 24, 1200)
  assert.match(feasible, /frameFps ≤ 16/u)
  assert.match(feasible, /maxFrames ≥ 1786/u)
  assert.ok(Math.ceil(74.4 * 16) <= 1200)
  assert.ok(Math.ceil(74.4 * 17) > 1200)
  assert.match(framesLimitGuidance(3, 8, 12), /frameFps ≤ 4/u)
  assert.ok(Math.ceil(3 * 4) <= 12)
  assert.ok(Math.ceil(3 * 5) > 12)
})

test('R4 WN-09：<video> 缺 muted 判 error；带 muted 仍是 warning（合法画面素材）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn09-muted-'))
  const page = join(dir, 'page.html')
  await writeFile(page, `<!DOCTYPE html><html><body data-canvas="1920x1080">
    <video src="./clip.mp4"></video></body></html>`)
  await writeFile(join(dir, 'clip.mp4'), 'placeholder')
  const bad = await preflightFile(page, { shotSeconds: 4, canvas: { width: 1920, height: 1080 }, fps: 30 })
  const badRule = bad.results.find((entry) => entry.id === 'WN-09')
  assert.equal(badRule?.ok, false)
  assert.equal(badRule?.severity, 'error')
  assert.match(badRule?.detail ?? '', /muted/u)
  assert.equal(bad.ok, false, '缺 muted 必须挡渲染')

  const goodPage = join(dir, 'good.html')
  await writeFile(goodPage, `<!DOCTYPE html><html><body data-canvas="1920x1080">
    <video src="./clip.mp4" muted playsinline preload="auto"></video></body></html>`)
  const good = await preflightFile(goodPage, { shotSeconds: 4, canvas: { width: 1920, height: 1080 }, fps: 30 })
  const goodRule = good.results.find((entry) => entry.id === 'WN-09')
  assert.equal(goodRule?.ok, false)
  assert.equal(goodRule?.severity, 'warning')
  assert.equal(good.ok, true, '带 muted 的 <video> 是合法画面素材')
})

test('R4 seek runtime：hasVideo 分支可求值且含 seekVideos；缺省输出与历史一致不含 video 分支', () => {
  const plain = seekRuntimeScript('shot-01')
  assert.ok(!plain.includes('seekVideos'), '缺省（无 video）不得带 video 分支（既有镜零回归）')
  assert.equal(plain, seekRuntimeScript('shot-01', false, false))
  const withVideo = seekRuntimeScript('shot-01', false, true)
  assert.match(withVideo, /seekVideos/u)
  assert.match(withVideo, /videoSeeked/u)
  assert.doesNotMatch(withVideo, /requestVideoFrameCallback/u, '不得逐视频等 rVFC：隐藏窗口里会 500ms 超时（实测 575ms/帧 → 50ms/帧）')
  assert.match(withVideo, /data-wn-start/u, 'video 分支必须支持片段参数（start/end/delay）')
  assert.match(withVideo, /data-wn-end/u)
  assert.match(withVideo, /data-wn-delay/u)
  assert.match(withVideo, /videoTargetOf/u)
  assert.doesNotThrow(() => new Function(withVideo), 'video 分支脚本必须可直接求值')

  const html = '<!DOCTYPE html><html><body><video src="./assets/a.mp4" muted></video></body></html>'
  assert.equal(hasVideoScene(html), true)
  assert.equal(hasVideoScene('<html><body><p>hi</p></body></html>'), false)
  const out = injectSeekRuntime(html, 'S1-Sh1')
  assert.ok(hasSeekRuntime(out))
  assert.match(out, /seekVideos/u)
})

test('R4 指纹：镜目录 assets/** 变更必须换指纹；newestAssetMtimeMs 读最新素材时间', async () => {
  const { projectDir, projectId, shotDir, assetsDir } = await fixture()
  const paths = {
    dir: shotDir,
    htmlPath: join(shotDir, 'index.html'),
    dataPath: join(shotDir, 'data.json'),
    tokensPath: join(shotDir, 'tokens.css'),
  }
  await writeFile(paths.htmlPath, '<html>body</html>', 'utf8')
  await writeFile(paths.dataPath, '{"x":1}', 'utf8')
  await writeFile(paths.tokensPath, '--wn-color-bg:#000', 'utf8')
  const base = await computeRenderFingerprint(paths, PARAMS)
  assert.ok(base !== null)

  const src = join(assetsDir, 'ref.png')
  await writeFile(src, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]))
  await attachShotAsset({ projectDir, projectId, shotId: 'S1-Sh1', sourcePath: src, name: 'hero' })
  const withAsset = await computeRenderFingerprint(paths, PARAMS)
  assert.notEqual(withAsset, base, '新增素材必须换指纹')
  const assetPath = join(shotDir, 'assets', 'hero.png')
  await writeFile(assetPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9, 9]))
  const changedAsset = await computeRenderFingerprint(paths, PARAMS)
  assert.notEqual(changedAsset, withAsset, '素材内容变更必须换指纹')

  const past = new Date(2020, 0, 1)
  await utimes(assetPath, past, past)
  const mtime = await newestAssetMtimeMs(shotDir)
  assert.ok(mtime !== undefined && mtime <= past.getTime() + 2000)
})
