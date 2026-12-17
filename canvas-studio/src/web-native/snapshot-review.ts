/**
 * 移植署名 · HyperFrames（https://github.com/heygen-com/hyperframes，Apache-2.0）
 * 上游路径：packages/cli/src/commands/snapshotReview.ts
 * 上游 commit：740b389（v0.10.4）
 * 本文件为定向移植/同构改写，非逐字节复制；对账见
 * docs/plans/HTML原生渲染路线-需求文档-20261201.md §13-E。
 */
/**
 * 抽帧质量评审（CV-500 · T-33 / 需求 §5.4）。
 *
 * ## 它补的是哪一块
 *
 * WN 九条全是「能不能渲」。第 9 条之后页面仍然可能是**过闸但难看**的：入场没落定就切走、
 * 半透明残影叠在字幕上、接缝处闪一下 —— 这些机器判不了（§5.4：ML 的阈值依赖轨道语义，
 * HTML 没有轨道概念，不可平移）。所以这里不做自动打分，只做**把 20 多帧拼成一张图**：
 * 人眼一次扫完，比逐帧拖进度条快一个数量级。
 *
 * ## 采什么（照 §5.4 的表）
 *
 * | 抽样点 | 数量 | 看什么 |
 * |---|---|---|
 * | 每 `data-beat` 后 0.3s | 1 帧 / beat | 入场是否落定、有无残影 |
 * | 每个切点前后 | 5 帧 / 切点（-0.2 / -0.1 / 0 / +0.1 / +0.2s） | 接缝闪、重复元素、跳变 |
 * | 全片均匀 | 5 帧 | 整体构图与留白 |
 *
 * ## 三个必须说清的取舍
 *
 * 1. **镜内没有「切点」**：web-native 的切点是**镜与镜之间**的事（一支片 = N 个镜页）。
 *    所以这里的切点取**本镜的入点与出点**（0s / 片尾），正好对应「上一镜切进来」
 *    与「切到下一镜去」两处最容易闪的地方。
 * 2. **`data-beat` 只给序号，不给时刻**：拍点时刻优先用调用方传的 `beatTimes`；
 *    没传就**按拍数等分**。宁可近似也不要为了让抽样「精确」去猜 CSS 动画延迟 ——
 *    猜错的表现是抽到空镜，比抽偏 0.4s 更坏。这条已记在 D-24。
 * 3. **上限 25 格**（5×5）：手机上一屏能扫完是这张图的全部意义。超了按
 *    拍点 → 切点 → 均匀 的优先级丢，先丢均匀。
 */

import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { throwError } from '../error-system.js'
import { resolveFfmpegPath, runFfmpeg } from '../ffmpeg-run.js'

/** 单镜拼版图格数上限（5×5）。 */
export const MAX_REVIEW_CELLS = 25
/** 每格宽度（px）——「手机竖屏口径」。 */
export const CELL_WIDTH_PX = 360
/** 网格列数。 */
export const GRID_COLUMNS = 5
/**
 * 大格评审图（CV-502 · N4 / Q3）：2×2 @960px。
 *
 * 369px 的单格看不出齿轮是否啮合、几何是否成立（真机 T6 S40：拼版图缩到 1848px 宽，
 * 单格仅 369px，细节看不清）。两张图分工：小图手机一屏扫接缝，大图看原分辨率关键区。
 */
export const LARGE_CELL_WIDTH_PX = 960
export const LARGE_COLUMNS = 2
export const LARGE_ROWS = 2
export const LARGE_SAMPLES = LARGE_COLUMNS * LARGE_ROWS
/** 拍点后多久取帧：入场动画落定所需的最小余量。 */
export const BEAT_OFFSET_SEC = 0.3
/** 切点前后的取帧偏移（秒）。 */
export const CUT_OFFSETS_SEC = [-0.2, -0.1, 0, 0.1, 0.2] as const
/** 全片均匀抽几帧。 */
export const UNIFORM_SAMPLES = 5
/** 去重精度：10ms 内视为同一帧（30fps 下一帧 33ms，不会误合并）。 */
const DEDUPE_GRID = 100

export type SampleReason = 'beat' | 'cut' | 'uniform'

