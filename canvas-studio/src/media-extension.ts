/**
 * 文件名扩展名解析与四类媒体文件分类（纯函数）。
 *
 * 音频（`audio-reference.ts`）与视频（`video-reference.ts`）两侧都要按扩展名
 * 做格式把关。**同一规则只准一份实现** —— 故提升到这里，两侧共用。
 *
 * CV-241：图片 / 视频 / 音频 / 文字统一上传 —— 分类白名单、分类型限额与
 * 错误文案标签的**唯一来源**（Host 与 Client 同仓共用，无 DOM 依赖）。
 */

/** 取小写扩展名（含点）；无扩展名返回空串。 */
export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf('.')
  return dot < 0 ? '' : filename.slice(dot).toLowerCase()
}

/** 统一上传入口接受的四类文件。 */
export type MediaKind = 'image' | 'video' | 'audio' | 'text'

/** 全部 kind 的稳定顺序（分类遍历 / accept 拼接共用）。 */
export const MEDIA_KINDS = ['image', 'video', 'audio', 'text'] as const satisfies readonly MediaKind[]

/**
 * 四类扩展白名单（首版，可表驱动扩展）。`extensionOf` 的输出形态（小写、含点）。
 *
 * - image 含 bmp：与 `ASSET_CONTENT_TYPES` 及既有落盘口径一致，避免回归。
 * - video 含 m4v / avi：对齐托管 Content-Type 表（拖放分类用；上传仍走 `/upload-video`）。
 * - audio 含 opus：计划 §5.2 首版白名单。
 */
export const MEDIA_EXTENSIONS: Readonly<Record<MediaKind, readonly string[]>> = {
  image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'],
  video: ['.mp4', '.mov', '.webm', '.mkv', '.m4v', '.avi'],
  audio: ['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus'],
  text: ['.txt', '.md', '.json', '.csv', '.log'],
}

/**
 * 分类型上传限额（原始字节；Q2 拍板，2026-12-17 video 放宽到 512MB）。
 *
 * image 与旧 `MAX_BODY_BYTES` 数值一致但按**原始字节**计（base64 膨胀消失后
 * 实际可用变大）；video 走独立 `/upload-video`，此表作文档与上传/登记端点
 * 校验同源（路由 `MAX_VIDEO_BODY_BYTES` 直接引用本表，不另抄字面量）。
 *
 * 512MB 覆盖 4K 成片直挂画布（真机 4K 138MB 曾被 128MB 挡下）；所有大文件
 * 路径（HTTP 上传 / 本地登记）一律流式落盘或文件复制，不把整包读进内存。
 */
export const MEDIA_UPLOAD_LIMITS: Readonly<Record<MediaKind, number>> = {
  image: 16 * 1024 * 1024,
  audio: 32 * 1024 * 1024,
  text: 5 * 1024 * 1024,
  video: 512 * 1024 * 1024,
}

/** 四类的中文标签（错误文案 / toast 用，不散写死字符串）。 */
export const MEDIA_KIND_LABEL: Readonly<Record<MediaKind, string>> = {
  image: '图片',
  video: '视频',
  audio: '音频',
  text: '文本',
}

/**
 * 按扩展名分类；未知 / 无扩展名返回 null。
 *
 * **绝不静默、绝不伪装类别** —— 调用方拿到 null 必须给出用户可见的拒绝提示。
 * 纯函数，供拖放分发、工具栏 accept、服务端落盘校验共用。
 */
export function classifyFile(fileName: string): MediaKind | null {
  const ext = extensionOf(fileName)
  if (ext === '') return null
  for (const kind of MEDIA_KINDS) {
    if (MEDIA_EXTENSIONS[kind].includes(ext)) return kind
  }
  return null
}

/** 四类白名单并集 + 网页作品白名单（工具栏 / 文件选择器的 `accept` 属性）。 */
export function mediaAcceptAttribute(): string {
  return [...MEDIA_KINDS.flatMap((kind) => MEDIA_EXTENSIONS[kind]), ...WEB_EXTENSIONS].join(',')
}

/**
 * 画布「网页」作品（kind='web'）的上传白名单与限额。
 *
 * 刻意不并进上面的 `MediaKind` / `classifyFile` 四类：网页不是媒体素材
 * （不进生成输入、不走 Drama 提升、不进资产库），上传落盘、节点形态与预览
 * 都是独立路线。共用 `classifyFile` 会把 `MediaKind` 的每一处 `Record`
 * 与分支都拖进来，污染既有媒体链路。
 */
export const WEB_EXTENSIONS = ['.html', '.htm'] as const

/** 单个网页文件上限（单文件 HTML，含内联资源；外来大资产另议）。 */
export const WEB_UPLOAD_LIMIT = 10 * 1024 * 1024

/** 文件名是否是可上传的网页（只按扩展名，与 `classifyFile` 同口径：小写、含点）。 */
export function isWebFile(filename: string): boolean {
  const ext = extensionOf(filename)
  return (WEB_EXTENSIONS as readonly string[]).includes(ext)
}

/** 网页上传入口的 `accept`（空白菜单的隐藏文件选择 / 测试用）。 */
export const WEB_ACCEPT_ATTRIBUTE = WEB_EXTENSIONS.join(',')
