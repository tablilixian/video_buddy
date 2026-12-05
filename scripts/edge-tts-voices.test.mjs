import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  AGE_UNKNOWN_NOTE,
  DEFAULT_LOCALES,
  ageFor,
  fileNameFor,
  localeMatches,
  manifestCsv,
  parseVoiceFileName,
  pickVoices,
  renderCatalogMarkdown,
  renderIndexHtml,
  sampleTextFor,
  shortName,
} from './lib/edge-tts-voices.mjs'

const CATALOG = [
  { name: 'en-US-AvaNeural', gender: 'Female', language: 'en-US' },
  { name: 'en-US-AndrewNeural', gender: 'Male', language: 'en-US' },
  { name: 'en-US-EmmaNeural', gender: 'Female', language: 'en-US' },
  { name: 'en-US-BrianNeural', gender: 'Male', language: 'en-US' },
  { name: 'en-US-AnaNeural', gender: 'Female', language: 'en-US' },
  { name: 'en-US-AriaNeural', gender: 'Female', language: 'en-US' },
  { name: 'en-US-AndrewMultilingualNeural', gender: 'Male', language: 'en-US' },
  { name: 'zh-CN-XiaoxiaoNeural', gender: 'Female', language: 'zh-CN' },
  { name: 'zh-CN-XiaoyiNeural', gender: 'Female', language: 'zh-CN' },
  { name: 'zh-CN-YunjianNeural', gender: 'Male', language: 'zh-CN' },
  { name: 'zh-CN-YunxiNeural', gender: 'Male', language: 'zh-CN' },
  { name: 'zh-CN-YunxiaNeural', gender: 'Male', language: 'zh-CN' },
  { name: 'zh-CN-YunyangNeural', gender: 'Male', language: 'zh-CN' },
  { name: 'ja-JP-KeitaNeural', gender: 'Male', language: 'ja-JP' },
  { name: 'ja-JP-NanamiNeural', gender: 'Female', language: 'ja-JP' },
  { name: 'zh-CN-liaoning-XiaobeiNeural', gender: 'Female', language: 'zh-CN-liaoning' },
]

const names = (voices) => voices.map((voice) => voice.name)

test('default locales stay at twenty and cover the major languages', () => {
  assert.equal(DEFAULT_LOCALES.length, 20)
  for (const locale of ['zh-CN', 'en-US', 'ja-JP', 'ar-SA', 'hi-IN']) {
    assert.ok(DEFAULT_LOCALES.includes(locale), `${locale} missing`)
  }
})

test('sample text falls back exact locale → base language → English', () => {
  assert.deepEqual(sampleTextFor('zh-TW'), {
    text: '這是一段普通的繁體中文旁白，用來試聽音色、語氣與節奏。',
    textSource: 'locale',
  })
  assert.equal(sampleTextFor('es-MX').textSource, 'base')
  assert.match(sampleTextFor('es-MX').text, /muestra breve/u)
  assert.equal(sampleTextFor('xx-YY').textSource, 'fallback')
  assert.deepEqual(sampleTextFor('en-US', '自定义文本'), {
    text: '自定义文本',
    textSource: 'cli',
  })
})

test('age hints are explicit and everything else is adult by default', () => {
  assert.equal(ageFor('en-US-AnaNeural').age, 'child')
  assert.equal(ageFor('en-GB-MaisieNeural').age, 'child')
  assert.equal(ageFor('zh-CN-YunxiaNeural').age, 'teen')
  assert.equal(ageFor('zh-CN-XiaoyiNeural').age, 'young')

  const unknown = ageFor('fr-FR-DeniseNeural')
  assert.equal(unknown.age, 'adult')
  assert.equal(unknown.ageSource, AGE_UNKNOWN_NOTE)
  assert.equal(unknown.ageHinted, false)
})

test('locale matching accepts base languages but not sibling regions', () => {
  assert.equal(localeMatches('zh-CN', 'zh'), true)
  assert.equal(localeMatches('zh-CN', 'zh-CN'), true)
  assert.equal(localeMatches('zh-CN', 'zh-TW'), false)
  assert.equal(localeMatches('zh-CN-liaoning', 'zh'), true)
  assert.equal(localeMatches('zh-CN-liaoning', 'zh-CN'), false)
})