export interface SnapshotSample {
  /** 取样时刻（秒，保留 3 位）。 */
  readonly timeSec: number
  readonly reason: SampleReason
  /** 人可读来源（「拍点 2 后 0.3s」/「入点 +0.1s」/「均匀 3/5」）。 */
  readonly note: string
}

export interface SnapshotPlanInput {
  readonly durationSec: number
  /** 页面里的拍数（`data-beat` 去重后的个数）。0 = 没打拍点。 */
  readonly beatCount?: number
  /** 拍点起始时刻（秒）。给了就用它，不再等分。 */
  readonly beatTimes?: readonly number[]
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * 采样计划（纯函数）。
 *
 * 顺序即优先级：拍点 → 切点 → 均匀；超上限时从尾部丢。
 * 输出**按时刻升序**（拼版图从上到下、从左到右就是时间顺序，人眼才好顺着看）。
 */
export function planSnapshotSamples(input: SnapshotPlanInput): SnapshotSample[] {
  const durationSec = input.durationSec
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    // 复用 CS-WEB-004（时间轴入参非法）：为一条内部入参校验新增错误码会涨 `catalog.ts#SPECS`
    // 的棘轮（只准减不准增），而语义完全被它覆盖 —— 镜时长本来就是时间轴入参。
    throwError('CS-WEB-004', {
      detail: `抽帧评审需要正的镜时长，收到 ${String(durationSec)}`,
    })
  }
  const clamp = (t: number): number => Math.min(Math.max(t, 0), Math.max(durationSec - 0.001, 0))

  const beatStarts = beatTimesOf(input, durationSec)
  const candidates: SnapshotSample[] = []

  for (const [index, start] of beatStarts.entries()) {
    candidates.push({
      timeSec: clamp(start + BEAT_OFFSET_SEC),
      reason: 'beat',
      note: `拍点 ${String(index + 1)}（${round3(start)}s）后 ${String(BEAT_OFFSET_SEC)}s`,
    })
  }

  // 切点 = 本镜入点 / 出点（镜与镜之间才叫切点，见文件头取舍 1）。
  for (const [edge, label] of [[0, '入点'], [durationSec, '出点']] as const) {
    for (const offset of CUT_OFFSETS_SEC) {
      candidates.push({
        timeSec: clamp(edge + offset),
        reason: 'cut',
        note: `${label} ${offset >= 0 ? '+' : ''}${offset.toFixed(1)}s`,
      })
    }
  }

  for (let i = 0; i < UNIFORM_SAMPLES; i += 1) {
    // 均匀点取段中点附近，避开与首尾切点完全重合（重合也照样去重，这里只是少浪费格子）。
    const t = (durationSec * (i + 0.5)) / UNIFORM_SAMPLES
    candidates.push({ timeSec: clamp(t), reason: 'uniform', note: `均匀 ${String(i + 1)}/${String(UNIFORM_SAMPLES)}` })
  }

  const seen = new Set<number>()
  const picked: SnapshotSample[] = []
  for (const sample of candidates) {
    if (picked.length >= MAX_REVIEW_CELLS) break
    const key = Math.round(sample.timeSec * DEDUPE_GRID)
    if (seen.has(key)) continue
    seen.add(key)
    picked.push({ ...sample, timeSec: round3(sample.timeSec) })
  }
  return picked.sort((a, b) => a.timeSec - b.timeSec)
}

/** 拍点起始时刻：优先用调用方给的，否则按拍数等分（取舍 2）。 */
function beatTimesOf(input: SnapshotPlanInput, durationSec: number): number[] {
  if (input.beatTimes !== undefined) {
    const valid = input.beatTimes.filter((t) => Number.isFinite(t) && t >= 0 && t < durationSec)
    return valid.map(round3)
  }
  const count = input.beatCount ?? 0
  if (!Number.isInteger(count) || count <= 0) return []
  return Array.from({ length: count }, (_, i) => round3((durationSec * i) / count))
}

/** 网格形状：列固定 5，行按需，最多 5（= 25 格）。 */
export function gridShape(count: number): { columns: number; rows: number } {
  if (!Number.isInteger(count) || count <= 0) return { columns: GRID_COLUMNS, rows: 1 }
  const capped = Math.min(count, MAX_REVIEW_CELLS)
  return { columns: GRID_COLUMNS, rows: Math.ceil(capped / GRID_COLUMNS) }
}

