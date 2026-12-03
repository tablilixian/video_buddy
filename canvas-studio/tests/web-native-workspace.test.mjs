import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = resolve(HERE, 'fixtures/web-native')
const LIB = resolve(HERE, '../lib/web-native')

const { writeShot, readShot, readShotDeclaration, shotPaths, assertSafeSegment } = await import(join(LIB, 'workspace.js'))
const { bindingSites } = await import(join(LIB, 'rules/bindings.js'))

const CANVAS = { width: 1920, height: 1080 }

async function freshRoot() {
  return mkdtemp(join(tmpdir(), 'cs-wn-ws-'))
}

async function cleanHtml() {
  return readFile(join(FIXTURES, 'accept', 'clean.html'), 'utf8')
}

test('T-39 正常写入：落 index.html + data.json + tokens.css，预检全过，回执带绑定摘要', async () => {
  const root = await freshRoot()
  try {
    // `clean.html` 里那个 `<img src="./pic.png">` 是用户素材；`tokens.css` + 字体由
    // writeShot 首次写入时自动落（scaffold），所以只需把 pic.png 放进镜页目录。
    const shotDir = join(root, 'p1', 'web-native', 'shot-01')
    await mkdir(shotDir, { recursive: true })
    await copyFile(join(FIXTURES, 'accept', 'pic.png'), join(shotDir, 'pic.png'))

    const html = await cleanHtml()
    const result = await writeShot({
      projectDir: join(root, 'p1'),
      projectId: 'p1',
      shotId: 'shot-01',
      currentProjectId: 'p1',
      html,
      data: { title: '凌晨三点的门外人', subtitle: '第一镜' },
      shotSeconds: 6,
      canvas: CANVAS,
    })
    assert.equal(result.ok, true, `预检未过：${result.preflight.errors.join(' | ')}`)
    assert.ok(existsSync(join(result.shotDir, 'index.html')))
    assert.ok(existsSync(join(result.shotDir, 'tokens.css')), '首次写入应自动生成 tokens.css')
    assert.ok(existsSync(join(result.shotDir, 'fonts', 'noto-sans-sc-400.woff2')), '随包字体应落进镜页目录')
    assert.equal(result.scaffolded, true)
    assert.ok(result.htmlBytes > 1000)
    assert.equal(result.bindings?.injected, 2)
    assert.match(result.note, /已写入/u)
    assert.match(result.note, /预检全过/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 幂等：二次写入不重生成 tokens.css（改主题不许隐式生效）', async () => {
  const root = await freshRoot()
  try {
    const first = await writeShot({
      projectDir: join(root, 'p1'), projectId: 'p1', shotId: 's1',
      html: '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>',
      theme: { themeId: 'cold-tech' },
    })
    assert.equal(first.scaffolded, true)
    const css = await readFile(join(first.shotDir, 'tokens.css'), 'utf8')
    const second = await writeShot({
      projectDir: join(root, 'p1'), projectId: 'p1', shotId: 's1',
      html: '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>x</body></html>',
      theme: { themeId: 'warm-ember' },
    })
    assert.equal(second.scaffolded, false, '第二次写入不该再生成 tokens.css')
    assert.equal(await readFile(join(second.shotDir, 'tokens.css'), 'utf8'), css, 'tokens.css 被覆盖了')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 应拒：`../` 段 —— 抛错且**不落盘**', async () => {
  const root = await freshRoot()
  try {
    for (const badShot of ['../escape', 'a/../../b', '..']) {
      await assert.rejects(
        () => writeShot({ projectDir: join(root, 'p1'), projectId: 'p1', shotId: badShot, html: '<html></html>' }),
        (error) => {
          assert.match(String(error.message), /shotId 非法/u, `对 ${badShot} 的报错不对：${String(error.message)}`)
          return true
        },
      )
    }
    // 任何一层都不该在外面造出目录。
    assert.equal(existsSync(join(root, 'escape')), false)
    assert.equal(existsSync(join(root, 'p1')), false, '被拒的请求连项目目录都不该建')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 应拒：`%2e%2e%2f` 编码穿越 / 绝对路径 / 反斜杠 / NUL', async () => {
  const root = await freshRoot()
  try {
    for (const bad of ['%2e%2e%2fetc', '/etc/passwd', 'a\\b', 'a\u0000b']) {
      await assert.rejects(
        () => writeShot({ projectDir: join(root, 'p1'), projectId: 'p1', shotId: bad, html: '<html></html>' }),
        (error) => {
          assert.match(String(error.message), /非法|穿越/u)
          return true
        },
      )
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 应拒：软链逃逸 —— 目录已存在且指向项目外', async () => {
  const root = await freshRoot()
  const outside = await mkdtemp(join(tmpdir(), 'cs-wn-outside-'))
  try {
    // 先把 `web-native/<sid>` 造成指向项目外的软链，再写。
    const shotParent = join(root, 'p1', 'web-native')
    await mkdir(shotParent, { recursive: true })
    await symlink(outside, join(shotParent, 'shot-01'))
    await assert.rejects(
      () => writeShot({ projectDir: join(root, 'p1'), projectId: 'p1', shotId: 'shot-01', html: '<html></html>' }),
      (error) => {
        assert.match(String(error.message), /软链|项目外/u)
        return true
      },
    )
    // 关键：外面那个目录里不许出现 index.html。
    assert.equal(existsSync(join(outside, 'index.html')), false, '软链逃逸写到了项目外的目录')
  } finally {
    await rm(root, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})

test('T-39 应拒：跨项目写入（当前项目 ≠ 目标项目）', async () => {
  const root = await freshRoot()
  try {
    await assert.rejects(
      () => writeShot({
        projectDir: join(root, 'p1'),
        projectId: 'p2',
        shotId: 'shot-01',
        currentProjectId: 'p1',
        html: '<html></html>',
      }),
      (error) => {
        assert.match(String(error.message), /跨项目写入被拒/u)
        return true
      },
    )
    assert.equal(existsSync(join(root, 'p2')), false, '跨项目请求不该建任何目录')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 判据：预检 FAIL **仍然写入**，但回执 ok:false 且带未过规则', async () => {
  const root = await freshRoot()
  try {
    const html = await readFile(join(FIXTURES, 'reject', 'wn01-external.html'), 'utf8')
    const result = await writeShot({
      projectDir: join(root, 'p1'),
      projectId: 'p1',
      shotId: 'shot-bad',
      html,
      shotSeconds: 6,
      canvas: CANVAS,
    })
    assert.equal(result.ok, false, 'WN-01 应拒样本写进去后预检必须给出 error')
    // 文件真的在盘上 —— 改稿循环依赖这一点。
    assert.ok(existsSync(join(result.shotDir, 'index.html')))
    assert.match(result.note, /预检未过/u)
    assert.match(result.note, /WN-01/u, '回执要带出是哪条规则')
    assert.match(result.note, /不会被渲染/u, '要明说「不会渲」而不是留着让人猜')
    assert.ok(result.preflight.errors.length > 0)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 判据：三镜连写后 WN-07 无残留（data 齐全时）', async () => {
  const root = await freshRoot()
  try {
    const runs = [
      { shotId: 'shot-01', data: { hero: { title: '凌晨三点的门外人' }, kpi_value: 42, kpi_unit: '%' } },
      { shotId: 'shot-02', data: { hero: { title: '门缝里的光' }, kpi_value: 3, kpi_unit: '次' } },
      { shotId: 'shot-03', data: { hero: { title: '旧照片' }, kpi_value: 1998, kpi_unit: '年' } },
    ]
    for (const run of runs) {
      const html = '<!DOCTYPE html><html><head><meta charset="UTF-8">'
        + '<link rel="stylesheet" href="./tokens.css"><style>'
        + 'html,body{margin:0;width:1920px;height:1080px;overflow:hidden;background:var(--wn-color-bg)}'
        + '.t{animation:fade 4s linear forwards}@keyframes fade{from{opacity:0}to{opacity:1}}'
        + '</style></head><body data-canvas="1920x1080" data-shot-seconds="5">'
        + '<h1 class="t" data-bind="hero.title">___</h1>'
        + '<p data-bind="kpi_value">___</p><p data-bind="kpi_unit">___</p>'
        + '</body></html>'
      const result = await writeShot({
        projectDir: join(root, 'p1'),
        projectId: 'p1',
        shotId: run.shotId,
        currentProjectId: 'p1',
        html,
        data: run.data,
        shotSeconds: 5,
        canvas: CANVAS,
      })
      const wn07 = result.preflight.results.find((entry) => entry.id === 'WN-07')
      assert.equal(wn07.ok, true, `${run.shotId} 的 WN-07 未过：${wn07.detail}`)
      assert.equal(wn07.severity, 'error')
      // 注入侧也要能全注上（与预检同结论）。
      assert.equal(result.bindings.injected, 3, `${run.shotId} 只注入了 ${String(result.bindings.injected)} 个`)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 读回：writeShot 写的东西能被 readShot 原样读回', async () => {
  const root = await freshRoot()
  try {
    const html = await cleanHtml()
    await writeShot({
      projectDir: join(root, 'p1'), projectId: 'p1', shotId: 's1', html,
      data: { title: '标题', note: '说明' }, shotSeconds: 6, canvas: CANVAS,
    })
    const back = await readShot({ projectDir: join(root, 'p1'), projectId: 'p1', shotId: 's1' })
    assert.equal(back.html, html)
    assert.match(String(back.data), /"title": "标题"/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 路径：shotPaths 的 urlPath 与 S1 路由同形（盘路径只由 projectDir 决定）', () => {
  // CV-500 P0-1：项目目录名（标题 sanitize）与 projectId 无关 —— 这里故意用中文目录名。
  const paths = shotPaths('/data/projects/我的产品片', 'p1', 'shot-01')
  assert.equal(paths.urlPath, '/canvas-studio/web-native/p1/shot-01/index.html')
  assert.ok(paths.htmlPath.endsWith('/我的产品片/web-native/shot-01/index.html'),
    `盘路径必须挂在 projectDir 下：${paths.htmlPath}`)
  assert.ok(!paths.htmlPath.includes('/p1/'), '盘路径不许再按 projectId 拼（真机孤儿目录根因）')
  assert.ok(paths.dataPath.endsWith('/data.json'))
})

test('T-39 P0-1 落点判据：writeShot 落 projectDir，不落 projects/<projectId>（真机孤儿目录根因）', async () => {
  const root = await freshRoot()
  try {
    // registry 的 dir 是标题 sanitize 目录（如「我的产品片」），与 projectId 'p1' 完全不同名。
    const projectDir = join(root, '我的产品片')
    const result = await writeShot({
      projectDir, projectId: 'p1', shotId: 's1',
      html: '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body></body></html>',
    })
    assert.ok(existsSync(join(result.shotDir, 'index.html')), 'index.html 必须落在 projectDir 下')
    assert.ok(existsSync(join(projectDir, 'web-native', 's1', 'tokens.css')), '脚手架也必须跟 projectDir')
    // 旧签名按 projectId 拼路径 ⇒ 会造出 projects/p1 孤儿目录 —— 这里钉死它不许再出现。
    assert.equal(existsSync(join(root, 'p1')), false, '不许按 projectId 造目录（真机孤儿目录根因）')
    const back = await readShot({ projectDir, projectId: 'p1', shotId: 's1' })
    assert.match(String(back.html), /<!DOCTYPE html>/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('T-39 段名规则：合法段放行、非法段抛错（与路由同一份 pattern）', () => {
  for (const good of ['p1', 'shot-01', 'a_b', 'A1']) assert.doesNotThrow(() => assertSafeSegment('id', good))
  for (const bad of ['', '.', '..', 'a b', 'a/b', '中文', 'x'.repeat(65)]) {
    assert.throws(() => assertSafeSegment('id', bad), /非法|穿越/u, `${bad} 本该被拒`)
  }
})

test('T-39 绑定残留：data 缺键时回执说明「注入无法完成」，且 WN-07 判红', async () => {
  const root = await freshRoot()
  try {
    const html = await readFile(join(FIXTURES, 'accept', 'wn07-bind.html'), 'utf8')
    const result = await writeShot({
      projectDir: join(root, 'p1'),
      projectId: 'p1',
      shotId: 's1',
      html,
      data: { kpi_value: 1 },
      shotSeconds: 4,
      canvas: CANVAS,
    })
    assert.equal(result.ok, false)
    assert.match(result.bindings.note, /缺 2 个 token/u)
    const wn07 = result.preflight.results.find((entry) => entry.id === 'WN-07')
    assert.equal(wn07.ok, false)
    assert.match(String(wn07.detail), /kpi_label/u)
    // 页面里三个绑定点仍在（注入不落盘，改数据不必重写 HTML）。
    assert.equal(bindingSites(await readFile(join(result.shotDir, 'index.html'), 'utf8')).length, 3)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ── 2026-12-03 复查：工具层拼 shell URL 时把画幅写死成 1920×1080 ──
// 竖屏镜（1080×1920）被塞进横屏 iframe：镜页按自己的 body 排版，超出部分不可见，
// 而几何断言照样过（它比的是 shell 的 innerWidth 与渲染计划）⇒ 静默裁掉下半截。
test('画幅声明：竖屏镜读回 1080×1920 与 data-shot-seconds（拼 shell URL 的唯一依据）', async () => {
  const root = await freshRoot()
  try {
    const dir = join(root, 'p1', 'web-native', 'shot-v')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'index.html'),
      '<!DOCTYPE html><html><head><style>html,body{width:1080px;height:1920px;margin:0}</style></head>'
      + '<body data-canvas="1080x1920" data-shot-seconds="4"></body></html>', 'utf8')
    const declaration = await readShotDeclaration({ projectDir: join(root, 'p1'), projectId: 'p1', shotId: 'shot-v' })
    assert.deepEqual(declaration.canvas, { width: 1080, height: 1920 }, '必须读到竖屏画幅，不能回退出厂横屏')
    assert.equal(declaration.shotSeconds, 4)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('画幅声明：页面不存在时两字段都缺省（调用方回退出厂值，不抛）', async () => {
  const root = await freshRoot()
  try {
    const declaration = await readShotDeclaration({ projectDir: join(root, 'p1'), projectId: 'p1', shotId: 'ghost' })
    assert.equal(declaration.canvas, undefined)
    assert.equal(declaration.shotSeconds, undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
