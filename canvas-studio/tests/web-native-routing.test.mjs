/**
 * T-32 路由判据进**描述层**（模型看到的第一手信息）。
 *
 * 为什么判据要写进 description 而不是只写在 skill 分册里：模型选工具时先读 description，
 * 分册是「读到了才会用」的二道信息。§2.4 的四条判据必须在这一层出现，否则「该走 Remotion
 * 的创意被 web-native 拦下」这类误判无法在选工具那一刻拦住。
 */
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const { defineWebNativeTools } = await import(resolve(HERE, '../lib/host-tools-web-native.js'))

/** 只取定义不需要真 registry（工厂在定义期不解引用 deps）。 */
function tools() {
  const stub = {
    registry: {
      projectsRoot: '/tmp',
      projectDir: () => '/tmp/p1',
      readCanvas: async () => ({ version: 4, nodes: [] }),
    },
    resolveProjectId: async () => 'p1',
    port: 1234,
  }
  return defineWebNativeTools(stub)
}

test('T-32 四个 web_* 工具都在（命名空间与 Remotion 隔离）', () => {
  const names = tools().map((tool) => tool.name).sort()
  assert.deepEqual(names, ['web_preview_open', 'web_render_shot', 'web_render_timeline', 'web_write_shot_html'])
})

test('T-32 `web_render_shot` 的描述层含 §2.4 四条判据原文', () => {
  const shot = tools().find((tool) => tool.name === 'web_render_shot')
  const d = String(shot.description)
  assert.match(d, /路由判据（§2\.4/u, '判据必须出现在描述层')
  for (const token of ['网页式排版', 'render_composition', '转场编排', '不要两条路线混拼']) {
    assert.ok(d.includes(token), `描述层缺判据要素「${token}」`)
  }
  assert.match(d, /list_templates/u, '要指出「有模板/配方/卡 ✅ 就走 Remotion」，而不是让模型凭直觉选边')
})

test('T-32 `web_write_shot_html` 明确「本通道只服务 web-native 路线」', () => {
  const write = tools().find((tool) => tool.name === 'web_write_shot_html')
  const d = String(write.description)
  assert.match(d, /路由判据（§2\.4）/u)
  assert.match(d, /只服务 web-native/u)
  assert.match(d, /绕开机器判定/u, '要点名「手写 HTML 不得用来绕开模板/配方的五判据」')
})

test('T-32 回执七字段在描述层被点名（模型知道该报什么）', () => {
  const shot = tools().find((tool) => tool.name === 'web_render_shot')
  assert.match(String(shot.description), /七字段/u)
  for (const field of ['预检', '帧数', '时长真值', '产物', '分辨率', '码率', '路线']) {
    assert.ok(String(shot.description).includes(field), `描述层缺回执字段「${field}」`)
  }
})
