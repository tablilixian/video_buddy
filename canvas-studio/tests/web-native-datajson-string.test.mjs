/**
 * 2026-12-16 隆兴寺会话（session-077ac5a7）P1：`web_write_shot_html.dataJson`
 * 必须接受「对象」与「对象的 JSON 字符串」两种形态（字符串自动解析，非法串可读拒收）。
 *
 * 事故：模型把 dataJson 传成 `"{\"t\":\"x\"}"`，schema 只允许 object ⇒ 框架
 * `ToolArgsError` 被错误边界吞成 CS-UNC-000「内部错误」⇒ 9 连败耗尽 S2 额度、零镜产出。
 * 与 CV-496 的 assetSlots/slots 同款修法：oneOf 放行字符串进 execute，再由
 * `normalizeObjectContainerParam` 归一 / 可读拒收。
 *
 * 反向变异：把 schema 改回 `type:'object'` 或删掉 execute 里的归一调用 ⇒ 前两条必红。
 * 直连 Host tsc 产物 `lib/*.js`；定向跑：node --test tests/web-native-datajson-string.test.mjs。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const LIB = resolve(HERE, '../lib')

const { defineWebNativeTools } = await import(join(LIB, 'host-tools-web-native.js'))
const { wrapStudioToolDefinition } = await import(join(LIB, 'tool-error-boundary.js'))
await import(join(LIB, 'errors/catalog.js'))

const PAGE = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>t</title></head>'
  + '<body data-canvas="1920x1080" data-shot-seconds="4">'
  + '<div><span data-bind="title">___</span></div></body></html>'

function writeToolFor(projectDir) {
  const tools = defineWebNativeTools({
    registry: {
      projectDir: () => projectDir,
      storyboardFile: () => join(projectDir, 'storyboard.json'),
      readCanvas: async () => ({ version: 1, nodes: [] }),
    },
    resolveProjectId: async () => 'p1',
    port: 43219,
  })
  const tool = tools.find((entry) => entry.name === 'web_write_shot_html')
  assert.ok(tool, 'web_write_shot_html 必须存在')
  return wrapStudioToolDefinition(tool)
}

const exec = () => ({ name: 'web_write_shot_html', agent: { session: { header: { cwd: '/tmp' } } }, signal: { aborted: false } })

test('dataJson 传 JSON 字符串：schema 放行 + 自动解析落盘（不再触发 ToolArgsError）', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-datajson-str-'))
  try {
    const tool = writeToolFor(projectDir)
    const out = await tool.execute(
      { shotId: 'S1-Sh1', html: PAGE, dataJson: JSON.stringify({ title: '竖屏' }) },
      exec(),
    )
    assert.equal(typeof out.text, 'string')
    assert.match(out.text, /已写入 p1\/S1-Sh1/u)
    const disk = JSON.parse(await readFile(join(projectDir, 'web-native', 'S1-Sh1', 'data.json'), 'utf8'))
    assert.deepEqual(disk, { title: '竖屏' }, 'data.json 必须与字符串解析出的对象一致')
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('dataJson 传非法 JSON 字符串：可读拒收，指名参数与正确形态', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-datajson-bad-'))
  try {
    const tool = writeToolFor(projectDir)
    await assert.rejects(
      () => tool.execute({ shotId: 'S1-Sh1', html: PAGE, dataJson: '{title:' }, exec()),
      (err) => {
        assert.equal(err.code, 'CS-USER-ERR')
        assert.match(err.message, /dataJson/u)
        assert.match(err.message, /不是合法的对象 JSON/u)
        return true
      },
    )
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})

test('dataJson 传对象：原路径不变（回归）', async () => {
  const projectDir = await mkdtemp(join(tmpdir(), 'cs-wn-datajson-obj-'))
  try {
    const tool = writeToolFor(projectDir)
    const out = await tool.execute(
      { shotId: 'S1-Sh1', html: PAGE, dataJson: { title: '对象直传' } },
      exec(),
    )
    assert.match(out.text, /已写入 p1\/S1-Sh1/u)
    const disk = JSON.parse(await readFile(join(projectDir, 'web-native', 'S1-Sh1', 'data.json'), 'utf8'))
    assert.deepEqual(disk, { title: '对象直传' })
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
})
