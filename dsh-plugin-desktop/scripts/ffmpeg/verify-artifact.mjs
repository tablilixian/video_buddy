#!/usr/bin/env node
/**
 * Verify one freshly built ffmpeg artifact and emit its pin record.
 *
 * The build either produces a binary this product may redistribute under GPLv3
 * or it does not. Both halves are checked here:
 *
 * 1. **Compliance** — the build configuration must not carry
 *    `--enable-nonfree`, which would make the binary unredistributable, and it
 *    must be a `--enable-gpl --enable-version3` build.
 * 2. **Capability** — the encoders, muxers, and filters Canvas Studio actually
 *    invokes must be present. A build that silently drops `ass` or `libx264`
 *    would pass a "does it run" smoke and break the product later.
 *
 * On success it writes `pins-<key>.json`, whose fields are exactly the ones
 * `ffmpeg-bundle.ts` pins per target, so Step 2 is a copy-paste instead of a
 * hand-computed checksum table.
 *
 * Usage:
 *   node scripts/ffmpeg/verify-artifact.mjs --dir dist --key darwin-arm64 \
 *     [--expect-version 6.0] [--json]
 *
 * @module scripts/ffmpeg/verify-artifact
 */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'

/** Encoders the product invokes by name. */
const REQUIRED_ENCODERS = ['libx264', 'aac', 'libmp3lame']

/** Muxers the product writes. */
const REQUIRED_MUXERS = ['mp4', 'matroska', 'wav']

/** Filters referenced by the render, compose, subtitle, and audio paths. */
const REQUIRED_FILTERS = [
  'amix',
  'adelay',
  'afade',
  'aformat',
  'anullsrc',
  'aresample',
  'ass',
  'atempo',
  'atrim',
  'astats',
  'colorkey',
  'concat',
  'crop',
  'ebur128',
  'eq',
  'fade',
  'fps',
  'format',
  'hstack',
  'hue',
  'loop',
  'loudnorm',
  'overlay',
  'pad',
  'reverse',
  'scale',
  'silencedetect',
  'trim',
]

/** Flag whose presence makes the artifact unredistributable. */
const FORBIDDEN_FLAG = '--enable-nonfree'

function parseArguments(argv) {
  const options = { json: false, expectVersion: undefined }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    switch (argument) {
      case '--dir':
        options.dir = argv[++index]
        break
      case '--key':
        options.key = argv[++index]
        break
      case '--expect-version':
        options.expectVersion = argv[++index]
        break
      case '--json':
        options.json = true
        break
      default:
        throw new Error(`verify-artifact: unknown argument ${argument}`)
    }
  }
  if (options.dir === undefined || options.key === undefined) {
    throw new Error('verify-artifact: --dir and --key are required')
  }
  return options
}

/** SHA-256 of one buffer. */
function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/**
 * Read the container/architecture signature the pin table expects.
 * @param binary - Raw executable bytes.
 * @returns `mach-o:arm64`, `mach-o:x64`, `pe:x64`, or `elf:x64`.
 */
function binaryArchitecture(binary) {
  if (binary.length < 64) throw new Error('artifact is too small to be an executable')
  const magic = binary.readUInt32LE(0)
  // Mach-O 64-bit, little endian: 0xfeedfacf.
  if (magic === 0xfeedfacf) {
    const cpu = binary.readUInt32LE(4)
    if (cpu === 0x0100000c) return 'mach-o:arm64'
    if (cpu === 0x01000007) return 'mach-o:x64'
    throw new Error(`unsupported Mach-O cpu type 0x${cpu.toString(16)}`)
  }
  if (binary[0] === 0x4d && binary[1] === 0x5a) {
    const peOffset = binary.readUInt32LE(0x3c)
    if (binary.subarray(peOffset, peOffset + 4).toString('latin1') !== 'PE\0\0') {
      throw new Error('PE header not found at e_lfanew')
    }
    const machine = binary.readUInt16LE(peOffset + 4)
    if (machine !== 0x8664) throw new Error(`unsupported PE machine 0x${machine.toString(16)}`)
    return 'pe:x64'
  }
  if (binary[0] === 0x7f && binary[1] === 0x45 && binary[2] === 0x4c && binary[3] === 0x46) {
    if (binary[4] !== 2) throw new Error('ELF is not 64-bit')
    const machine = binary.readUInt16LE(0x12)
    if (machine !== 0x3e) throw new Error(`unsupported ELF machine 0x${machine.toString(16)}`)
    return 'elf:x64'
  }
  throw new Error('unrecognised executable format')
}

/**
 * Run one informational command against the artifact.
 * @param binaryPath - Executable to run.
 * @param args - Arguments passed to it.
 * @returns Combined stdout.
 */
