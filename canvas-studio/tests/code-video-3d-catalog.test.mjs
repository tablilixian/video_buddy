// 固定场景镜目录（`code-video-3d-templates/catalog.json`）schema 与选型 CLI `--kind` 门禁（CV-540，CV-547 改为固定场景镜语义）。
//
// 判什么：
// 1. catalog.json 与 CSS 目录同款「人工选型 SSOT」结构：labels + templates，每条含中文名/家族/位置/强度/
//    scene/useCase/keywords/notes/limits/risk/thumb/upstream 等选型与风险字段，以及固定场景镜必填的
//    fixedScene: true / topicMatch / notFor / sceneBeats；
// 2. 选型 CLI `list-web-templates.mjs --kind 3d|all` 能读固定场景镜目录并输出中文元数据、题材匹配/场景分段、调用方式
//    （web_write_shot_html({ shotId, template })，无 data-bind / WN-07 预期 warning），不混入 CSS 槽位。
//
// 运行：node --test tests/code-video-3d-catalog.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  loadThreeCatalog,
  filterTemplates,
  formatThreeCandidates,
  formatThreeReminders,
  threeCallHint,
  THREE_QUOTA_REMINDERS,
} from '../skills/canvas-studio-creation/tools/list-web-templates.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(HERE, '..')
const CLI = join(PACKAGE_ROOT, 'skills', 'canvas-studio-creation', 'tools', 'list-web-templates.mjs')
const run = promisify(execFile)
const SHA256 = /^[0-9a-f]{64}$/u
const COMMIT = /^[0-9a-f]{40}$/u

