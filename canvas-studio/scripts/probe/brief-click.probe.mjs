/**
 * 母语编辑面原型的**行为**验证（真点击，不是「源码里有这行字」）。
 *
 * 为什么必须真点：首版原型有两个类型签名错误（`StylePicker.onSelect` 收
 * `VisualStyle`、`FilmSetupPanel.onInsertMove` 收 `CameraMove`），按字符串处理
 * 时回调静默失败——点上去什么都不会发生，而源码「看起来」写得好好的。
 * 这两个都是本脚本点出来的。
 *
 * 覆盖：浮层开/关（风格、运镜、节奏）、选项落点（brief.look）、改文字→「已过期」、
 * 手搓节点不弹母语面。
 *
 * 自包含：自己拉起 headless Chrome（调试端口 9421），跑完关掉。
 * 用法：`node scripts/probe/brief-click.probe.mjs [--keep-open]`
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const pagePath = join(root, 'docs', 'demos', '2026-12-11-视频节点母语编辑面-改前改后.html')
const PORT = 9421
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

if (!existsSync(pagePath)) {
  console.error(`缺页面：${pagePath}\n先跑 node scripts/preview-node-card.mjs`)
  process.exit(2)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu',
  `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
  '--user-data-dir=/tmp/cs-brief-click-profile',
  `file://${pagePath}`,
], { stdio: 'ignore' })

let socket
const cleanup = () => { try { socket?.close() } catch {} try { chrome.kill() } catch {} }
process.on('exit', cleanup)

async function retry(fn, tries = 40) {
  for (let index = 0; index < tries; index += 1) {
    try { return await fn() } catch { await sleep(250) }
  }
  throw new Error('chrome 调试端口没起来')
}

const target = await retry(async () => {
  const response = await fetch(`http://127.0.0.1:${PORT}/json`)
  const list = await response.json()
  const page = list.find(item => item.type === 'page' && item.url.startsWith('file://'))
  if (page === undefined) throw new Error('no page')
  return page
})

socket = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true })
  socket.addEventListener('error', reject, { once: true })
})

let seq = 0
const pending = new Map()
socket.addEventListener('message', event => {
  const data = JSON.parse(event.data)
  const entry = pending.get(data.id)
  if (entry !== undefined) { pending.delete(data.id); entry(data) }
})
const send = (method, params = {}) => {
  const id = (seq += 1)
  socket.send(JSON.stringify({ id, method, params }))
  return new Promise(resolve => pending.set(id, resolve))
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.result?.exceptionDetails !== undefined) {
    throw new Error(`${result.result.exceptionDetails.text} :: ${expression}`)
  }
  return result.result?.result?.value
}

await sleep(2200)

const report = []
const check = (name, pass, detail) => {
  report.push({ name, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail === undefined ? '' : `  —  ${detail}`}`)
}
const popCount = () => evaluate('document.querySelectorAll(".csChipPop").length')

check('初始无浮层', (await popCount()) === 0)
const initialBadge = await evaluate('document.querySelector(".csBriefEnBadge")?.textContent ?? ""')
check('初始英文层＝与描述一致', initialBadge === '与描述一致', initialBadge)

// 风格：开 → 点一张有名字的卡 → 必须关 + 必须写入 id 字符串
await evaluate('[...document.querySelectorAll(".csBriefLookRow .csInputPill")][0].click()')
await sleep(300)
check('风格浮层已打开', (await popCount()) === 1, `pop=${await popCount()}`)
const pickedName = await evaluate(`(() => {
  const target = [...document.querySelectorAll('.csStyleCard')].find(el => {
    const name = el.querySelector('.csStyleName')?.textContent ?? ''
    return name !== '无风格' && el.getAttribute('aria-pressed') !== 'true'
  })
  if (target === undefined) return ''
  target.click()
  return target.querySelector('.csStyleName')?.textContent ?? ''
})()`)
await sleep(350)
check('风格选中后浮层关闭', (await popCount()) === 0)
const styleId = await evaluate('window.__brief.dump().brief.look.styleId')
check('风格写入 brief（id 字符串，不是对象）', typeof styleId === 'string' && styleId.length > 0, `选「${pickedName}」→ ${JSON.stringify(styleId)}`)

// 运镜：开 → 点一张卡 → 必须关 + moves 必须变长
const movesBefore = await evaluate('window.__brief.dump().brief.look.moves.length')
await evaluate('[...document.querySelectorAll(".csBriefLookRow .csInputPill")][2].click()')
await sleep(300)
check('运镜浮层已打开', (await popCount()) === 1, `pop=${await popCount()}`)
const moveName = await evaluate(`(() => {
  const cards = [...document.querySelectorAll('.csMvCard')]
  const target = cards.find(el => !el.className.includes(' on')) ?? cards[0]
  target.click()
  return target.querySelector('.csMvNm')?.textContent ?? ''
})()`)
await sleep(400)
check('运镜选中后浮层关闭', (await popCount()) === 0)
const movesAfter = await evaluate('window.__brief.dump().brief.look.moves.length')
check('运镜写入 brief', movesAfter === movesBefore + 1, `点「${moveName}」→ moves ${movesBefore}→${movesAfter}`)

// 节奏：开 → 点一档 → 必须关（与运镜同一个面板；节奏 tab 也是格子，一排 5 档）
await evaluate('[...document.querySelectorAll(".csBriefLookRow .csInputPill")][3].click()')
await sleep(300)
check('节奏浮层已打开', (await popCount()) === 1)
check('节奏面板 = 688 影片面板（与运镜同一套）', await evaluate('document.querySelector(".csFilmPop") !== null'))
check('节奏是网格 5 档（与运镜同一套卡面/尺寸）', (await evaluate('document.querySelectorAll(".csFilmPane .csMvGrid .csMvCard").length')) === 5)
await evaluate('[...document.querySelectorAll(".csFilmPane .csMvGrid .csMvCard")][2].click()')
await sleep(300)
check('节奏选中后浮层关闭', (await popCount()) === 0)
const paceLabel = await evaluate('[...document.querySelectorAll(".csBriefLookRow .csInputPill")][3].textContent.trim()')
check('节奏选中回显到 chip', paceLabel.startsWith('舒缓'), `chip 文案 = ${paceLabel}`)

// 改母语 → 英文标「已过期」
await evaluate(`(() => {
  const area = document.querySelector('.pvNbArea')
  if (area === null) return 'no-area'
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
  setter.call(area, area.value + '她握紧了手机。')
  area.dispatchEvent(new Event('input', { bubbles: true }))
  area.dispatchEvent(new FocusEvent('blur', { bubbles: false }))
  return 'edited'
})()`)
await sleep(400)
const badge = await evaluate('document.querySelector(".csBriefEnBadge")?.textContent ?? ""')
check('改母语后英文标「已过期」', badge === '已过期', badge)

// 手搓节点：不弹母语面
await evaluate('window.__brief.mode("after-manual")')
await sleep(500)
check('手搓节点无母语段', (await evaluate('document.querySelectorAll(".csBriefSeg").length')) === 0)
check('手搓节点无选项行', (await evaluate('document.querySelectorAll(".csBriefLookRow").length')) === 0)
check('手搓节点有说明条', (await evaluate('document.querySelectorAll(".csBriefNoLineage").length')) === 1)
// 底栏提示条属于 NodeInputCard 本体（本页只挂中段的三层结构），改断言英文层的「直传」标
// —— 它才是「不重写、原样发送」这件事在编辑面里的可见证据。
check('手搓节点英文层标「直传」', (await evaluate('document.querySelector(".csBriefEnBadge")?.textContent ?? ""')) === '直传')

const failed = report.filter(item => !item.pass)
console.log(failed.length === 0 ? `\nALL PASS (${report.length})` : `\n${failed.length} FAILED / ${report.length}`)
cleanup()
process.exit(failed.length === 0 ? 0 : 1)
