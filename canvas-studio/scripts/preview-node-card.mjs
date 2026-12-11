/**
 * 视频节点输入卡 · 真组件预览台（改前 / 改后同页对照）。
 *
 * 「改前」= 真的 `NodeInputCard.tsx`，产品代码一行没改；
 * 「改后」= `scripts/probe/brief-card.tsx`（母语层 + 选项层 + 英文派生层），
 * 外壳/头部/托盘/底栏照抄真类名，所以外观由 `styles.ts` 决定，与真面板同源。
 *
 * 样式一律走 `preview-tokens.mjs`（真品牌令牌 + 真产品 CSS），不手抄色值。
 * 右侧数据面板实时打印 `params.brief` 与写入事件流 —— 数据流向以它为准。
 *
 * 用法：`node scripts/preview-node-card.mjs [输出路径]`
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  HOST_TOKENS_DARK,
  HOST_TOKENS_LIGHT,
  brandTokensCss,
  defaultPresetId,
  readStudioStyles,
  renderTokenBlock,
  reportTokenCoverage,
} from './preview-tokens.mjs'

const run = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const outPath = process.argv[2] ?? join(root, 'docs', 'demos', '2026-12-11-视频节点母语编辑面-改前改后.html')
const bundlePath = '/tmp/cs-brief-probe/probe.iife.js'

// 1) 打真组件（配置在 scripts/probe/tsdown.brief.config.ts）
await run('./node_modules/.bin/tsdown', ['-c', 'scripts/probe/tsdown.brief.config.ts'], { cwd: root })
const bundle = await readFile(bundlePath, 'utf8')

// 2) 真样式：产品 CSS 一行没改，令牌走同一套抽取助手
const studioStyles = await readStudioStyles()
const brandCss = await brandTokensCss()
const presetId = await defaultPresetId()
await reportTokenCoverage('preview-node-card', brandCss, HOST_TOKENS_DARK)
const hostCss = `:root {\n${renderTokenBlock(HOST_TOKENS_DARK)}\n}\nhtml[data-light] {\n${renderTokenBlock(HOST_TOKENS_LIGHT)}\n}`

const stageCss = `
/* ---- 静态快照守卫：卡片基态 opacity:0，靠挂载后加 .csNodeInputCardIn 淡入。
   无头截图常停在淡入前，截出来是一块暗影。这里只把入场态钉到终点。 ---- */
.csNodeInputCard { opacity: 1 !important; transform: none !important; }