/**
 * 大格图取哪 4 帧：从已排好的样本里等距挑（首、1/3、2/3、末）——
 * 覆盖开场 / 中段 / 结尾，又不重新抽帧（复用主图抽出来的文件）。
 */
export function pickLargeSampleIndices(count: number): number[] {
  if (count <= 0) return []
  if (count <= LARGE_SAMPLES) return Array.from({ length: count }, (_, index) => index)
  const picks = [
    0,
    Math.round((count - 1) / 3),
    Math.round(((count - 1) * 2) / 3),
    count - 1,
  ]
  return [...new Set(picks)]
}

/**
 * 单帧抽取 argv：`-ss` 放 `-i` 前（快，且现代 ffmpeg 会解码到目标帧）。
 *
 * **显式 `-c:v mjpeg`，不依赖扩展名自动选编码器**：随包 ffmpeg 没编入 PNG 编码器
 * （无 zlib），旧实现写 `.png` 时自动选 `png` 编码器会直接 exit 1，导致真机
 * 14/14 镜抽帧评审全失败。输出统一 JPEG（`.jpg`），mjpeg 是随包构建的必备编码器。
 */
export function extractFrameArgs(sourcePath: string, timeSec: number, outPath: string): string[] {
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-ss', timeSec.toFixed(3),
    '-i', sourcePath,
    '-frames:v', '1',
    '-c:v', 'mjpeg', '-q:v', '2',
    outPath,
  ]
}

/** 拼版图 argv：JPEG 图片序列 → `tile` 网格 → 单张 JPEG。`cellWidth` 缺省 360（大格图传 960）。 */
export function montageArgs(
  framePattern: string,
  outPath: string,
  shape: { columns: number; rows: number },
  cellWidth: number = CELL_WIDTH_PX,
): string[] {
  const filter = [
    `scale=${String(cellWidth)}:-2`,
    'setsar=1',
    `tile=${String(shape.columns)}x${String(shape.rows)}:margin=8:padding=8:color=0x141414`,
  ].join(',')
  return [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-framerate', '1', '-start_number', '1',
    '-i', framePattern,
    '-vf', filter,
    '-frames:v', '1',
    // 同 extractFrameArgs：显式 mjpeg，绝不回落到 PNG 编码器。
    '-c:v', 'mjpeg', '-q:v', '2',
    outPath,
  ]
}

export interface SnapshotReviewOptions {
  /** 成片路径（镜 mp4）。 */
  readonly sourcePath: string
  /** 拼版图输出路径（`<project>/build/web-native/<shotId>-snapshot.jpg`；必须是 `.jpg`/`.jpeg`）。 */
  readonly outPath: string
  readonly durationSec: number
  readonly beatCount?: number | undefined
  readonly beatTimes?: readonly number[] | undefined
  readonly ffmpegPath?: string | undefined
  /** 单帧抽取并发（默认 4）：ffmpeg 启动开销远大于抽一帧。 */
  readonly concurrency?: number | undefined
  /** 大格图输出路径（CV-502 · N4；缺省不出大图）。 */
  readonly largeOutPath?: string | undefined
  /** 源成片尺寸（Q3：回执标注「单格实际多少像素 / 原分辨率几成」）。 */
  readonly sourceSize?: { readonly width: number; readonly height: number } | undefined
}

export interface SnapshotReview {
  readonly ok: boolean
  readonly montagePath: string | undefined
  readonly samples: readonly SnapshotSample[]
  readonly grid: { columns: number; rows: number }
  /** 实际抽到的帧数（可能少于计划：源片比声明的短、或某帧解码失败）。 */
  readonly extracted: number
  readonly note: string
  /** 2×2 @960px 大格图（N4；出图失败或缺省时为 undefined）。 */
  readonly largeMontagePath?: string | undefined
  readonly largeGrid?: { columns: number; rows: number } | undefined
  readonly sourceSize?: { readonly width: number; readonly height: number } | undefined
}

