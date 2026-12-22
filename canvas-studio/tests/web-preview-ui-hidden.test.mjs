/**
 * 2026-12-22 用户验收：不再向用户显示「网页预览」弹层与入口。
 *
 * 只断展示面接线，不删 `WebPreviewModal.tsx` / `web-preview-store.ts` /
 * `web-preview-capture.ts` 与 `web_preview_open` 工具能力 —— agent 自检回执照旧，
 * 相关纯函数测试也照旧有效。反向变异（把任一接线加回去）必须让本测试变红。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
/** 剥注释：注释里提到旧接线不得把守卫喂饱。 */
const read = (rel) => readFileSync(resolve(HERE, '../src', rel), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

test('弹层不挂载：StudioFrame 不引入也不渲染 WebPreviewModal', () => {
  const frame = read('client/StudioFrame.tsx')
  assert.doesNotMatch(frame, /WebPreviewModal/, '网页预览弹层不得挂载到画布页面')
})

test('手动入口不接线：工具条与节点动作条都没有网页预览按钮', () => {
  const surface = read('client/canvas/CanvasSurface.tsx')
  assert.doesNotMatch(surface, /web-preview-store|actionBarWebPreview|onOpenWebPreview|reopenLastWebPreview|reopenWebPreviewForNodeTitle/,
    'CanvasSurface 不得订阅预览台账或传按钮回调')
  const bar = read('client/canvas/NodeActionBar.tsx')
  assert.doesNotMatch(bar, /onOpenWebPreview|webPreviewShotNo|nodeActionWebPreview/,
    'NodeActionBar 不得渲染网页预览按钮')
})

test('后台不注册 capture：client 不再监听 web_preview_open 事件', () => {
  const client = read('client/index.ts')
  assert.doesNotMatch(client, /createWebPreviewCaptureDefinition|openWebPreview/,
    '不展示弹层时也不该维护 localStorage 预览台账')
})

test('对话流不显示「打开网页预览」工具行（历史会话同样生效）', () => {
  const row = read('client/ToolCallRow.tsx')
  const hit = row.search(/if\s*\(props\.toolName\s*===\s*'web_preview_open'\)\s*return\s*null/)
  assert.notEqual(hit, -1, 'ToolCallRow 必须对 web_preview_open 返回 null，隐藏对话流工具行')
  const firstHook = Math.min(
    ...['useState(', 'useStudioUi('].map(name => row.indexOf(name)).filter(at => at >= 0),
  )
  assert.ok(firstHook >= 0 && hit < firstHook,
    '短路必须在所有 Hook 之前，违反 Hook 规则会把整条对话流打挂')
})

test('工具能力保留：web_preview_open 仍在工具表内', () => {
  assert.match(read('host-tools-web-native.ts'), /name:\s*'web_preview_open'/,
    '只砍展示面，agent 自检用的工具能力必须保留')
})