/* ---- 本页舞台：只摆放，不参与任何被断言的外观 ---- */
* { box-sizing: border-box; }
body {
  margin: 0; background: #0b0b0b; color: #e8e8e8;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
}
.pvBar {
  position: sticky; top: 0; z-index: 100; display: flex; gap: 8px; align-items: center;
  padding: 10px 16px; background: #171717; border-bottom: 1px solid #2a2a2a;
}
.pvBar strong { font-size: 13px; margin-right: 6px; }
.pvBar button {
  font: inherit; font-size: 12px; padding: 5px 12px; border-radius: 999px; cursor: pointer;
  background: #242424; color: #d8d8d8; border: 1px solid #333;
}
.pvBar button[aria-pressed="true"] { background: #ffb066; color: #241605; border-color: #ffb066; font-weight: 600; }
.pvBar .pvNote { font-size: 12px; color: #8a8a8a; margin-left: auto; }
.pvWrap { display: flex; gap: 16px; padding: 16px; align-items: flex-start; }
.pvStage {
  position: relative; flex: 0 0 auto; width: 820px; height: 900px;
  background: #141414; border-radius: 12px; overflow: hidden;
}
/* 改后卡没有节点定位器，给它一个舞台定位（真实现里仍由节点锚定）。 */
.pvBriefCard { top: 10px; left: 50%; }
.pvThumbA { background: linear-gradient(150deg,#2b3d55,#16202e); }
.pvThumbB { background: linear-gradient(150deg,#3a2f45,#1d1726); }

/* ---- 新增：母语层 ---- */
.pvNbHead { display: flex; align-items: baseline; gap: 8px; margin-top: 10px; padding: 9px 2px 6px; border-top: 1px solid #252a33; }
.pvNbTitle { font-size: 12px; font-weight: 600; color: #e9edf3; }
.pvNbSrc { font-size: 11px; color: #7c8798; }
.pvNbSegs { gap: 3px; }
.pvNbSeg { background: #1b1f26; border: 1px solid #252a33; border-radius: 10px; overflow: hidden; }
.pvNbSegHead {
  display: flex; align-items: center; gap: 6px; width: 100%; padding: 7px 9px;
  background: none; border: 0; color: #d7dce4; font: inherit; font-size: 12.5px; cursor: pointer; text-align: left;
}
.pvNbSegHead:hover { background: #20252d; }
.pvNbSegHeadStatic { display: flex; align-items: center; gap: 6px; padding: 7px 9px; font-size: 12.5px; color: #a9b2c0; }
.pvNbSegName { flex: 1 1 auto; font-weight: 500; }
.pvNbArea {
  display: block; width: calc(100% - 18px); margin: 0 9px 9px; min-height: 44px; max-height: 132px;
  resize: vertical; background: #0f1216; color: #dfe5ee; border: 1px solid #2b313b; border-radius: 8px;
  padding: 7px 9px; font: inherit; font-size: 12.5px; line-height: 1.65; overflow-y: auto;
}
.pvNbArea:focus { outline: none; border-color: #4a5563; }
.pvNbPreview {
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
  width: 100%; text-align: left; background: none; border: 0; cursor: text;
  font: inherit; font-size: 12px; color: #8f9aa8; line-height: 1.6; padding: 0 9px 9px 27px;
}
.pvNbPreview:hover { color: #b6c0cd; }
.pvNbAccept { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 9px 9px 27px; }
.pvNbAcceptItem { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #252a33; color: #b9c2ce; }

/* ---- 新增：选项层（选中态来自 brief.look，不反查正文） ---- */
.pvLookRow { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; padding-top: 10px; border-top: 1px solid #252a33; }
.pvPop { z-index: 30; }
.pvRigPop { display: flex; flex-direction: column; gap: 6px; padding: 8px; min-width: 240px; }
.pvRigRow { display: flex; align-items: center; gap: 8px; }
.pvRigLabel { flex: 0 0 34px; font-size: 11px; color: #8f9aa8; }
.pvRigInput {
  flex: 1 1 auto; background: #0f1216; border: 1px solid #2b313b; border-radius: 6px;
  color: #dfe5ee; font: inherit; font-size: 11.5px; padding: 4px 7px;
}
.pvPaceItem {
  display: block; width: 100%; text-align: left; background: none; border: 0; cursor: pointer;
  color: #c6ced9; font: inherit; font-size: 12px; padding: 6px 10px; border-radius: 6px;
}
.pvPaceItem:hover { background: #252a33; }
.pvPaceItem.on { color: #241605; background: #ffb066; font-weight: 600; }

/* ---- 新增：英文层（派生、只读、默认折叠） ---- */
.pvEnRow { margin-top: 10px; padding-top: 8px; border-top: 1px solid #252a33; }
.pvEnRow.stale { border-top-color: #6b3d18; }
.pvEnHead { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 2px; background: none; border: 0; color: #c6ced9; font: inherit; font-size: 12px; cursor: pointer; text-align: left; }
.pvEnName { font-weight: 500; }
.pvEnMeta { font-size: 11px; color: #6c7685; }
.pvEnBadge { margin-left: auto; font-size: 10.5px; padding: 2px 8px; border-radius: 999px; background: #3a2411; color: #ffb066; border: 1px solid #6b3d18; }
.pvEnBadge.ok { background: #12291c; color: #6ecf9a; border-color: #1d4c33; }
.pvEnBody { margin-top: 6px; display: flex; flex-direction: column; gap: 7px; padding: 8px; background: #0f1216; border-radius: 8px; max-height: 210px; overflow: auto; }
.pvEnSegName { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; color: #7c8798; }
.pvEnSegZh { color: #55606e; margin-left: 4px; }
.pvEnSegBody { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; line-height: 1.55; color: #9aa5b3; white-space: pre-wrap; margin-top: 2px; }
.pvEnSegBody.dim { opacity: .5; }

.pvSendStale { box-shadow: 0 0 0 3px rgba(255,176,102,.22); }
.pvSendHint { margin-top: 7px; font-size: 11px; color: #ffb066; text-align: right; }
.pvSendHint.neutral { color: #6c7685; }

/* 手搓节点：不弹母语面，只给一句说明（拍板：没有母语原文就不该给空槽） */
.pvNoLineage { margin-top: 10px; padding: 10px 12px; border-top: 1px solid #252a33; border-radius: 10px; background: #191d24; }
.pvNoLineageTitle { font-size: 12.5px; color: #c6ced9; font-weight: 600; margin-bottom: 4px; }
.pvNoLineageBody { font-size: 11.5px; line-height: 1.7; color: #8f9aa8; }

.pvNbSeg.on { border-color: #3a434f; background: #1e232b; }
.pvNbSegEmpty { margin-left: auto; font-size: 11px; color: #6c7685; font-style: italic; }
.pvRigDone {
  margin-top: 2px; align-self: flex-end; background: #2a303a; border: 1px solid #3a434f;
  color: #d7dce4; font: inherit; font-size: 11.5px; padding: 4px 12px; border-radius: 6px; cursor: pointer;
}
.pvRigDone:hover { background: #333b47; }
.pvEnBadge.neutral { background: #23282f; color: #8f9aa8; border-color: #333b47; }
.pvEnEmpty { font-size: 11.5px; color: #6c7685; padding: 2px; }

/* ---- 右侧数据面板 ---- */
.pvData {
  flex: 0 0 auto; width: 440px; max-height: 900px; overflow: auto;
  background: #111418; border: 1px solid #252a33; border-radius: 12px; padding: 12px 14px;
  font-size: 12px; color: #c6ced9;
}
.pvDataTitle { font-size: 11px; color: #7c8798; font-weight: 600; margin: 8px 0 6px; }
.pvJson {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10.5px; line-height: 1.55;
  color: #9fb0c4; background: #0b0e12; border: 1px solid #1d2229; border-radius: 8px;
  padding: 9px; margin: 0 0 10px; white-space: pre-wrap; word-break: break-word;
}
.pvEvents { margin: 0; padding-left: 18px; font-size: 11.5px; line-height: 1.75; color: #a9b2c0; max-height: 300px; overflow-y: auto; }
.pvEventSep { list-style: none; margin-left: -18px; color: #ffb066; font-weight: 600; }
`

const html = `<!doctype html>
<html lang="zh-CN" data-cs-preset="${presetId}">
<head>
<meta charset="utf-8" />
<title>视频节点输入卡 · 改前 / 改后</title>
<style>
${hostCss}

${brandCss}

/* ---- 真实产品样式（styles.ts 抽取，未改动一行） ---- */
${studioStyles}
${stageCss}
</style>
</head>
<body>
<div class="pvBar">
  <strong>视频节点输入卡</strong>
  <button data-mode="after" aria-pressed="true">改后 · 分镜节点</button>
  <button data-mode="after-manual" aria-pressed="false">改后 · 手搓节点</button>
  <button data-mode="before" aria-pressed="false">改前（现行产品）</button>
  <span class="pvNote">改前 = 真 NodeInputCard.tsx；改后 = 原型组件，外壳与样式同源</span>
</div>
<div id="root"></div>
<script>${bundle}</script>
<script>
  const buttons = Array.from(document.querySelectorAll('[data-mode]'))
  const select = (name) => {
    window.__brief.mode(name)
    for (const other of buttons) other.setAttribute('aria-pressed', String(other.getAttribute('data-mode') === name))
  }
  for (const button of buttons) {
    button.addEventListener('click', () => { select(button.getAttribute('data-mode')) })
  }
  // 无头截图靠 hash 选形态（#before / #after / #after-edit）。
  const hash = location.hash.replace('#', '')
  const base = hash.endsWith('-edit') ? hash.slice(0, -5) : hash
  if (base.length > 0) select(base)
  if (hash.endsWith('-edit')) setTimeout(() => { window.__brief.edit() }, 400)
</script>
</body>
</html>
`

await mkdir(dirname(outPath), { recursive: true })
await writeFile(outPath, html, 'utf8')
console.log(`wrote ${outPath} (${(html.length / 1024).toFixed(0)} KB)`)
