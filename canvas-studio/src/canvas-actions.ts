/**
 * Pure canvas-interaction predicates shared by the browser UI and the node
 * smoke tests: which failed nodes expose an inline retry, and whether a
 * global pointer press should leave the context menu open. Runtime deps are
 * limited to other pure Host-side modules (`node-params` / `failure-action`),
 * so the tsc emit (`lib/canvas-actions.js`) stays directly testable under
 * `node --test`.
 */
import type { StudioCanvasNode } from './contracts/canvas.js'
import { isShotCard } from './contracts/canvas.js'
import { isReplayable } from './node-params.js'
import { failureActionOf, isRetryAction, type FailureAction } from './failure-action.js'

/**
 * CV-505 P0-2：该节点**能不能**就地重放（重试）。
 *
 * 只回答能力问题，答案是「真能跑一次生成」的充要条件：
 * ① 不在生成中；② 工具在 `generateAsset` 的真实分支里且参数可解析
 * （判据唯一实现在 `node-params.isReplayable`）。
 *
 * 与 `retryActionFor` 的分工是本批的核心：**能力 ≠ 策略**。旧实现把两者压成
 * 一句「有没有 toolName + generationPrompt」，于是
 * - 音频 / 四视图 / 抽帧那 8 个节点显示可点的按钮，点进去落图片分支（打不通）；
 * - `CS-GEN-210` 这类「重试必然再扣费」的终态照样写着「点击重试」。
 *
 * 判据一旦成立，调用后**必然**真的重放（`canReplayNode(n) ⇒ isReplayable(n)`）。
 */
export function canReplayNode(node: StudioCanvasNode): boolean {
  if (node.isLoading === true) return false
  return isReplayable(node)
}

/**
 * CV-018 的旧判据，**已废弃**。
 *
 * 它只查 `toolName + generationPrompt`，与真实重放面（`isReplayable`）漂移：
 * 带 prompt 但工具没有重放分支的节点（`tts_narration` 等）会显示一个点了必然
 * 失败的按钮。保留导出只为不一次性改爆调用面与测试，内部已转调
 * `canReplayNode`，两者结论恒等。
 *
 * @deprecated 用 {@link canReplayNode}（能力）或 {@link retryActionFor}（策略）。
 */
export function canRetryNode(node: StudioCanvasNode): boolean {
  return canReplayNode(node)
}

/**
 * CV-505 P0-2/P0-3：该给这个失败节点什么动作。
 *
 * `canvas-actions` 只做**节点级合成**，码 → 动作的映射全部来自
 * `failure-action.failureActionOf`（与轮末动作条共用同一份码表）：
 * 1. 生成中 ⇒ `none`（此刻任何动作都会撞状态守卫）；
 * 2. `retry` / `retry-with-cost` 还要过能力关（`canReplayNode`）—— 能力不成立
 *    就改给 `ask-agent`（让 AI 重新规划）。**绝不留下一个点了必然失败的重试按钮**，
 *    也绝不落到 `none`（`CS-NODE-001` 的旧死循环就是这么来的：写错、按钮还在）；
 * 3. 其余动作（去充值 / 去设置 / 去素材库 / 让 AI 处理）原样透出。
 */
export function retryActionFor(node: StudioCanvasNode): FailureAction {
  if (node.isLoading === true) return 'none'
  const action = failureActionOf(node.errorCode, node.error)
  if (!isRetryAction(action)) return action
  return canReplayNode(node) ? action : 'ask-agent'
}

/**
 * 2026-12-15：用户手动上传的媒体素材**不弹输入卡**。
 *
 * 素材是「输入」不是「产物」：没有 `toolName` / `generationPrompt` ⇒ `isReplayable`
 * 恒 false，输入卡的发送键永远是灰的，整张卡只是个「能编辑但不能提交」的空壳。
 * 素材真正的能力（引用到对话 / 存资产库 / 预览 / 下载）全在就近操作条
 * `nodeActionSlots` 上，与输入卡是两套独立入口 —— 隐藏输入卡零损失。
 *
 * 口径 **manual-only**：只认用户手动上传（`origin:'manual'`）的 image / video /
 * audio；agent 用 `attach_canvas_asset` 登记的导入节点（`origin:'agent'`）维持
 * 现状，手动文本便签（kind:'text'）有自己的编辑语义、不纳入。
 *
 * 判据不用 `operationType`：三种手动素材字段不齐（图片/音频没写它，视频写了），
 * 用 `origin + kind` 才是唯一稳定的交集。
 */
export function isManualImportAsset(node: StudioCanvasNode): boolean {
  if (node.origin !== 'manual') return false
  return node.kind === 'image' || node.kind === 'video' || node.kind === 'audio'
}

/**
 * CV-020：该节点是否有可下载的资产。
 *
 * 只有 image / video 且带 `url` 的节点才有实体产物；sticky / text / prompt /
 * group 是画布上的标注，没有可另存的文件。
 */
