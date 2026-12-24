#!/usr/bin/env node
/**
 * 探针：业务 API `txt2audio` 是否接受 `input.instrumental` 开关（2026-12-24）。
 *
 * 只读、不建任务、不扣积分：全部走 `POST /v1/generations/quote`（与创建任务同源的
 * 入参校验，未知字段会被 400 invalid_argument 拒收）+ `GET /v1/models`。
 *
 * token 从桌面端渲染层 Local Storage 的 leveldb 里提取（SSTable + Snappy 解压，
 * 取 exp 最晚的有效 JWT）；仅存内存、只进 Authorization 头，不落盘、不回显。
 * 也可用 `--token-file /tmp/.tok` 或 `CS_BUSINESS_TOKEN` 显式给 token。
 *
 * 用法：node scripts/probe-txt2audio-instrumental.mjs [--out <dir>]
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const LEVELDB = join(
  homedir(), 'Library', 'Application Support', 'VideoBuddy', 'Partitions',
  'dsh-desktop-renderer', 'Local Storage', 'leveldb',
)
const BASE = (process.env.CS_BUSINESS_API_BASE ?? 'http://117.50.108.73').replace(/\/+$/, '')

const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback
}
const OUT = resolve(arg('out', `docs/api-probe/txt2audio-instrumental-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`))

// ── LevelDB(.ldb SSTable) + Snappy 解码：读桌面端 localStorage 里的 supabase session ──
function snappyUncompress(buf) {
  let pos = 0, ulen = 0, shift = 0
  for (;;) { const b = buf[pos++]; ulen |= (b & 0x7f) << shift; if (!(b & 0x80)) break; shift += 7 }
  const out = Buffer.alloc(ulen)
  let op = 0
  while (pos < buf.length && op < ulen) {
    const tag = buf[pos++]
    const t = tag & 3
    if (t === 0) {
      let len = tag >>> 2
      if (len < 60) len += 1
      else {
        const nbytes = len - 59
        len = 0
        for (let i = 0; i < nbytes; i++) len |= buf[pos++] << (8 * i)
        len += 1
      }
      buf.copy(out, op, pos, pos + len); pos += len; op += len
    } else {
      let len, offset
      if (t === 1) { len = 4 + ((tag >>> 2) & 7); offset = ((tag >>> 5) << 8) | buf[pos++] }
      else if (t === 2) { len = (tag >>> 2) + 1; offset = buf[pos] | (buf[pos + 1] << 8); pos += 2 }
      else { len = (tag >>> 2) + 1; offset = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16) | (buf[pos + 3] << 24); pos += 4 }
      for (let i = 0; i < len; i++) { out[op] = out[op - offset]; op++ }
    }
  }
  return out.subarray(0, op)
}
function readVarint(buf, pos) {
  let r = 0, s = 0
  for (;;) { const b = buf[pos++]; r |= (b & 0x7f) << s; if (!(b & 0x80)) break; s += 7 }
  return [r >>> 0, pos]
}
function readBlock(file, off, size) {
  const raw = file.subarray(off, off + size)
  const c = file[off + size]
  if (c === 0) return raw
  if (c === 1) return snappyUncompress(raw)
  throw new Error('unsupported compression ' + c)
}
function parseEntries(block) {
  const rc = block.readUInt32LE(block.length - 4)
  const end = block.length - 4 - rc * 4
  let pos = 0, prev = Buffer.alloc(0)
  const entries = []
  while (pos < end) {
    let sh, ns, vl
    ;[sh, pos] = readVarint(block, pos)
    ;[ns, pos] = readVarint(block, pos)
    ;[vl, pos] = readVarint(block, pos)
    const delta = block.subarray(pos, pos + ns); pos += ns
    const key = Buffer.concat([prev.subarray(0, sh), delta])
    const value = block.subarray(pos, pos + vl); pos += vl
    prev = key
    entries.push({ key, value })
  }
  return entries
}
function decodeValue(v) {
  if (v.length === 0) return ''
  if (v[0] === 0) return v.subarray(1).toString('utf16le')
  if (v[0] === 1) return v.subarray(1).toString('latin1')
  return v.toString('latin1')
}

function extractToken() {
  const explicit = arg('--token-file', null)
  if (explicit !== null && existsSync(explicit)) {
    const tok = readFileSync(explicit, 'utf8').trim()
    const claims = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8'))
    return { token: tok, expiresAt: claims.exp }
  }
  if (process.env.CS_BUSINESS_TOKEN) {
    const tok = process.env.CS_BUSINESS_TOKEN.trim()
    const claims = JSON.parse(Buffer.from(tok.split('.')[1], 'base64url').toString('utf8'))
    return { token: tok, expiresAt: claims.exp }
  }
  const found = []
  for (const name of readdirSync(LEVELDB)) {
    if (!name.endsWith('.ldb')) continue
    const file = readFileSync(join(LEVELDB, name))
    if (file.length < 48 || file.readUInt32LE(file.length - 4) !== 0xdb477524) continue
    let p = file.length - 48
    let mo, ms, io, isz
    ;[mo, p] = readVarint(file, p); [ms, p] = readVarint(file, p)
    ;[io, p] = readVarint(file, p); [isz, p] = readVarint(file, p)
    let idxBlock
    try { idxBlock = readBlock(file, io, isz) } catch { continue }
    for (const ie of parseEntries(idxBlock)) {
      let q = 0, off, size
      ;[off, q] = readVarint(ie.value, q); [size, q] = readVarint(ie.value, q)
      let block
      try { block = readBlock(file, off, size) } catch { continue }
      for (const { key, value } of parseEntries(block)) {
        if (!decodeValue(key).includes('auth-token')) continue
        const m = /"access_token":"(eyJ[A-Za-z0-9_.-]+)"/.exec(decodeValue(value))
        if (!m) continue
        try {
          const claims = JSON.parse(Buffer.from(m[1].split('.')[1], 'base64url').toString('utf8'))
          found.push({ token: m[1], exp: claims.exp })
        } catch { /* ignore */ }
      }
    }
  }
  found.sort((a, b) => b.exp - a.exp)
  const best = found[0]
  if (best === undefined || best.exp * 1000 <= Date.now()) {
    throw new Error('未找到有效 token（可先刷新桌面端登录态，或 --token-file 指定）')
  }
  return { token: best.token, expiresAt: best.exp }
}

