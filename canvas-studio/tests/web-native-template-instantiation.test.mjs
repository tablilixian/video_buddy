/**
 * CV-539 · 脚本镜模板按名实例化（`web_write_shot_html({ template })`）行为测试。
 *
 * 守五件事：
 * 1. 白名单目录：`template-catalog` 只认 `ev-<slug>`、命中 catalog、路径不穿越；坏目录/坏名字在写盘前拒收。
 * 2. 正常实例化：按故事板镜长替换 `body[data-shot-seconds]`，落盘 `web-native/<shotId>/index.html`，
 *    回执含模板名 / 来源 slug+commit / 落点 / 字节数 / 最终镜长 / 逐条预检（WN-07 预期 warning、WN-02/WN-10 PASS）/ 下一步。
 * 3. `@file:` 拒收：不落盘、不返回假「预检全过」，错误文案指到 `template` 或完整 HTML。
 * 4. 参数互斥：`template` 与 `html` / `script` / `dataJson` 同传拒收；非 1920×1080 画幅拒收。
 * 5. 时长口径：缺省取故事板镜长；已实测镜（narrationMeasuredSec>0）显式传值不采用并按锁定值写入；未实测镜按显式值。
 *
 * 运行：corepack yarn workspace canvas-studio build && node --test tests/web-native-template-instantiation.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createStoryboard, emptyStoryboardSections } from '../lib/contracts/storyboard.js'
import { saveStoryboard } from '../lib/storyboard-store.js'
import { defineWebNativeTools, preflightRuleSummary } from '../lib/host-tools-web-native.js'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { runPreflight } from '../lib/web-native/preflight.js'
import { analyzeScriptPurity } from '../lib/web-native/rules/script-purity.js'
import {
  applyShotSecondsDeclaration,
  isSafeTemplateName,
  loadTemplateCatalog,
  resolveThreeTemplate,
  templateSourceLabel,
} from '../lib/web-native/template-catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURE = join(HERE, 'fixtures', 'web-native', 'template-catalog')
const TEMPLATES = join(HERE, '..', 'skills', 'canvas-studio-creation', 'references', 'code-video-3d-templates')
const COSMOS_NAME = 'ev-kurzgesagt-cosmos'

function shot(id, duration, over = {}) {
  return {
    id,
    duration,
    frames: Math.round(duration * 30),
    camera: '缓慢推进',
    visual: '画面',
    audio: '环境音',
    promptEn: 'prompt',
    backup: false,
    ...over,
  }
}

/** 清理临时项目目录：写入路径有后台 metrics 落盘（不 await），rmSync 可能撞 ENOTEMPTY，重试几次再认输。 */
async function removeDir(dir) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (error?.code !== 'ENOTEMPTY' || attempt === 19) throw error
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 25))
    }
  }
}

