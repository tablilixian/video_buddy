/**
 * CV-502 · N5：脚本化改稿自动复检。
 *
 * 真机 T6 S25：`python3 s2-gen.py && cp s2-dial.html ../web-native/shot-02/index.html`；
 * T6 S45：页面 18 处 data-bind，data.json 缺 `lbAxis` ⇒ 整页不注入、18 处 `___` 入片。
 * 下面的夹具就是这两个形状。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib')
const {
  clearScriptRecheckCache, detectShotIdsInPath, detectShotIdsInText, detectTouchedShots, recheckShot, recheckTouchedShots,
} = await import(join(LIB, 'web-native/script-recheck.js'))

const HTML = `<!DOCTYPE html><html><body data-canvas="1920x1080" data-shot-seconds="6">
  <div data-bind="title">___</div>
  <div data-bind="lbAxis">___</div>
</body></html>`

async function makeShot(dir, { html = HTML, data = { title: '日晷' }, tokens = null } = {}) {
  const shotDir = join(dir, 'web-native', 'shot-02')
  await mkdir(shotDir, { recursive: true })
  await writeFile(join(shotDir, 'index.html'), html, 'utf8')
  if (data !== null) await writeFile(join(shotDir, 'data.json'), JSON.stringify(data), 'utf8')
  if (tokens !== null) await writeFile(join(shotDir, 'tokens.css'), tokens, 'utf8')
  return shotDir
}

test('N5 触发识别：真机四条 cp / python 改稿全部命中，只读命令不触发', () => {
  const real = [
    'cd "/p/build" && python3 s2-gen.py && cp s2-dial.html "../web-native/shot-02/index.html" && echo copied',
    'cd "/p/build" && python3 - <<\'PY\'\nimport pathlib\np=pathlib.Path("s2-dial.html"); p.write_text("x")\nPY\ncp s2-dial.html "../web-native/shot-02/index.html"',
    'cd "/p/web-native/shot-02" && python3 - <<\'PY\'\np.write_text("x")\nPY',
    'cd "/p" && python3 - <<\'PY\'\np=pathlib.Path("web-native/shot-02/index.html"); p.write_text("x")\nPY',
  ]
  for (const command of real) {
    assert.ok(detectTouchedShots(command).includes('shot-02'), `没命中：${command.slice(0, 80)}`)
  }

  // 只读命令零触发（不制造噪音）。
  assert.deepEqual(detectTouchedShots('cat ../web-native/shot-02/index.html'), [])
  assert.deepEqual(detectTouchedShots('grep -c hlab ../web-native/shot-02/index.html'), [])
  assert.deepEqual(detectTouchedShots('ffprobe web-native/shot-02/index.html'), [])

  // 一条命令改两镜 ⇒ 顺序去重。
  assert.deepEqual(
    detectTouchedShots('cp a.html web-native/shot-02/index.html && cp b.json web-native/shot-03/data.json'),
    ['shot-02', 'shot-03'],
  )
  // write / edit 工具走另一种识别（工具本身就是写入）。
  assert.deepEqual(detectShotIdsInText('/p/web-native/shot-04/index.html'), ['shot-04'])
  assert.deepEqual(detectShotIdsInText('/p/build/fixvars.mjs'), [])
  // cwd 已在镜目录、只写裸文件名也要认。
  assert.deepEqual(detectShotIdsInPath('index.html', '/p/web-native/shot-05'), ['shot-05'])
  assert.deepEqual(detectShotIdsInPath('index.html', '/p/build'), [])
})

test('N5 复检：缺键 ⇒ 点名 lbAxis + 整页不会注入；补齐 ⇒ 全过', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-recheck-'))
  try {
    await makeShot(dir)
    const bad = await recheckShot({ projectDir: dir, shotId: 'shot-02' })
    assert.equal(bad.htmlExists, true)
    assert.equal(bad.ok, false)
    assert.equal(bad.binds, 2)
    assert.equal(bad.injectable, 1)
    assert.deepEqual(bad.missing, ['lbAxis'])
    assert.match(bad.lines.join('\n'), /lbAxis/u)
    assert.match(bad.lines.join('\n'), /整页不会注入/u)
    assert.match(bad.compact, /缺 lbAxis/u)

    await writeFile(join(dir, 'web-native', 'shot-02', 'data.json'), JSON.stringify({ title: '日晷', lbAxis: '表' }), 'utf8')
    const good = await recheckShot({ projectDir: dir, shotId: 'shot-02' })
    assert.equal(good.ok, true, good.lines.join('\n'))
    assert.equal(good.injectable, 2)
    assert.match(good.compact, /2\/2/u)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('N5 复检：data.json 坏文件 / 缺失 / 静态镜三种边界', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-recheck-edge-'))
  try {
    await makeShot(dir, { data: null })
    const missingData = await recheckShot({ projectDir: dir, shotId: 'shot-02' })
    assert.equal(missingData.ok, false)
    assert.match(missingData.lines.join('\n'), /没有 data\.json/u)

    await writeFile(join(dir, 'web-native', 'shot-02', 'data.json'), '{oops', 'utf8')
    const broken = await recheckShot({ projectDir: dir, shotId: 'shot-02' })
    assert.equal(broken.ok, false)
    assert.match(broken.lines.join('\n'), /不是合法 JSON/u)

    // 静态镜：没有 data-bind、没有 data.json ⇒ 不判红。
    await rm(join(dir, 'web-native', 'shot-02', 'data.json'), { force: true })
    await makeShot(dir, { html: '<html><body data-canvas="1920x1080" data-shot-seconds="6">静态画面</body></html>', data: null })
    const staticShot = await recheckShot({ projectDir: dir, shotId: 'shot-02' })
    assert.equal(staticShot.ok, true)
    assert.equal(staticShot.binds, 0)
    assert.match(staticShot.compact, /静态镜/u)

    // 镜页不存在：跳过（不伪造结论）。
    const absent = await recheckShot({ projectDir: dir, shotId: 'shot-09' })
    assert.equal(absent.htmlExists, false)
    assert.deepEqual(absent.lines, [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('N5 指纹去重：文件没变不重复贴；改了就重新复检', async () => {
  clearScriptRecheckCache()
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-recheck-cache-'))
  try {
    await makeShot(dir)
    const first = await recheckTouchedShots({ projectDir: dir, shotIds: ['shot-02'] })
    assert.ok(first.length > 0)
    const again = await recheckTouchedShots({ projectDir: dir, shotIds: ['shot-02'] })
    assert.deepEqual(again, [], '同一版不重复贴')

    await writeFile(join(dir, 'web-native', 'shot-02', 'data.json'), JSON.stringify({ title: '日晷', lbAxis: '表' }), 'utf8')
    const changed = await recheckTouchedShots({ projectDir: dir, shotIds: ['shot-02'] })
    assert.ok(changed.length > 0, '文件改了必须重新复检')
    assert.match(changed.join('\n'), /预检全过/u)
  } finally {
    clearScriptRecheckCache()
    await rm(dir, { recursive: true, force: true })
  }
})

test('N5 反向变异：删掉写入意图判据 ⇒ 只读命令也会触发，断言必须红', () => {
  const command = 'cat ../web-native/shot-02/index.html'
  const mutated = /web-native\/([A-Za-z0-9_-]+)\//u.exec(command)?.[1]
  assert.equal(mutated, 'shot-02', '变异前提：不做写入意图判断时能抓到镜')
  let caught = false
  try {
    assert.deepEqual(detectTouchedShots(command), ['shot-02'])
  } catch {
    caught = true
  }
  assert.equal(caught, true, '只读命令必须零触发')
})

test('N5 预览接线：web_preview_open 必须跑注入自检（预览不经过渲染前预检）', () => {
  const source = readFileSync(resolve(HERE, '../src/host-tools-web-native.ts'), 'utf8')
  const start = source.indexOf("name: 'web_preview_open'")
  const end = source.indexOf("name: 'web_render_timeline'")
  assert.ok(start >= 0 && end > start)
  const body = source.slice(start, end)
  assert.match(body, /recheckShot\(/u, '预览必须调 recheckShot')
  assert.match(body, /recheck\.compact/u, '预览回执必须带注入自检那一行')
})

// ── 接线：bash / write 成功后在原结果尾部追加复检；只读与失败零变化 ──
test('N5 接线：bash cp 改镜页 / write 改 index.html 都会触发；只读与失败不触发', async () => {
  const { registerBashCommandPolicy } = await import(join(LIB, 'bash-command-policy.js'))
  clearScriptRecheckCache()
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-recheck-mw-'))
  try {
    await makeShot(root)
    const handlers = new Map()
    const ctx = {
      effect: (setup) => setup(),
      root: { on: (event, handler) => { handlers.set(event, handler) } },
      logger: { warn: () => {} },
    }
    registerBashCommandPolicy(ctx, { projectDirOf: async () => root })
    const execute = handlers.get('tools/execute')
    const ok = { text: 'Command finished with exit code 0' }
    const run = async (name, args, result = ok) => execute(
      { name, arguments: args, agent: { session: { header: { cwd: '/x' } } } },
      async () => result,
    )

    const bash = await run('bash', { command: 'cp gen.html web-native/shot-02/index.html' })
    assert.match(bash.text, /脚本改稿复检 · shot-02/u)
    assert.match(bash.text, /lbAxis/u)

    const readOnly = await run('bash', { command: 'cat web-native/shot-02/index.html' })
    assert.equal(readOnly, ok, '只读命令零变化（同一个对象引用）')

    // 指纹没变：同一条命令再跑一次也不重复贴长文。
    const again = await run('bash', { command: 'cp other.html web-native/shot-02/index.html' })
    assert.equal(again, ok, '同一版不重复贴（同一个对象引用）')

    // write 工具真的改了盘上文件 ⇒ 必须复检（新增一个缺键）。
    const filePath = join(root, 'web-native', 'shot-02', 'index.html')
    const nextHtml = HTML.replace('</body>', '<div data-bind="extra">___</div></body>')
    const write = await execute(
      { name: 'write', arguments: { file_path: filePath, content: nextHtml }, agent: { session: { header: { cwd: '/x' } } } },
      async () => {
        await writeFile(filePath, nextHtml, 'utf8')
        return ok
      },
    )
    assert.match(write.text, /脚本改稿复检 · shot-02/u)
    assert.match(write.text, /extra/u)

    const failed = await run('bash', { command: 'cp gen.html web-native/shot-02/index.html' }, { isError: true })
    assert.equal(failed.isError, true)
  } finally {
    clearScriptRecheckCache()
    await rm(root, { recursive: true, force: true })
  }
})