const { token, expiresAt } = extractToken()
console.log(`token 有效至 ${new Date(expiresAt * 1000).toLocaleTimeString('zh-CN')} · 业务 API ${BASE}`)

const auth = { Authorization: `Bearer ${token}`, Accept: 'application/json' }

async function getJson(url) {
  const t0 = performance.now()
  try {
    const res = await fetch(url, { headers: auth, signal: AbortSignal.timeout(20_000) })
    const text = await res.text()
    let body = null
    try { body = JSON.parse(text) } catch { body = text.slice(0, 2000) }
    return { status: res.status, ms: Math.round(performance.now() - t0), body }
  } catch (error) {
    return { status: 0, ms: Math.round(performance.now() - t0), error: String(error) }
  }
}

async function postQuote(label, input) {
  const url = `${BASE}/v1/generations/quote`
  const t0 = performance.now()
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'audio.yue2', operation: 'txt2audio', input }),
      signal: AbortSignal.timeout(30_000),
    })
    const text = await res.text()
    let body = null
    try { body = JSON.parse(text) } catch { body = text.slice(0, 2000) }
    return { label, input, status: res.status, ms: Math.round(performance.now() - t0), body }
  } catch (error) {
    return { label, input, status: 0, ms: Math.round(performance.now() - t0), error: String(error) }
  }
}

const PROMPT = 'warm analog synth arpeggio, felt piano, light shaker, 96 BPM, C major'

const cases = [
  ['baseline_legacy_lyrics_instrumental', { prompt: PROMPT, lyrics: '[Instrumental]', duration: 15 }],
  ['instrumental_true_lyrics_empty', { prompt: PROMPT, lyrics: '', duration: 15, instrumental: true }],
  ['instrumental_true_lyrics_instrumental', { prompt: PROMPT, lyrics: '[Instrumental]', duration: 15, instrumental: true }],
  ['instrumental_true_lyrics_omitted', { prompt: PROMPT, duration: 15, instrumental: true }],
  ['instrumental_true_lyrics_real_text', { prompt: PROMPT, lyrics: '[Verse]\nhello world', duration: 15, instrumental: true }],
  ['instrumental_false_with_lyrics', { prompt: PROMPT, lyrics: '[Verse]\nhello world', duration: 15, instrumental: false }],
  ['instrumental_false_lyrics_empty', { prompt: PROMPT, lyrics: '', duration: 15, instrumental: false }],
  ['instrumental_string_type', { prompt: PROMPT, lyrics: '', duration: 15, instrumental: 'true' }],
  ['unknown_field_control', { prompt: PROMPT, lyrics: '', duration: 15, instrumental_x: true }],
]

const quotes = []
for (const [label, input] of cases) {
  const r = await postQuote(label, input)
  quotes.push(r)
  console.log(`${label}: HTTP ${r.status} ${JSON.stringify(r.body)}`)
}

const models = await getJson(`${BASE}/v1/models`)
let yue2 = null
if (models.status === 200 && models.body && typeof models.body === 'object') {
  const list = models.body.models ?? models.body.data ?? []
  yue2 = Array.isArray(list) ? list.find((m) => m && (m.code === 'audio.yue2' || m.id === 'audio.yue2')) ?? null : null
}
console.log('models:', models.status, 'audio.yue2:', JSON.stringify(yue2))

mkdirSync(OUT, { recursive: true })
writeFileSync(join(OUT, 'raw.json'), JSON.stringify({
  probedAt: new Date().toISOString(),
  businessApiBase: BASE,
  tokenExpiresAt: new Date(expiresAt * 1000).toISOString(),
  quotes,
  models: { status: models.status, yue2 },
}, null, 2))
console.log(`\nraw.json → ${join(OUT, 'raw.json')}`)
