/**
 * 真人音色模板发现面（`list_voice_templates` 的纯函数层）。
 *
 * 守四件事：
 *  ① CSV 解析（引号 / 换行 / 转义 / BOM / CRLF）—— manifest 是唯一数据源；
 *  ② 路径拼接不越界（绝对路径 / `..` 一律拒绝）；
 *  ③ 字段归一（空时长不得变成 0）与过滤（中英文别名、非法值不得当「不过滤」）；
 *  ④ 回执可执行（绝对路径 + 落地三步）与真实模板库不漂移。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  filterVoiceTemplates,
  parseVoiceTemplateCsv,
  parseVoiceTemplateManifest,
  readVoiceTemplateManifest,
  renderVoiceTemplateList,
  renderVoiceTemplatesUnavailable,
  resolveVoiceTemplatePath,
  voiceTemplatesDir,
} from '../lib/voice-templates.js'

const HEADER = 'file,lang,gender,genderCn,age,ageCn,cvAge,durationSec,source,license,sourceId,note'

const csv = (rows) => [HEADER, ...rows].join('\n')

test('CSV 解析：引号内逗号 / 换行 / 双引号 / BOM / CRLF', () => {
  const text = '\uFEFFa,b\r\n"x,y","say ""hi"""\r\n"line1\nline2",z\r\n'
  assert.deepEqual(parseVoiceTemplateCsv(text), [
    ['a', 'b'],
    ['x,y', 'say "hi"'],
    ['line1\nline2', 'z'],
  ])
})

test('路径拼接：绝对路径 / .. 越界一律拒绝', () => {
  const dir = '/tmp/voice-templates'
  assert.equal(resolveVoiceTemplatePath(dir, 'zh/a.wav'), join(dir, 'zh/a.wav'))
  assert.equal(resolveVoiceTemplatePath(dir, '../a.wav'), undefined)
  assert.equal(resolveVoiceTemplatePath(dir, '/etc/passwd'), undefined)
  assert.equal(resolveVoiceTemplatePath(dir, '..'), undefined)
  assert.equal(resolveVoiceTemplatePath(dir, ''), undefined)
})

test('manifest 解析：字段归一、空时长 → null、越界行跳过、文件存在性', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cs-voice-templates-'))
  try {
    mkdirSync(join(dir, 'zh'))
    writeFileSync(join(dir, 'zh', 'a.wav'), 'x')
    const entries = parseVoiceTemplateManifest(csv([
      'zh/a.wav,zh,female,女,young,青年,twenties,6.2,Common Voice,CC0-1.0,id1,"note, with comma"',
      'zh/missing.wav,zh,male,男,mid,中年,thirties,,Common Voice,CC0-1.0,id2,',
      '../evil.wav,zh,male,男,mid,中年,thirties,3,Common Voice,CC0-1.0,id3,',
    ]), dir)

    assert.equal(entries.length, 2, '越界路径必须被跳过')
    const [first, missing] = entries
    assert.equal(first.lang, 'zh')
    assert.equal(first.gender, 'female')
    assert.equal(first.durationSec, 6.2)
    assert.equal(first.available, true)
    assert.equal(first.absolutePath, join(dir, 'zh', 'a.wav'))
    assert.equal(first.note, 'note, with comma')
    assert.equal(missing.durationSec, null, '空时长必须是 null，不能是 0')
    assert.equal(missing.available, false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('过滤：语言前缀 / 中英文别名 / 非法值不得当「不过滤」', () => {
  const entries = [
    { lang: 'zh', gender: 'female', age: 'young' },
    { lang: 'zh-CN', gender: 'male', age: 'mid' },
    { lang: 'en', gender: 'male', age: 'child' },
  ]
  assert.equal(filterVoiceTemplates(entries, { lang: 'zh' }).length, 2)
  assert.equal(filterVoiceTemplates(entries, { lang: 'zh-cn' }).length, 1)
  assert.equal(filterVoiceTemplates(entries, { gender: '女' }).length, 1)
  assert.equal(filterVoiceTemplates(entries, { age: '青年' }).length, 1)
  assert.equal(filterVoiceTemplates(entries, { gender: 'female', age: 'young' }).length, 1)
  assert.equal(filterVoiceTemplates(entries, { gender: 'neutral' }).length, 0, '非法性别不得返回全量')
  assert.equal(filterVoiceTemplates(entries, { age: 'unknown' }).length, 0, '非法年龄不得返回全量')
  assert.equal(filterVoiceTemplates(entries, { lang: 'xx' }).length, 0)
})

test('回执：含绝对路径、落地三步与缺失告警', () => {
  const entry = {
    file: 'zh/a.wav',
    lang: 'zh',
    gender: 'female',
    genderCn: '女',
    age: 'young',
    ageCn: '青年',
    durationSec: 6.2,
    source: 'Common Voice',
    available: false,
    absolutePath: '/tmp/voice-templates/zh/a.wav',
  }
  const text = renderVoiceTemplateList([entry], { lang: 'zh' }, '/tmp/voice-templates/')
  assert.ok(text.includes('/tmp/voice-templates/zh/a.wav'), '必须给出可直接用的绝对路径')
  assert.ok(text.includes('attach_canvas_asset'))
  assert.ok(text.includes('add_to_library'))
  assert.ok(text.includes('refaudio: "lib:'))
  assert.ok(text.includes('找不到文件'), '文件缺失要有告警')
})

test('回执：目录缺失时安装版与开发版都有指引', () => {
  const text = renderVoiceTemplatesUnavailable('/tmp/none')
  assert.ok(text.includes('重装应用'), '安装版要给出可执行的补救')
  assert.ok(text.includes('scripts/fetch-voice-templates.mjs'), '开发环境要给出补齐命令')
})

test('真实模板库：manifest 可读，且每条记录的样本都在磁盘上', () => {
  const dir = voiceTemplatesDir()
  const entries = readVoiceTemplateManifest(dir)
  assert.ok(entries !== null, `缺 manifest.csv：${dir}`)
  assert.ok(entries.length >= 50, `样本过少：${String(entries.length)} 条`)
  assert.deepEqual(
    entries.filter((entry) => !entry.available).map((entry) => entry.file),
    [],
    'manifest 记录的文件必须都在磁盘上（manifest 与磁盘不得漂移）',
  )
})