test('picking keeps per-gender quota and always keeps age-hinted voices', () => {
  const voices = pickVoices(CATALOG)
  assert.deepEqual(names(voices), [
    'en-US-AnaNeural',
    'en-US-AvaNeural',
    'en-US-EmmaNeural',
    'en-US-AndrewNeural',
    'en-US-BrianNeural',
    'ja-JP-NanamiNeural',
    'ja-JP-KeitaNeural',
    'zh-CN-XiaoyiNeural',
    'zh-CN-XiaoxiaoNeural',
    'zh-CN-YunxiaNeural',
    'zh-CN-YunxiNeural',
    'zh-CN-YunjianNeural',
  ])
  assert.ok(!names(voices).includes('en-US-AriaNeural'))
  assert.ok(!names(voices).includes('en-US-AndrewMultilingualNeural'))
  assert.ok(!names(voices).includes('zh-CN-liaoning-XiaobeiNeural'))
})

test('picking with one per gender still adds all age-hinted voices', () => {
  const voices = pickVoices(CATALOG, { perGender: 1 })
  assert.deepEqual(names(voices), [
    'en-US-AnaNeural',
    'en-US-AvaNeural',
    'en-US-AndrewNeural',
    'ja-JP-NanamiNeural',
    'ja-JP-KeitaNeural',
    'zh-CN-XiaoyiNeural',
    'zh-CN-XiaoxiaoNeural',
    'zh-CN-YunxiaNeural',
    'zh-CN-YunxiNeural',
    'zh-CN-YunjianNeural',
  ])
})

test('picking can expand to every voice, gender, and base language', () => {
  const all = pickVoices(CATALOG, { locales: ['en-US'], allVoices: true })
  assert.equal(all.length, 6)
  const multilingual = pickVoices(CATALOG, {
    locales: ['en-US'],
    allVoices: true,
    includeMultilingual: true,
  })
  assert.equal(multilingual.length, 7)

  const male = pickVoices(CATALOG, { locales: ['en-US'], genders: ['male'] })
  assert.deepEqual(names(male), ['en-US-AndrewNeural', 'en-US-BrianNeural'])

  const zh = pickVoices(CATALOG, { locales: ['zh'] })
  assert.deepEqual(names(zh), [
    'zh-CN-XiaoyiNeural',
    'zh-CN-XiaoxiaoNeural',
    'zh-CN-YunxiaNeural',
    'zh-CN-YunxiNeural',
    'zh-CN-YunjianNeural',
    'zh-CN-liaoning-XiaobeiNeural',
  ])
})

test('voice file names follow locale/gender/age/voice conventions', () => {
  assert.equal(
    fileNameFor({ locale: 'en-US', name: 'en-US-AnaNeural', gender: 'female', age: 'child' }),
    'en-US/en-US-f-child-Ana.wav',
  )
  assert.equal(
    fileNameFor({ locale: 'zh-CN', name: 'zh-CN-YunxiaNeural', gender: 'male', age: 'teen' }, 'mp3'),
    'zh-CN/zh-CN-m-teen-Yunxia.mp3',
  )
  assert.equal(
    fileNameFor({ locale: 'zh-CN-liaoning', name: 'zh-CN-liaoning-XiaobeiNeural', gender: 'female', age: 'adult' }),
    'zh-CN-liaoning/zh-CN-liaoning-f-adult-Xiaobei.wav',
  )
  assert.equal(shortName('en-US-AndrewMultilingualNeural', 'en-US'), 'AndrewMultilingual')
})

test('fileNameFor 不把远端 locale 原样拼进路径（防 ../ 越界）', () => {
  const evil = fileNameFor(
    { locale: '../../etc', name: '../../etc-XNeural', gender: 'female', age: 'adult' },
    'wav',
  )
  const segments = evil.split('/')
  assert.equal(segments.length, 2, `只允许 <locale>/<文件名> 两段：${evil}`)
  assert.ok(
    segments.every((segment) => segment !== '..' && segment !== '.'),
    `任何一段都不得是 . 或 ..：${evil}`,
  )
  assert.equal(
    fileNameFor({ locale: 'a/b', name: 'a/b-XNeural', gender: 'male', age: 'adult' }),
    'a_b/a_b-m-adult-X.wav',
  )
})