export function canDownloadNode(node: StudioCanvasNode): boolean {
  if (node.kind !== 'image' && node.kind !== 'video' && node.kind !== 'audio') return false
  return typeof node.url === 'string' && node.url.length > 0
}

/**
 * REQ-041 §9.5：**分镜卡**判定（Remotion 渲染的段，不是模型生成的片段卡）。
 *
 * 判据复用 `isShotCard` 这个唯一事实源（`seedStoryboardShot` / 
 * `submit_storyboard_for_approval` 两种生产者都算），不新增标记。
 * 需求文档写的 `operationType === 'submit_storyboard_for_approval'` 在真实项目里
 * 并不成立（实测卡是 `operationType:'storyboard'` + `toolName:'seedStoryboardShot'`），
 * 照抄会让菜单收窄在真实路径上完全不生效。
 *
 * 这类卡的「改提示词 / 重试」无意义：正确改法是引用到对话后
 * `patch_spec_section(shotNodeId → segmentRef)`。
 */
export function isStoryboardReviewCard(node: StudioCanvasNode): boolean {
  return node.kind === 'text' && isShotCard(node)
}

/** 各节点类型的产物扩展名（`assetDownloadName` 兜底补后缀用）。 */
const ASSET_EXTENSION: Readonly<Record<string, string>> = {
  image: '.png',
  video: '.mp4',
  audio: '.mp3',
}

/** 文件名不安全字符（路径分隔符与控制字符）替换为 `-`。 */
function sanitizeFileName(raw: string): string {
  return raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').trim()
}

/**
 * CV-020：资产的下载文件名。
 *
 * 优先用 Drama 落盘的 `filename`（与存储里的名字一致，方便和 agent 的
 * `@ref` 句柄对上）；没有则退回「标题」，再退回节点 id 前 8 位。缺扩展名时
 * 按节点类型补 `.png` / `.mp4`，避免存下一个无后缀的文件。
 */
export function assetDownloadName(node: StudioCanvasNode): string {
  const preferred = node.filename !== undefined && node.filename.trim().length > 0
    ? node.filename
    : node.title !== undefined && node.title.trim().length > 0
      ? node.title
      : `canvas-${node.id.slice(0, 8)}`
  const base = sanitizeFileName(preferred)
  if (base.length === 0) return `canvas-${node.id.slice(0, 8)}${ASSET_EXTENSION[node.kind] ?? ''}`
  return /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base}${ASSET_EXTENSION[node.kind] ?? ''}`
}

/** Minimal DOM container contract (tests pass a stub). */
export interface ContainerLike {
  contains(other: unknown): boolean
}

/**
 * CV-037：一次全局 `mousedown` 是否应保持右键菜单打开。
 *
 * 背景：菜单原先在任意 window mousedown 时无条件卸载，`mousedown` 先于
 * `click` 到达，菜单项在 mouseup 前就从 DOM 消失，`click` 永不触发 —— 全部
 * 菜单项失效。现在只有「按在菜单外」才关闭；按在菜单内部时事件照常冒泡
 * 给菜单项自身，`onClick` 内自行 onClose + 执行动作。
 *
 * @param target 事件目标（`event.target`）
 * @param menu 菜单根元素；`null`（尚未挂载/已关闭）时一律不拦截
 */
export function shouldKeepMenuOpen(target: unknown, menu: ContainerLike | null): boolean {
  if (menu === null) return false
  if (target === null || target === undefined) return false
  return menu.contains(target)
}

/**
 * CV-017：计算一次方向键微调后各选中节点的新位置。
 *
 * 锁定节点跳过（与拖拽行为一致）；返回按 id 逐个移动的指令列表，调用方
 * 对每项执行 `onMoveNode`。`dx`/`dy` 已含步长（1px，Shift 时 10px）。
 */
export function computeNudge(
  nodes: readonly StudioCanvasNode[],
  selectedIds: readonly string[],
  dx: number,
  dy: number,
): Array<{ id: string; x: number; y: number }> {
  const moves: Array<{ id: string; x: number; y: number }> = []
  for (const id of selectedIds) {
    const node = nodes.find(candidate => candidate.id === id)
    if (node === undefined || node.locked === true) continue
    moves.push({ id, x: node.x + dx, y: node.y + dy })
  }
  return moves
}

/**
 * R-P0-12 二增量：生成边判别 —— target 带生成操作类型（非 import）时，它的
 * sourceIds 是**再生成**的参数来源（节点级重试 / agent 再生成都按血缘取材），
 * 断开一条这样的边等于改写后续产物的取材范围，值得一次确认；导入 / 参考边
 * （operationType 缺省或 import）只是引用记录，断开直接执行不打扰。
 */
export function isGenerationEdge(target: StudioCanvasNode | undefined): boolean {
  return target !== undefined
    && target.operationType !== undefined
    && target.operationType !== 'import'
}
