/**
 * PR0 · 本地 TTS 兜底（audio-first 前置，2026-12-17）。
 *
 * ## 为什么需要
 *
 * audio-first 把「旁白音频」从后置环节变成决定全片镜长的关键路径：
 * `tts_narration` 一旦失败，整片时长就无从确定。真机（正定隆兴寺第 5 轮）
 * 后端 `audio.voxcpm2` 归档失败（CS-GEN-210「生成成功但结果文件准备失败」），
 * 模型只能自己用 bash 调本地 docker edge-tts 兜底 —— 既把阶段预算误记成联网检索，
 * 又绕开了缓存在 `tts_narration` 里的绑镜/回写逻辑。
 *
 * 这里把兜底收进宿主：`generateSpeech` 远端失败（网络 / 生成 / 归档类错误）时，
 * 按 `CANVAS_STUDIO_LOCAL_TTS` 自动切本地引擎，产物仍落 `assets/`、仍走
 * ffprobe 实测与节点落盘，模型与回执无感（只多一条「本地兜底」警告）。
 *
 * ## 引擎
 *
 * - `edge`：本地 OpenAI 兼容 TTS 服务（travisvn/openai-edge-tts，默认
 *   `http://127.0.0.1:5050`，`/v1/audio/speech`，默认 key `your_api_key_here`）；
 * - `say`：macOS 自带 `say`（默认音色 Tingting）→ 临时 AIFF → ffmpeg 转 mp3。
 *
 * ## 开关（环境变量）
 *
 * - `CANVAS_STUDIO_LOCAL_TTS`：`auto`（默认，先 edge 后 say）| `off` | `edge` | `say`
 * - `CANVAS_STUDIO_LOCAL_TTS_URL`：edge 服务基址（默认 `http://127.0.0.1:5050`）
 * - `CANVAS_STUDIO_LOCAL_TTS_KEY`：edge 鉴权 key（默认 `your_api_key_here`）
 * - `CANVAS_STUDIO_LOCAL_TTS_VOICE`：edge 音色（默认 `zh-CN-YunjianNeural`）
 * - `CANVAS_STUDIO_LOCAL_TTS_SAY_VOICE`：say 音色（默认 `Tingting`）
 * - `CANVAS_STUDIO_LOCAL_TTS_TIMEOUT_MS`：单引擎超时（默认 60s）
 */
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveFfmpegPath, runFfmpeg } from './ffmpeg-run.js'
import { makeCanvasError } from './error-system.js'

/** 单个本地兜底引擎的失败（走统一错误码 CS-GEN-213，只用于汇总/日志）。 */
function localTtsFailure(reason: string): Error {
  return makeCanvasError('CS-GEN-213', { reason })
}

export type LocalTtsMode = 'auto' | 'off' | 'edge' | 'say'
export type LocalTtsEngine = 'edge' | 'say'

export interface LocalTtsConfig {
  readonly mode: LocalTtsMode
  readonly edgeUrl: string
  readonly edgeKey: string
  readonly edgeVoice: string
  readonly sayVoice: string
  readonly timeoutMs: number
}

export interface LocalSpeechOutput {
  readonly bytes: Buffer
  readonly ext: string
  readonly engine: LocalTtsEngine
}

export interface LocalSpeechEngineDeps {
  readonly runEdge?: (text: string, config: LocalTtsConfig, signal?: AbortSignal) => Promise<Buffer>
  readonly runSay?: (text: string, config: LocalTtsConfig, signal?: AbortSignal) => Promise<Buffer>
}

const DEFAULT_EDGE_URL = 'http://127.0.0.1:5050'
const DEFAULT_EDGE_KEY = 'your_api_key_here'
const DEFAULT_EDGE_VOICE = 'zh-CN-YunjianNeural'
const DEFAULT_SAY_VOICE = 'Tingting'
const DEFAULT_TIMEOUT_MS = 60_000
/** 小于该字节数的响应视为失败（正常一句配音 mp3 至少几 KB）。 */
const MIN_AUDIO_BYTES = 512

export function parseLocalTtsMode(raw: string | undefined): LocalTtsMode {
  const normalized = (raw ?? '').trim().toLowerCase()
  if (normalized === 'off' || normalized === '0' || normalized === 'false') return 'off'
  if (normalized === 'edge') return 'edge'
  if (normalized === 'say') return 'say'
  return 'auto'
}

export function resolveLocalTtsConfig(env: Record<string, string | undefined> = process.env): LocalTtsConfig {
  const rawUrl = (env.CANVAS_STUDIO_LOCAL_TTS_URL ?? '').trim()
  const url = rawUrl === '' ? DEFAULT_EDGE_URL : rawUrl.replace(/\/+$/u, '')
  const rawKey = (env.CANVAS_STUDIO_LOCAL_TTS_KEY ?? '').trim()
  const rawVoice = (env.CANVAS_STUDIO_LOCAL_TTS_VOICE ?? '').trim()
  const rawSayVoice = (env.CANVAS_STUDIO_LOCAL_TTS_SAY_VOICE ?? '').trim()
  const rawTimeout = Number((env.CANVAS_STUDIO_LOCAL_TTS_TIMEOUT_MS ?? '').trim())
  return {
    mode: parseLocalTtsMode(env.CANVAS_STUDIO_LOCAL_TTS),
    edgeUrl: url,
    edgeKey: rawKey === '' ? DEFAULT_EDGE_KEY : rawKey,
    edgeVoice: rawVoice === '' ? DEFAULT_EDGE_VOICE : rawVoice,
    sayVoice: rawSayVoice === '' ? DEFAULT_SAY_VOICE : rawSayVoice,
    timeoutMs: Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : DEFAULT_TIMEOUT_MS,
  }
}

