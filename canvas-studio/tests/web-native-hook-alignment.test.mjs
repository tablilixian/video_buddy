/**
 * CV-502 · N3：画面 hook 与旁白的音画对齐。
 *
 * 真机镜 6：追问句 56.2s 出现、旁白 56.1s 已结束 —— 判据必须报出来。
 */
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')
const {
  HOOK_TOLERANCE_MS, findHook, judgeHookAlignment,
} = await import(join(LIB, 'hook-alignment.js'))

const HTML = `<!DOCTYPE html><html><body>
  <div class="title">收尾</div>
  <div class="hook q" data-hook="下一次，人类会怎么数时间？">?</div>
</body></html>`

test('N3 声明解析：data-hook + CSS animation delay ⇒ 出现时刻（镜内毫秒）', () => {
  const css = `
    .hook { animation: reveal 600ms var(--wn-ease) 6200ms both; }
    @keyframes reveal { from { opacity: 0; } to { opacity: 1; } }
  `
  const hook = findHook(HTML, css)
  assert.ok(hook !== undefined)
  assert.equal(hook.text, '下一次，人类会怎么数时间？')
  assert.equal(hook.appearanceMs, 6200)
  assert.match(hook.selector, /\.hook/u)

  // id 选择器同样认。
  const byId = findHook('<div id="ask" data-hook="问？"></div>', '#ask { animation: a 1s linear 900ms both; }')
  assert.equal(byId?.appearanceMs, 900)

  // 没有动画 = 首帧就在（0ms），不是缺陷。
  assert.equal(findHook(HTML, '.hook { color: red; }')?.appearanceMs, 0)
  // 没有声明 data-hook = 不判。
  assert.equal(findHook('<div class="hook">?</div>', '.hook { animation: a 1s 3s both; }'), undefined)
})

test('N3 判定：偏差 ≤1s 放行；追问句落在旁白结束后 ⇒ warning', () => {
  assert.equal(HOOK_TOLERANCE_MS, 1000)
  assert.equal(judgeHookAlignment({ hookText: '问？', appearanceMs: 800, narrationStartMs: 0 }).ok, true)
  assert.equal(judgeHookAlignment({ hookText: '问？', appearanceMs: 1000, narrationStartMs: 0 }).ok, true)

  const late = judgeHookAlignment({
    hookText: '下一次，人类会怎么数时间？',
    appearanceMs: 6200,
    narrationStartMs: 0,
    narrationEndMs: 6100,
  })
  assert.equal(late.ok, false)
  assert.equal(late.deviationMs, 6200)
  assert.match(late.note, /偏差 6\.20s/u)
  assert.match(late.note, /旁白在 hook 出现前已结束/u, '真机形状的点名')
  assert.match(late.note, /delay/u, '要给出可照做的修法')
})

test('N3 反向变异：忽略容差恒判通过 ⇒ 真机形状的断言必须红', () => {
  const mutated = () => ({ ok: true, note: 'looks fine' })
  let caught = false
  try {
    assert.equal(mutated({ appearanceMs: 6200 }).ok, false, '偏差 6.2s 必须判红')
  } catch {
    caught = true
  }
  assert.equal(caught, true)
  // 对照：正式实现必须红。
  assert.equal(judgeHookAlignment({ hookText: '问？', appearanceMs: 6200, narrationEndMs: 6100 }).ok, false)
})