test('voice file names can be parsed back, including regional locales', () => {
  assert.deepEqual(parseVoiceFileName('zh-CN-liaoning/zh-CN-liaoning-f-adult-Xiaobei.wav'), {
    locale: 'zh-CN-liaoning',
    gender: 'female',
    age: 'adult',
    voiceShort: 'Xiaobei',
  })
  assert.deepEqual(parseVoiceFileName('en-US\\en-US-m-child-Ana.mp3'), {
    locale: 'en-US',
    gender: 'male',
    age: 'child',
    voiceShort: 'Ana',
  })
  assert.equal(parseVoiceFileName('index.html'), null)
})

test('manifest CSV quotes commas, quotes, and newlines', () => {
  const csv = manifestCsv([{
    file: 'en-US/en-US-f-adult-Ava.wav',
    locale: 'en-US',
    localeName: '英语（美国）',
    voice: 'en-US-AvaNeural',
    voiceShort: 'Ava',
    gender: 'female',
    genderCn: '女',
    age: 'adult',
    ageCn: '成人',
    ageSource: 'unlabeled',
    text: 'Hello, "world"',
    textSource: 'locale',
    durationSec: 4.2,
    bytes: 100,
    format: 'wav',
    speed: 1,
    normalized: true,
    source: 'Edge TTS',
    createdAt: '2026-12-05T00:00:00.000Z',
  }])
  assert.match(csv, /^file,locale,/u)
  assert.match(csv, /"Hello, ""world"""/u)
})

test('catalog markdown lists voices by locale with sample paths and escaping', () => {
  const md = renderCatalogMarkdown([
    {
      file: 'zh-CN/zh-CN-m-teen-Yunxia.wav',
      locale: 'zh-CN',
      voice: 'zh-CN-YunxiaNeural',
      gender: 'male',
      age: 'teen',
      ageSource: '中文资料标为少年男声（云夏）',
    },
    {
      file: 'zh-CN/zh-CN-f-adult-Xiaoxiao.wav',
      locale: 'zh-CN',
      voice: 'zh-CN-XiaoxiaoNeural',
      gender: 'female',
      age: 'adult',
      ageSource: 'a|b',
    },
    {
      file: 'en-US/en-US-f-child-Ana.wav',
      locale: 'en-US',
      voice: 'en-US-AnaNeural',
      gender: 'female',
      age: 'child',
      ageSource: '微软儿童音色（Ana）',
    },
  ], { generatedAt: '2026-12-05T00:00:00.000Z' })

  assert.match(md, /^# Edge TTS 音色目录/u)
  assert.match(md, /共 \*\*3\*\* 条 \/ \*\*2\*\* 个 locale/u)
  assert.ok(md.indexOf('en-US') < md.indexOf('zh-CN'))
  assert.match(md, /\| zh-CN \| 中文（中国） \| zh-CN-YunxiaNeural \| 男 \| 少年 \| `zh-CN\/zh-CN-m-teen-Yunxia\.wav` \|/u)
  assert.match(md, /a\\\|b/u)
  assert.ok(!md.includes('a|b'))
})

test('index page escapes user text and points at the audio file', () => {
  const html = renderIndexHtml([{
    file: 'en-US/en-US-f-child-Ana.wav',
    locale: 'en-US',
    localeName: '英语（美国）',
    voice: 'en-US-AnaNeural',
    voiceShort: 'Ana',
    gender: 'female',
    genderCn: '女',
    age: 'child',
    ageCn: '儿童',
    ageSource: '微软儿童音色（Ana）',
    text: '<script>alert(1)</script>',
    textSource: 'locale',
    durationSec: 3.5,
    bytes: 100,
    format: 'wav',
    speed: 1,
    normalized: true,
    source: 'Edge TTS',
    createdAt: '2026-12-05T00:00:00.000Z',
  }], { generatedAt: '2026-12-05T00:00:00.000Z', baseUrl: 'http://localhost:5050' })

  assert.ok(html.includes('src="en-US/en-US-f-child-Ana.wav"'))
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(!html.includes('<script>alert(1)</script>'))
  assert.ok(html.includes('英语（美国）'))
  assert.ok(html.includes('试听当前筛选'))
})