async function makeHarness(shots) {
  const dir = mkdtempSync(join(tmpdir(), 'wn-template-'))
  const storyboardFile = join(dir, 'storyboard.json')
  const sections = {
    ...emptyStoryboardSections(),
    '04_storyboard': { scenes: [{ id: 'S1', title: '开场', shots }] },
  }
  await saveStoryboard(
    { storyboardFile: () => storyboardFile },
    'p1',
    createStoryboard({
      projectId: 'p1', title: '测试片', meta: { genre: '科普短片', targetDuration: 20, aspect: '16:9' }, sections,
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
  const write = tools.find((tool) => tool.name === 'web_write_shot_html')
  const exec = { agent: { session: { header: { cwd: dir } } } }
  return { dir, write, exec }
}

test('模板白名单：名字形态 / 命中目录 / 路径穿越 / 目录缺失都在读盘写盘前拒收', async () => {
  assert.equal(isSafeTemplateName('ev-test-sample'), true)
  assert.equal(isSafeTemplateName('ev-a-1-2'), true)
  for (const bad of ['../ev-test-sample', 'ev-test-sample/../x', 'ev-test-sample.html', '/etc/passwd', 'test-sample', 'ev-..', 'ev-../x', '', 'ev-Test', 'ev-test_sample']) {
    assert.equal(isSafeTemplateName(bad), false, `非法模板名不该通过：${JSON.stringify(bad)}`)
  }

  const fixture = await resolveThreeTemplate('ev-test-sample', FIXTURE)
  assert.equal(fixture.entry.name, 'ev-test-sample')
  assert.equal(fixture.filePath, join(resolve(FIXTURE), 'ev-test-sample.html'))
  assert.match(fixture.html, /data-shot-seconds="10"/u)

  await assert.rejects(() => resolveThreeTemplate('ev-does-not-exist', FIXTURE), /未知脚本镜模板：ev-does-not-exist/u)
  await assert.rejects(() => resolveThreeTemplate('../ev-test-sample', FIXTURE), /模板名非法/u)
  await assert.rejects(() => resolveThreeTemplate('/etc/passwd', FIXTURE), /模板名非法/u)
  await assert.rejects(() => resolveThreeTemplate('ev-test-sample', join(FIXTURE, 'missing-dir')), /catalog\.json/u)

  const malformed = join(HERE, 'fixtures', 'web-native', 'template-catalog')
  const catalog = await loadTemplateCatalog(malformed)
  assert.equal(catalog.templates.length, 1)
  assert.equal(templateSourceLabel(catalog.templates[0]), 'doorlessai/explainer-video @ 54a75ec737d3 · slug test-sample')

  const replaced = applyShotSecondsDeclaration(fixture.html, 12.345)
  assert.match(replaced, /data-shot-seconds="12\.35"/u)
  assert.equal(replaced.replace('data-shot-seconds="12.35"', 'data-shot-seconds="10"'), fixture.html, '只改时长声明，其它字节不变')
  assert.throws(() => applyShotSecondsDeclaration('<body></body>', 10), /缺 data-shot-seconds/u)
})

test('web_write_shot_html({template})：按故事板镜长写入 + 回执含来源/落点/字节/逐条预检/下一步', async () => {
  const { dir, write, exec } = await makeHarness([shot('S1-Sh1', 20)])
  try {
    const templateHtml = readFileSync(join(TEMPLATES, `${COSMOS_NAME}.html`), 'utf8')
    const result = await write.execute({ shotId: 'S1-Sh1', template: COSMOS_NAME }, exec)
    const text = result.text
    const outPath = join(dir, 'web-native', 'S1-Sh1', 'index.html')
    const written = readFileSync(outPath, 'utf8')

    assert.match(text, /固定场景镜：`ev-kurzgesagt-cosmos`（来源：doorlessai\/explainer-video @ 54a75ec737d3 · slug kurzgesagt-cosmos/u)
    assert.ok(text.includes(`落点：\`${join(dir, 'web-native', 'S1-Sh1')}\``), `落点缺失：${text}`)
    assert.match(text, new RegExp(`HTML ${String(Buffer.byteLength(written))}B`, 'u'))
    assert.match(text, /最终 data-shot-seconds：20s/u)
    assert.match(text, /题材匹配检查：适用 .*白光.*；不适用 .*钻石火彩.*；场景分段 .*0–4\.5s.*题材不匹配不要硬套/u)
    assert.match(text, /预检逐条：.*WN-02 PASS/u)
    assert.match(text, /WN-07 WARNING（无 data-bind，预期）/u)
    assert.match(text, /WN-10 PASS/u)
    assert.match(text, /下一步：先 `web_preview_open\(\{ shotId, atFrame \}\)` 看三帧/u)
    assert.match(text, /web_render_shot\(\{ shotId, quality: "high" \}\)/u)
    assert.ok(!text.includes('`@file:` 是空的'))

    assert.match(written, /<body[^>]*data-shot-seconds="20"[^>]*data-wn-three/u)
    assert.equal(written, applyShotSecondsDeclaration(templateHtml, 20), '写入内容应为模板仅替换 data-shot-seconds')
    assert.equal(Buffer.byteLength(written), Buffer.byteLength(applyShotSecondsDeclaration(templateHtml, 20)))
    assert.ok(existsSync(join(dir, 'web-native', 'S1-Sh1', 'tokens.css')), '首次写入应生成 tokens.css')

    // 真正再跑一遍全规则预检：error 0，warning 仅 WN-07，WN-02/WN-10 真跑且 PASS，AST 纯度为空。
    const doc = await loadHtmlDocument(outPath)
    const preflight = runPreflight(doc, { canvas: { width: 1920, height: 1080 }, shotSeconds: 20, fps: 30 })
    assert.deepEqual(preflight.errors, [])
    assert.ok(preflight.warnings.length === 1 && /^WN-07\b/u.test(preflight.warnings[0]), preflight.warnings.join('\n'))
    for (const id of ['WN-02', 'WN-10']) {
      const rule = preflight.results.find((entry) => entry.id === id)
      assert.ok(rule !== undefined && rule.skipped !== true && rule.ok === true, `${id} 必须真跑且 PASS`)
    }
    assert.equal(preflightRuleSummary(preflight).includes('WN-07 WARNING（无 data-bind，预期）'), true)
    const scripts = [...written.matchAll(/<script>([\s\S]*?)<\/script>/gu)]
    assert.equal(scripts.length, 1)
    assert.deepEqual(analyzeScriptPurity(scripts[0][1]), [])
  } finally {
    await removeDir(dir)
  }
})

test('web_write_shot_html({template}) 拒收：未知模板 / 路径穿越 / @file: / 参数冲突 / 画幅越界，都不落盘', async () => {
  const { dir, write, exec } = await makeHarness([shot('S1-Sh1', 20)])
  try {
    for (const badTemplate of ['ev-missing-template', '../ev-kurzgesagt-cosmos', '/tmp/ev-kurzgesagt-cosmos']) {
      await assert.rejects(
        () => write.execute({ shotId: 'S1-Sh1', template: badTemplate }, exec),
        /模板名非法|未知脚本镜模板/u,
      )
    }
    let atFileError
    try {
      await write.execute({ shotId: 'S1-Sh1', html: '  @file:/Users/x/ev-kurzgesagt-cosmos.html\n' }, exec)
    } catch (cause) {
      atFileError = cause
    }
    assert.match(String(atFileError?.message ?? ''), /不解析文件引用（`@file:`）/u)
    assert.match(String(atFileError?.message ?? ''), /template: "ev-<slug>"/u)
    assert.match(String(atFileError?.message ?? ''), /完整 HTML 字符串/u)

    await assert.rejects(
      () => write.execute({ shotId: 'S1-Sh1', template: COSMOS_NAME, html: '<!DOCTYPE html><html><body></body></html>' }, exec),
      /参数互斥：`template` 不能与 `html`/u,
    )
    await assert.rejects(
      () => write.execute({ shotId: 'S1-Sh1', template: COSMOS_NAME, script: 'window.__wn3d={}' }, exec),
      /参数互斥：`template` 不能与 `script`/u,
    )
    await assert.rejects(
      () => write.execute({ shotId: 'S1-Sh1', template: COSMOS_NAME, dataJson: { a: 1 } }, exec),
      /参数互斥：`template` 不能与 `dataJson`/u,
    )
    await assert.rejects(
      () => write.execute({ shotId: 'S1-Sh1', template: COSMOS_NAME, width: 1080, height: 1920 }, exec),
      /画幅固定 1920×1080/u,
    )
    await assert.rejects(
      () => write.execute({ shotId: 'S1-Sh1', html: '   ', template: '   ' }, exec),
      /需要 `html`.*或 `template`/u,
    )
    assert.equal(existsSync(join(dir, 'web-native', 'S1-Sh1', 'index.html')), false, '所有拒收都不得落盘')
    assert.equal(existsSync(join(dir, 'web-native', 'S1-Sh1')), false, '拒收不得创建镜目录')
  } finally {
    await removeDir(dir)
  }
})

test('web_write_shot_html({template}) 时长：未实测镜按显式值；已实测锁定镜显式值不采用，写入锁定值', async () => {
  const { dir, write, exec } = await makeHarness([
    shot('S1-Sh1', 20),
    shot('S1-Sh2', 8.1, { narrationRef: 'V1', narrationMeasuredSec: 7.4 }),
  ])
  try {
    // 未实测镜：显式 shotSeconds 12 覆盖故事板 20，页面声明与回执一致
    const explicit = await write.execute({ shotId: 'S1-Sh1', template: COSMOS_NAME, shotSeconds: 12 }, exec)
    assert.match(explicit.text, /最终 data-shot-seconds：12s/u)
    assert.match(explicit.text, /ℹ 镜时长 12\.00s 与故事板当前镜长 20\.00s 不同（该镜尚未记录旁白实测，按传入值写入镜页）/u)
    assert.match(readFileSync(join(dir, 'web-native', 'S1-Sh1', 'index.html'), 'utf8'), /data-shot-seconds="12"/u)

    // 已实测锁定镜：显式 5 不采用，按故事板 8.1 写入
    const locked = await write.execute({ shotId: 'S1-Sh2', template: COSMOS_NAME, shotSeconds: 5 }, exec)
    assert.match(locked.text, /最终 data-shot-seconds：8\.1s/u)
    assert.match(locked.text, /镜时长按故事板实测锁定值 8\.10s 写入（传入 5\.00s 未采用/u)
    assert.match(readFileSync(join(dir, 'web-native', 'S1-Sh2', 'index.html'), 'utf8'), /data-shot-seconds="8\.1"/u)

    // 缺省（不传 shotSeconds）：取故事板当前镜长
    const implicit = await write.execute({ shotId: 'S1-Sh1', template: COSMOS_NAME }, exec)
    assert.match(implicit.text, /最终 data-shot-seconds：20s/u)
    assert.match(implicit.text, /⏱ 镜时长缺省取故事板当前镜长 20\.00s/u)
  } finally {
    await removeDir(dir)
  }
})

test('template 参数也受镜号故事板校验约束：故事板里没有的镜号直接拒收', async () => {
  const { dir, write, exec } = await makeHarness([shot('S1-Sh1', 20)])
  try {
    await assert.rejects(
      () => write.execute({ shotId: 'S1-Sh2', template: COSMOS_NAME }, exec),
      /S1-Sh2/u,
    )
    assert.equal(existsSync(join(dir, 'web-native', 'S1-Sh2', 'index.html')), false)
  } finally {
    await removeDir(dir)
  }
})

test('手写 HTML 分支的「下一步」回执同样要求三帧预览（session-bebec564 只开 1 帧）', async () => {
  const { dir, write, exec } = await makeHarness([shot('S1-Sh1', 20)])
  try {
    const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>t</title>'
      + '<style>body{margin:0;background:#101820;color:#fff}</style></head>'
      + '<body data-shot-seconds="20"><div style="position:absolute;inset:0;display:grid;place-items:center"><h1>测试镜</h1></div></body></html>'
    const result = await write.execute({ shotId: 'S1-Sh1', html }, exec)
    const text = result.text
    // 真机：手写分支回执只写「先 web_preview_open({ shotId }) 核对构图」，模型就每镜只开 1 帧。
    // 两个分支必须给同一口径（三帧 = 0 / 中段 / 末段前）。
    assert.match(text, /下一步：先 `web_preview_open\(\{ shotId, atFrame \}\)` 看三帧（0 \/ 中段 \/ 末段前）/u)
  } finally {
    await removeDir(dir)
  }
})