test('固定场景镜目录 schema：catalog.json 字段齐备、fixedScene/topicMatch/notFor/sceneBeats 必填、键唯一、风险标签与上游引用可查', async () => {
  const { catalog, dir } = await loadThreeCatalog()
  assert.equal(typeof catalog.version, 'string')
  assert.match(String(catalog.note ?? ''), /SSOT/u)
  assert.ok(Array.isArray(catalog.templates) && catalog.templates.length > 0, 'catalog.json 没有任何脚本镜模板')
  for (const key of ['position', 'strength', 'family']) {
    assert.ok(catalog.labels?.[key] !== undefined && typeof catalog.labels[key] === 'object', `labels.${key} 缺失`)
  }
  const names = new Set()
  const slugs = new Set()
  for (const entry of catalog.templates) {
    assert.match(entry.name, /^ev-[a-z0-9]+(?:-[a-z0-9]+)*$/u, `${entry.name} 不符合 ev-<slug> 命名`)
    assert.equal(entry.file, `${entry.name}.html`, `${entry.name} file 字段应同名`)
    assert.match(String(entry.slug ?? ''), /^[a-z0-9]+(?:-[a-z0-9]+)*$/u, `${entry.name} slug 非法`)
    assert.equal(entry.name, `ev-${entry.slug}`, `${entry.name} 应与 slug 对应`)
    assert.ok(!names.has(entry.name), `catalog.json 重复 name：${entry.name}`)
    assert.ok(!slugs.has(entry.slug), `catalog.json 重复 slug：${entry.slug}`)
    names.add(entry.name)
    slugs.add(entry.slug)

    assert.ok(typeof entry.titleZh === 'string' && entry.titleZh.length > 0, `${entry.name} 缺中文名 titleZh`)
    assert.ok(typeof entry.titleEn === 'string' && entry.titleEn.length > 0, `${entry.name} 缺 titleEn`)
    assert.ok(Number.isFinite(entry.duration) && entry.duration > 0, `${entry.name} duration 非法`)
    assert.ok(Number.isFinite(entry.fps) && entry.fps > 0, `${entry.name} fps 非法`)
    assert.deepEqual(entry.canvas, { width: 1920, height: 1080 }, `${entry.name} 首轮画幅应固定 1920×1080`)

    assert.ok(entry.family in (catalog.labels?.family ?? {}), `${entry.name} family=${entry.family} 不在 labels.family`)
    assert.ok(Array.isArray(entry.position) && entry.position.length > 0, `${entry.name} position 应非空数组`)
    for (const pos of entry.position) assert.ok(pos in (catalog.labels?.position ?? {}), `${entry.name} position=${pos} 未在 labels.position 登记`)
    assert.ok(entry.strength in (catalog.labels?.strength ?? {}), `${entry.name} strength=${entry.strength} 不在 labels.strength`)
    assert.equal(entry.fullShot, true, `${entry.name} 应为整镜 fullShot: true`)
    assert.equal(entry.fixedScene, true, `${entry.name} 必须登记 fixedScene: true（固定场景镜，不是可换题模板）`)
    for (const key of ['topicMatch', 'notFor', 'sceneBeats']) {
      const value = entry[key]
      assert.ok(Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string' && item.trim() !== ''), `${entry.name} 的 ${key} 应为非空字符串数组`)
    }
    for (const beat of entry.sceneBeats) {
      assert.match(beat, /^\d+(?:\.\d+)?(?:[–-]\d+(?:\.\d+)?)?s[：:]/u, `${entry.name} 的 sceneBeats 需以时间分段开头：${beat}`)
    }
    assert.ok(typeof entry.scene === 'string' && entry.scene.length > 0, `${entry.name} 缺 scene`)
    assert.ok(typeof entry.useCase === 'string' && entry.useCase.length > 0, `${entry.name} 缺 useCase`)
    assert.ok(Array.isArray(entry.keywords) && entry.keywords.length > 0 && entry.keywords.every((k) => typeof k === 'string' && k.length > 0), `${entry.name} keywords 应非空字符串数组`)
    assert.ok(Array.isArray(entry.motifs), `${entry.name} motifs 应为数组`)
    assert.ok(typeof entry.notes === 'string' && entry.notes.length > 0, `${entry.name} 缺 notes`)
    assert.ok(Array.isArray(entry.limits) && entry.limits.length > 0 && entry.limits.every((l) => typeof l === 'string' && l.length > 0), `${entry.name} limits 应非空字符串数组`)
    assert.equal(typeof entry.risk?.webgl, 'boolean', `${entry.name} risk.webgl 应为布尔`)
    assert.ok(['低', '中', '高'].includes(entry.risk?.bakedText), `${entry.name} risk.bakedText 应为 低/中/高`)
    assert.ok(['小', '中', '大'].includes(entry.risk?.size), `${entry.name} risk.size 应为 小/中/大`)
    assert.equal(entry.thumb, `thumbs/${entry.name}.jpg`, `${entry.name} thumb 路径不符`)
    assert.equal(entry.upstream?.repo, 'doorlessai/explainer-video', `${entry.name} upstream.repo 不符`)
    assert.equal(entry.upstream?.slug, entry.slug, `${entry.name} upstream.slug 应与 slug 一致`)
    assert.match(String(entry.upstream?.commit ?? ''), COMMIT, `${entry.name} upstream.commit 应为 40 位 commit`)
    assert.match(String(entry.upstream?.sourceSha256 ?? ''), SHA256, `${entry.name} 应登记上游源文件 sha256`)
    const raw = await readFile(join(dir, entry.file), 'utf8')
    assert.match(raw, /data-wn-three/u, `${entry.name} 模板 HTML 缺 data-wn-three`)
  }
})

test('选型 CLI --kind 3d：固定场景镜（fixed scene）元数据/题材匹配/场景分段/调用方式/无 data-bind 标注，不混入 CSS 槽位', async () => {
  const { catalog } = await loadThreeCatalog()
  const entries = filterTemplates(catalog, { keywords: ['科普'] })
  assert.ok(entries.length >= 1, '关键词「科普」应命中至少一个固定场景镜')
  const text = formatThreeCandidates(catalog, entries)
  assert.match(text, /固定场景镜（fixed scene，\d+ 个）/u)
  assert.match(text, /topicMatch/u)
  assert.match(text, /不适用（notFor）/u)
  assert.match(text, /场景分段（sceneBeats）/u)
  assert.match(text, /题材不匹配不要硬套，改自写或不用/u)
  assert.match(text, /无 data-bind/u)
  assert.match(text, /WN-07 warning 是预期/u)
  assert.match(text, /web_write_shot_html\(\{ shotId, template: "ev-/u)
  for (const entry of entries) {
    assert.ok(text.includes(entry.name))
    assert.ok(text.includes(entry.titleZh), `输出应含中文名：${entry.titleZh}`)
    assert.ok(text.includes(entry.topicMatch[0]), `输出应含 topicMatch：${entry.name}`)
    assert.ok(text.includes(entry.notFor[0]), `输出应含 notFor：${entry.name}`)
    assert.ok(text.includes(entry.sceneBeats[0]), `输出应含 sceneBeats：${entry.name}`)
  }
  // 不出现 CSS 模板的槽位字段形态
  assert.ok(!/槽位：[^\n]*\bl\d\b/u.test(text), '固定场景镜输出不应混入 CSS 槽位 l2/l3')
  assert.equal(threeCallHint('ev-x'), 'web_write_shot_html({ shotId, template: "ev-x" })')
  const reminders = formatThreeReminders()
  for (const line of THREE_QUOTA_REMINDERS) assert.ok(reminders.includes(line))
  assert.match(reminders, /题材不匹配不要硬套，改自写或不用/u)
  assert.match(reminders, /按 1 种镜型计入整片视觉种类/u)

  const { stdout } = await run(process.execPath, [CLI, '--kind', '3d', '--keyword', '科普'])
  assert.match(stdout, /筛选条件（固定场景镜）/u)
  assert.match(stdout, /候选固定场景镜（fixed scene，/u)
  assert.match(stdout, /ev-kurzgesagt-cosmos/u)
  assert.match(stdout, /题材匹配（topicMatch）/u)
  assert.match(stdout, /不适用（notFor）/u)
  assert.match(stdout, /场景分段（sceneBeats）/u)
  assert.match(stdout, /题材不匹配不要硬套，改自写或不用/u)
  assert.match(stdout, /无 data-bind/u)
  assert.match(stdout, /web_write_shot_html\(\{ shotId, template: "ev-kurzgesagt-cosmos" \}\)/u)
  assert.match(stdout, /固定场景镜使用提醒/u)
})

test('选型 CLI --kind 3d --all --json 与 --all 文本输出；非法 --kind 报错非零', async () => {
  const { catalog } = await loadThreeCatalog()
  const json = await run(process.execPath, [CLI, '--kind', '3d', '--all', '--json'])
  const payload = JSON.parse(json.stdout)
  assert.equal(payload.kind, '3d')
  assert.equal(payload.candidates.length, catalog.templates.length)
  for (const candidate of payload.candidates) {
    assert.equal(candidate.hasDataBind, false)
    assert.equal(candidate.preflightNote, '无 data-bind，WN-07 warning 是预期')
    assert.match(candidate.call, /^web_write_shot_html\(\{ shotId, template: "ev-/u)
    assert.equal(candidate.kind, '3d')
    assert.equal(candidate.fixedScene, true)
    assert.ok(Array.isArray(candidate.topicMatch) && candidate.topicMatch.length > 0)
    assert.ok(Array.isArray(candidate.notFor) && candidate.notFor.length > 0)
    assert.ok(Array.isArray(candidate.sceneBeats) && candidate.sceneBeats.length > 0)
    assert.ok(Array.isArray(candidate.limits))
  }
  const text = await run(process.execPath, [CLI, '--kind', '3d', '--all'])
  assert.match(text.stdout, /固定场景镜（fixed scene）库全量（/u)
  assert.match(text.stdout, /候选固定场景镜（fixed scene，/u)

  const both = await run(process.execPath, [CLI, '--kind', 'all', '--json'])
  const bothJson = JSON.parse(both.stdout)
  assert.equal(bothJson.kind, 'all')
  assert.ok(bothJson.css.candidates.length >= 14, '--kind all 应包含 CSS 模板')
  assert.equal(bothJson.three.candidates.length, catalog.templates.length)
  const bothText = await run(process.execPath, [CLI, '--kind', 'all'])
  assert.match(bothText.stdout, /模板库全量（CSS \d+ 个 \+ 固定场景镜 \d+ 个）/u)
  assert.match(bothText.stdout, /整片配额提醒/u)
  assert.match(bothText.stdout, /固定场景镜使用提醒/u)

  await assert.rejects(
    run(process.execPath, [CLI, '--kind', 'bogus']),
    (error) => error.code === 1 && /--kind 只支持 css\|3d\|all/u.test(String(error.stderr)),
  )
})