export function localTtsEnginesOf(mode: LocalTtsMode): readonly LocalTtsEngine[] {
  if (mode === 'off') return []
  if (mode === 'edge') return ['edge']
  if (mode === 'say') return ['say']
  return ['edge', 'say']
}

/**
 * 远端合成失败后是否值得切本地兜底。
 *
 * 只兜「后端/网络」类故障（`CS-GEN-*` / `CS-NET-*` / `CS-PROV-*` / 无错误码的
 * 原生网络异常）；**余额不足（CS-BILL-*）与用户主动打断（CS-GEN-207 / AbortError）
 * 不兜** —— 那是明确的产品规则或用户意图，静默换本地音色反而掩盖问题。
 */
export function shouldFallbackToLocalTts(error: unknown): boolean {
  if (error === null || error === undefined) return false
  const name = (error as { name?: unknown }).name
  if (name === 'AbortError') return false
  const code = (error as { code?: unknown }).code
  if (typeof code !== 'string' || code === '') return true
  if (code === 'CS-GEN-207' || code.startsWith('CS-BILL-')) return false
  return code.startsWith('CS-GEN-') || code.startsWith('CS-NET-') || code.startsWith('CS-PROV-')
}

function combinedSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  if (signal === undefined) return timeout
  return AbortSignal.any([signal, timeout])
}

/** edge 引擎：POST 本地 OpenAI 兼容 `/v1/audio/speech`，返回 mp3 字节。 */
export async function runEdgeLocalSpeech(
  text: string,
  config: LocalTtsConfig,
  signal?: AbortSignal,
): Promise<Buffer> {
  const response = await fetch(`${config.edgeUrl}/v1/audio/speech`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.edgeKey}`,
    },
    body: JSON.stringify({
      model: 'tts-1',
      input: text,
      voice: config.edgeVoice,
      response_format: 'mp3',
    }),
    signal: combinedSignal(config.timeoutMs, signal),
  })
  if (!response.ok) {
    throw localTtsFailure(`edge TTS HTTP ${String(response.status)}（${config.edgeUrl}）`)
  }
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType !== '' && !contentType.includes('audio') && !contentType.includes('octet-stream')) {
    throw localTtsFailure(`edge TTS 返回非音频内容（content-type=${contentType}）`)
  }
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length < MIN_AUDIO_BYTES) {
    throw localTtsFailure(`edge TTS 返回内容过短（${String(bytes.length)} 字节，${config.edgeUrl}）`)
  }
  return bytes
}

function runSayToAiff(text: string, config: LocalTtsConfig, outPath: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('say', ['-v', config.sayVoice, '-o', outPath, '--data-format=LEI16@22050', text], {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    let stderr = ''
    let settled = false
    const finish = (callback: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      callback()
    }
    const onAbort = (): void => {
      child.kill('SIGKILL')
      finish(() => rejectPromise(localTtsFailure('say 被中断')))
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(() => rejectPromise(localTtsFailure(`say 执行超时（${Math.round(config.timeoutMs / 1000)}s）`)))
    }, config.timeoutMs)
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += String(chunk)
    })
    child.on('error', (cause) => {
      finish(() => rejectPromise(localTtsFailure(`say 启动失败: ${cause instanceof Error ? cause.message : String(cause)}`)))
    })
    child.on('close', (code) => {
      finish(() => {
        if (code === 0) resolvePromise()
        else rejectPromise(localTtsFailure(`say 退出码 ${String(code ?? -1)}${stderr.trim() === '' ? '' : `：${stderr.trim().slice(0, 200)}`}`))
      })
    })
  })
}

/** say 引擎：macOS `say` 出 AIFF → ffmpeg 转 mp3，返回 mp3 字节。 */
export async function runSayLocalSpeech(
  text: string,
  config: LocalTtsConfig,
  signal?: AbortSignal,
): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), 'cs-local-tts-'))
  try {
    const aiff = join(dir, 'speech.aiff')
    const mp3 = join(dir, 'speech.mp3')
    await runSayToAiff(text, config, aiff, signal)
    const ffmpegPath = resolveFfmpegPath()
    const result = await runFfmpeg(
      ffmpegPath,
      ['-y', '-i', aiff, '-codec:a', 'libmp3lame', '-b:a', '128k', mp3],
      config.timeoutMs,
      signal,
    )
    if (result.code !== 0) {
      throw localTtsFailure(`say 产物转 mp3 失败（ffmpeg 退出码 ${String(result.code)}）`)
    }
    const bytes = await readFile(mp3)
    if (bytes.length < MIN_AUDIO_BYTES) {
      throw localTtsFailure(`say 产物过短（${String(bytes.length)} 字节）`)
    }
    return bytes
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/**
 * 按配置的引擎顺序尝试本地合成（纯编排，可注入引擎便于单测）。
 *
 * 返回 `undefined` 表示模式为 `off` 或所有引擎都失败；`errors` 记录每个引擎的失败原因，
 * 供调用方拼进最终错误/警告。
 */
export async function synthesizeLocalSpeech(
  text: string,
  config: LocalTtsConfig,
  options: {
    readonly signal?: AbortSignal
    readonly deps?: LocalSpeechEngineDeps
  } = {},
): Promise<{ readonly output?: LocalSpeechOutput; readonly errors: string[] }> {
  const engines = localTtsEnginesOf(config.mode)
  const errors: string[] = []
  const edge = options.deps?.runEdge ?? runEdgeLocalSpeech
  const say = options.deps?.runSay ?? runSayLocalSpeech
  for (const engine of engines) {
    try {
      const bytes = engine === 'edge'
        ? await edge(text, config, options.signal)
        : await say(text, config, options.signal)
      return { output: { bytes, ext: 'mp3', engine }, errors }
    } catch (cause) {
      errors.push(`${engine}: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  return { errors }
}