function runBinary(binaryPath, args) {
  return execFileSync(binaryPath, args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

/**
 * Return the format names from a `-encoders` / `-filters` / `-muxers` listing.
 *
 * Every data row starts with a flag column (`V....D`, `...`, `E`) followed by
 * the name, and every legend row contains `=`. Taking the second token skips
 * the flags without depending on their column width, which differs per listing.
 * @param listing - Raw command output.
 * @returns Set of names.
 */
function listingNames(listing) {
  const names = new Set()
  for (const line of listing.split('\n')) {
    if (line.includes('=')) continue
    const trimmed = line.trim()
    if (trimmed === '' || /^-+$/u.test(trimmed)) continue
    if (/:\s*$/u.test(trimmed) && !trimmed.includes(' ')) continue
    const tokens = trimmed.split(/\s+/u)
    const name = tokens[1]
    if (name !== undefined) names.add(name)
  }
  return names
}

/** Fail with one readable sentence instead of a stack trace. */
function fail(message) {
  process.stderr.write(`verify-artifact: ${message}\n`)
  process.exit(1)
}

const options = parseArguments(process.argv.slice(2))
const dir = resolve(options.dir)
const archiveName = `ffmpeg-${options.key}.gz`
const licenseName = `${options.key}.LICENSE`
const binaryName = options.key.startsWith('win32-') ? 'ffmpeg.exe' : 'ffmpeg'

let archive
try {
  archive = readFileSync(join(dir, archiveName))
}
catch {
  fail(`missing ${archiveName} in ${dir}; run the build step first`)
}

let binary
try {
  binary = gunzipSync(archive)
}
catch (error) {
  fail(`${archiveName} is not a valid gzip stream: ${String(error)}`)
}
if (binary.length === 0) fail(`${archiveName} extracts to an empty file`)

const architecture = binaryArchitecture(binary)

// The artifact has to be runnable on the machine that built it; that is the
// only way to prove the feature set actually compiled in.
const workDir = mkdtempSync(join(tmpdir(), 'ffmpeg-verify-'))
const binaryPath = join(workDir, binaryName)
writeFileSync(binaryPath, binary)
chmodSync(binaryPath, 0o755)

let versionText
try {
  versionText = runBinary(binaryPath, ['-hide_banner', '-version'])
}
catch (error) {
  fail(`the artifact cannot run (-version failed): ${String(error)}`)
}

if (versionText.includes(FORBIDDEN_FLAG)) {
  fail(
    `the artifact was built with ${FORBIDDEN_FLAG}, which makes it unredistributable;`
    + ' rebuild without that flag',
  )
}
if (!versionText.includes('--enable-gpl')) fail('the artifact is not a --enable-gpl build')
if (!versionText.includes('--enable-version3')) fail('the artifact is not a --enable-version3 build')

const versionMatch = /^ffmpeg version (\S+)/mu.exec(versionText)
const version = versionMatch?.[1] ?? 'unknown'
if (options.expectVersion !== undefined && !version.startsWith(options.expectVersion)) {
  fail(`expected ffmpeg ${options.expectVersion}, artifact reports ${version}`)
}

const encoders = listingNames(runBinary(binaryPath, ['-hide_banner', '-encoders']))
const missingEncoders = REQUIRED_ENCODERS.filter(name => !encoders.has(name))
if (missingEncoders.length > 0) fail(`missing encoders: ${missingEncoders.join(', ')}`)

const muxers = listingNames(runBinary(binaryPath, ['-hide_banner', '-muxers']))
const missingMuxers = REQUIRED_MUXERS.filter(name => !muxers.has(name))
if (missingMuxers.length > 0) fail(`missing muxers: ${missingMuxers.join(', ')}`)

const filters = listingNames(runBinary(binaryPath, ['-hide_banner', '-filters']))
const missingFilters = REQUIRED_FILTERS.filter(name => !filters.has(name))
if (missingFilters.length > 0) fail(`missing filters: ${missingFilters.join(', ')}`)

let licenseText
try {
  licenseText = readFileSync(join(dir, licenseName), 'utf8')
}
catch {
  fail(`missing ${licenseName} in ${dir}`)
}
if (!licenseText.includes('GNU General Public License')) {
  fail(`${licenseName} does not look like FFmpeg's GPL license text`)
}
// FFmpeg's LICENSE.md alone is a map of which parts are GPL; it names
// `COPYING.GPLv3` without including it. A GPLv3 binary has to ship the license
// text itself, so demand the actual GPLv3 body rather than just the prose.
if (!licenseText.includes('Version 3, 29 June 2007') || !licenseText.includes('TERMS AND CONDITIONS')) {
  fail(
    `${licenseName} does not contain the GPLv3 text itself;`
    + ' concatenate the tree\'s COPYING.GPLv3 ahead of LICENSE.md',
  )
}

const pins = {
  key: options.key,
  binary: binaryName,
  architecture,
  archive: basename(archiveName),
  archiveSha256: sha256(archive),
  license: licenseName,
  licenseSha256: sha256(Buffer.from(licenseText, 'utf8')),
  binaryBytes: binary.length,
  binarySha256: sha256(binary),
}

const pinsPath = join(dir, `pins-${options.key}.json`)
writeFileSync(pinsPath, `${JSON.stringify(pins, null, 2)}\n`, 'utf8')

if (options.json) {
  process.stdout.write(`${JSON.stringify(pins)}\n`)
}
else {
  process.stdout.write(
    `verify-artifact: ${options.key} ok\n`
    + `  ffmpeg ${version} · ${architecture} · ${String(binary.length)} bytes\n`
    + `  ${String(encoders.size)} encoders · ${String(muxers.size)} muxers · ${String(filters.size)} filters\n`
    + `  pins written to ${pinsPath}\n`,
  )
}
