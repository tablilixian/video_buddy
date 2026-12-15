/**
 * 镜号与已落地故事板对账（2026-12-15，session-3db418cc 真机）。
 *
 * 真机故事板镜号 `S1-Sh1`，模型先写小写 `s1-sh1` 三镜并出片，再花两条 120s 超时的
 * `cd ... && mv` 改名。这里钉住：
 * ① 纯判定：大小写不符 / 不在表里都拒收并给出正确镜号；
 * ② 工具接线：`web_write_shot_html` / `web_render_shot` / `web_preview_open` /
 *    `web_render_timeline` 在落盘 / 渲染前就拒收，不产生小写目录。
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib')
const { judgeShotIdAgainstStoryboard } = await import(join(LIB, 'web-native/shot-id.js'))
const { defineWebNativeTools } = await import(join(LIB, 'host-tools-web-native.js'))
const { createStoryboard, emptyStoryboardSections } = await import(join(LIB, 'contracts/storyboard.js'))
const { saveStoryboard } = await import(join(LIB, 'storyboard-store.js'))

test('镜号判定：逐字一致放行；大小写不符拒收并给出正确镜号；不在表里列出现有镜号', () => {
  const ids = ['S1-Sh1', 'S1-Sh2']
  assert.deepEqual(judgeShotIdAgainstStoryboard('S1-Sh1', ids), { ok: true })
  const caseMismatch = judgeShotIdAgainstStoryboard('s1-sh1', ids)
  assert.equal(caseMismatch.ok, false)
  assert.equal(caseMismatch.kind, 'case-mismatch')
  assert.equal(caseMismatch.correct, 'S1-Sh1')
  assert.match(caseMismatch.note, /S1-Sh1/u)

  const unknown = judgeShotIdAgainstStoryboard('S9-Sh9', ids)
  assert.equal(unknown.ok, false)
  assert.equal(unknown.kind, 'unknown')
  assert.match(unknown.note, /S1-Sh1、S1-Sh2/u)
})

test('镜号判定：没有故事板镜号（空表）时不设第二道门', () => {
  assert.deepEqual(judgeShotIdAgainstStoryboard('anything', []), { ok: true })
})

test('工具接线：四个 web_* 工具在故事板镜号大小写不符时直接拒收（不落小写目录）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wn-shot-id-'))
  const storyboardFile = join(dir, 'storyboard.json')
  const sections = emptyStoryboardSections()
  sections['04_storyboard'].scenes.push({
    id: 'S1',
    title: '开场',
    shots: [{
      id: 'S1-Sh1', duration: 5, frames: 150, camera: '固定',
      visual: 'v', audio: 'a', backup: false,
    }],
  })
  await saveStoryboard(
    { storyboardFile: () => storyboardFile },
    'p1',
    createStoryboard({
      projectId: 'p1', title: '测试片',
      meta: { genre: '科普短片', targetDuration: 5, aspect: '16:9' },
      sections,
    }),
  )
  const registry = {
    storyboardFile: () => storyboardFile,
    projectDir: () => dir,
    readCanvas: async () => ({ version: 4, nodes: [] }),
    assetsDir: () => join(dir, 'assets'),
    list: async () => [{ id: 'p1', name: '测试', dir }],
    getProject: async () => ({ id: 'p1', plan: {} }),
  }
  const tools = defineWebNativeTools({ registry, resolveProjectId: async () => 'p1', port: 1234 })
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  const exec = { agent: { session: { header: { cwd: dir } } } }
  try {
    await assert.rejects(
      () => byName.get('web_write_shot_html').execute({ shotId: 's1-sh1', html: '<!DOCTYPE html><html></html>' }, exec),
      /大小写不一致.*S1-Sh1/u,
    )
    await assert.rejects(
      () => byName.get('web_render_shot').execute({ shotId: 's1-sh1' }, exec),
      /大小写不一致.*S1-Sh1/u,
    )
    await assert.rejects(
      () => byName.get('web_preview_open').execute({ shotId: 's1-sh1' }, exec),
      /大小写不一致.*S1-Sh1/u,
    )
    await assert.rejects(
      () => byName.get('web_render_timeline').execute({ shotIds: ['s1-sh1'] }, exec),
      /大小写不一致.*S1-Sh1/u,
    )
    await assert.rejects(
      () => byName.get('web_render_timeline').execute({ shotIds: ['S1-Sh1'], narrations: [{ path: join(dir, 'a.mp3'), shotId: 's1-sh1' }] }, exec),
      /大小写不一致：应逐字写 `S1-Sh1`/u,
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