/**
 * 真抽帧 + 拼版。
 *
 * 失败策略：**抽帧失败不抛**（一镜评审不该让整条渲染链断在半路），回执里如实写
 * `ok:false` 与原因；拼版失败同理。中间帧落临时目录，结束即删（镜目录里只留成品）。
 */
export async function reviewShotSnapshot(options: SnapshotReviewOptions): Promise<SnapshotReview> {
  const samples = planSnapshotSamples({
    durationSec: options.durationSec,
    ...(options.beatCount === undefined ? {} : { beatCount: options.beatCount }),
    ...(options.beatTimes === undefined ? {} : { beatTimes: options.beatTimes }),
  })
  const grid = gridShape(samples.length)
  const ffmpegPath = options.ffmpegPath ?? resolveFfmpegPath()
  const workDir = await mkdtemp(join(tmpdir(), 'wn-snapshot-'))

  try {
    const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, samples.length))
    let cursor = 0
    let extracted = 0
    const errors: string[] = []
    /** 抽一帧：**以文件是否真的落盘判成功**（ffmpeg 在 seek 越过片尾时可能 exit 0 但不出文件）。 */
    const extractAt = async (timeSec: number, out: string): Promise<{ ok: boolean; error: string }> => {
      const run = await runFfmpeg(ffmpegPath, extractFrameArgs(options.sourcePath, timeSec, out), 30_000)
      if (run.code === 0 && existsSync(out)) return { ok: true, error: '' }
      return {
        ok: false,
        error: run.stderr.trim().split('\n').pop() ?? (run.code === 0 ? '未产出帧（seek 超出片尾或解码无输出）' : '抽帧失败'),
      }
    }
    await Promise.all(Array.from({ length: concurrency }, async () => {
      for (;;) {
        const index = cursor
        cursor += 1
        const sample = samples[index]
        if (sample === undefined) return
        const out = join(workDir, `f-${String(index + 1).padStart(2, '0')}.jpg`)
        let result = await extractAt(sample.timeSec, out)
        // 出点样本被钳到 `duration - 0.001`，输入 seek 到片尾之后会解不出帧；
        // 退 0.2s 重试一次（覆盖常见 fps 的一帧以上），保住镜尾那一格。
        if (!result.ok && sample.timeSec >= options.durationSec - 0.25 && sample.timeSec > 0.2) {
          await rm(out, { force: true }).catch(() => undefined)
          result = await extractAt(Math.max(0, sample.timeSec - 0.2), out)
        }
        if (!result.ok) {
          errors.push(`${sample.timeSec.toFixed(2)}s: ${result.error}`)
          continue
        }
        extracted += 1
      }
    }))
    if (extracted === 0) {
      return {
        ok: false,
        montagePath: undefined,
        samples,
        grid,
        extracted: 0,
        note: `抽帧全部失败（${errors.slice(0, 2).join('；')}）—— 先确认成片路径与时长`,
      }
    }

    await mkdir(dirname(options.outPath), { recursive: true })
    const run = await runFfmpeg(
      ffmpegPath,
      montageArgs(join(workDir, 'f-%02d.jpg'), options.outPath, grid),
      60_000,
    )
    if (run.code !== 0) {
      return {
        ok: false,
        montagePath: undefined,
        samples,
        grid,
        extracted,
        note: `拼版失败：${run.stderr.trim().split('\n').pop() ?? '未知'}`,
      }
    }
    // CV-502 · N4：再从已抽好的帧里等距挑 4 张，出一张 2×2 @960px 大格图。
    // 复用同一批帧文件，不重新抽 —— 两份图判的是同一时刻，避免「小图和大图不是一帧」。
    let largeMontagePath: string | undefined
    let largeGrid: { columns: number; rows: number } | undefined
    let largeIssue = ''
    if (options.largeOutPath !== undefined) {
      const largeDir = join(workDir, 'large')
      await mkdir(largeDir, { recursive: true })
      let copied = 0
      for (const index of pickLargeSampleIndices(samples.length)) {
        const source = join(workDir, `f-${String(index + 1).padStart(2, '0')}.jpg`)
        if (!existsSync(source)) continue
        copied += 1
        await copyFile(source, join(largeDir, `f-${String(copied).padStart(2, '0')}.jpg`))
      }
      if (copied >= 2) {
        const shape = { columns: LARGE_COLUMNS, rows: Math.ceil(copied / LARGE_COLUMNS) }
        await mkdir(dirname(options.largeOutPath), { recursive: true })
        const largeRun = await runFfmpeg(
          ffmpegPath,
          montageArgs(join(largeDir, 'f-%02d.jpg'), options.largeOutPath, shape, LARGE_CELL_WIDTH_PX),
          60_000,
        )
        if (largeRun.code === 0) {
          largeMontagePath = options.largeOutPath
          largeGrid = shape
        } else {
          largeIssue = `大格图未出：${largeRun.stderr.trim().split('\n').pop() ?? '未知'}`
        }
      } else {
        largeIssue = '可复用帧不足 2 张，未出大格图'
      }
    }

    const partial = extracted < samples.length ? `（${String(samples.length - extracted)} 帧未抽到）` : ''
    // Q3：把「单格实际多少像素 / 原分辨率几成」写进回执 —— 缩略图看不清不等于没问题。
    const sizeNote = options.sourceSize === undefined
      ? ''
      : `源 ${String(options.sourceSize.width)}×${String(options.sourceSize.height)}，`
        + `小图单格 ${String(CELL_WIDTH_PX)}px（约原分辨率 1/${String(Math.max(1, Math.round(options.sourceSize.width / CELL_WIDTH_PX)))}）、`
        + `大图单格 ${String(LARGE_CELL_WIDTH_PX)}px（约 1/${String(Math.max(1, Math.round(options.sourceSize.width / LARGE_CELL_WIDTH_PX)))}）`
    return {
      ok: true,
      montagePath: options.outPath,
      samples,
      grid,
      extracted,
      note: `拼版图 ${String(extracted)} 格 ${String(grid.columns)}×${String(grid.rows)}${partial}：${describeReasonCounts(samples)}`
        + `${sizeNote === '' ? '' : `。${sizeNote}`}`
        + `${largeMontagePath === undefined ? (largeIssue === '' ? '' : `。${largeIssue}`) : `。大格图 ${largeMontagePath}`}`,
      ...(largeMontagePath === undefined ? {} : { largeMontagePath }),
      ...(largeGrid === undefined ? {} : { largeGrid }),
      ...(options.sourceSize === undefined ? {} : { sourceSize: options.sourceSize }),
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 采样构成摘要（回执里一句话："拍点 3 / 切点 10 / 均匀 5"）。 */
export function describeReasonCounts(samples: readonly SnapshotSample[]): string {
  const counts: Record<SampleReason, number> = { beat: 0, cut: 0, uniform: 0 }
  for (const sample of samples) counts[sample.reason] += 1
  return `拍点 ${String(counts.beat)} / 切点 ${String(counts.cut)} / 均匀 ${String(counts.uniform)}`
}

/** 交付卡上的一行（人眼评审入口，不含任何自动判定）。 */
export function snapshotReviewNote(review: SnapshotReview): string {
  if (!review.ok) return `抽帧评审未出图：${review.note}`
  return `抽帧评审：${review.montagePath ?? ''} —— ${review.note}。`
    + '先看接缝闪与入场残影；**缩略图看不清 ≠ 没问题** —— 要素是否可见 / 几何是否成立要看大格图（原分辨率关键区），机器不判好坏。'
}

/** 把评审结论写进同目录的 `snapshot.json`（供交付卡与后续人审）。 */
export async function writeSnapshotManifest(outPath: string, review: SnapshotReview): Promise<string> {
  // 评审图已改 JPEG（`.jpg`），旧 `.png` 也要能正确落旁车；按最后一个路径分隔符后
  // 的扩展名剥离，无扩展名则直接追加 `.json`。
  const dot = outPath.lastIndexOf('.')
  const slash = Math.max(outPath.lastIndexOf('/'), outPath.lastIndexOf('\\'))
  const sidecar = `${dot > slash ? outPath.slice(0, dot) : outPath}.json`
  await writeFileAtomic(
    sidecar,
    `${JSON.stringify({ ...review, generatedAt: new Date().toISOString() }, null, 2)}\n`,
    { mode: 0o600, dirMode: 0o700 },
  )
  return sidecar
}
