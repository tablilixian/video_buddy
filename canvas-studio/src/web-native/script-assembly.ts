/**
 * 作者脚本落盘组装（Layer 3）：把 agent 单独写的 `script` 拼进镜页 HTML。
 *
 * ## 为什么脚本要有独立通道，而不是只让 agent 塞进 `html`
 *
 * 3D 镜的脚本必须满足三条硬约束，靠 agent 自己把 `<script>` 拼进 HTML 字符串必错：
 * ① `data-wn-three` 标记要在 `<body>` 上（WN-10 与注入路由都认它）；
 * ② 脚本必须内联、且在 seek runtime 注入位之前（three IIFE 又要在脚本之前）；
 * ③ 脚本不能含 `</script>` 字面量（HTML 解析会在那截断，脚本被腰斩、后续 DOM 被吞）。
 * 这三件都由组装器保证，agent 只写纯 JS 文本 —— 「写代码」与「拼页面」解耦。
 *
 * ## 为什么不落 `scene.js` 独立文件
 *
 * 镜页是**自包含单文件**契约（WN-01/04 禁外链脚本，`csp.ts` 的 connect-src 为 none），
 * 外链脚本在 opaque iframe 里加载不到。所以脚本内联进 `index.html`，落盘只有一份 HTML，
 * diff 仍是「改了什么脚本」，不引入第二个文件与第二条同步路径。
 *
 * ## 幂等与顺序
 *
 * - 重写（改稿）时**先剥掉旧的注入脚本块**，再插新的 —— 改一次稿不会累积两份 `renderAt`。
 * - 剥的时候用私有标记 `data-wn-scene`，只剥组装器自己插的块，碰不到 agent 在 `html` 里
 *   手写的其他脚本（那些由 WN-10 照常审）。
 * - 脚本插在 `</body>` 前：路由下发时 three IIFE 会插到 `<body>` 开标签后、seek runtime
 *   插到 `</body>` 前且**在已有脚本之后**（`injectSeekRuntime` 用 lastIndexOf），
 *   于是顺序天然是 three IIFE → 作者脚本 → seek runtime。
 */

/** 组装器私有标记：只剥自己插的块，不碰 agent 在 html 里手写的脚本。 */
export const SCENE_SCRIPT_ATTR = 'data-wn-scene'
/** 3D 镜标记（与 inject-runtime.ts 的 THREE_SCENE_ATTR 同值 —— 这里不导入，避免成环）。 */
export const THREE_SCENE_ATTR = 'data-wn-three'

/** 组装结果。 */
export interface AssembledScene {
  readonly html: string
  /** 实际注入的脚本字节数（UTF-8）；没给脚本时为 0。 */
  readonly scriptBytes: number
  /** 是否注入了作者脚本（true ⇒ html 已带 data-wn-three 标记）。 */
  readonly three: boolean
  /** 脚本文本是否被迫做了转义（含 `</script>` 字面量）。 */
  readonly escaped: boolean
}

/** 旧块模式：私有标记 + 内联内容，非贪婪到最近的 `</script>`。 */
const SCENE_BLOCK_PATTERN = new RegExp(
  '<script\\s+[^>]*\\b' + SCENE_SCRIPT_ATTR + '\\b[^>]*>[\\s\\S]*?<\\/script\\s*>\\s*',
  'giu',
)

/**
 * 剥掉组装器之前插的脚本块（幂等）。大小写不敏感、允许属性乱序。
 * 只剥带 `data-wn-scene` 的块 —— agent 手写的脚本不动。
 */
export function stripSceneScript(html: string): string {
  return html.replace(SCENE_BLOCK_PATTERN, '')
}

/** body 上是否已有 `data-wn-three` 标记（值与写法都不敏感）。 */
export function hasThreeAttribute(html: string): boolean {
  // 注意 \s 必须双写：JS 字符串里 '\s' === 's'，单写会变成匹配字面 's>'。
  return new RegExp('\\b' + THREE_SCENE_ATTR + '\\b(?:\\s*=|\\s*>|\\s/)', 'u').test(html)
}

/**
 * 安全化脚本文本：HTML 解析器见到 `</script>` 就截断内联脚本，必须打断这个字面量。
 * 用 `<\\/script>`（JS 字符串里 `\/` 等于 `/`，语义不变，但 HTML 解析器不再认作结束标签）。
 * 大小写都处理（HTML 标签大小写不敏感）。
 */
export function escapeInlineScript(script: string): { readonly text: string; readonly escaped: boolean } {
  const pattern = /<\/script/giu
  if (!pattern.test(script)) return { text: script, escaped: false }
  return { text: script.replace(pattern, '<\\/script'), escaped: true }
}

/**
 * 把作者脚本组装进镜页。
 *
 * - `script` 为空/全空白 ⇒ 原样返回（非 3D 镜零改动，回归承诺）。
 * - 给了脚本 ⇒ 先剥旧块、在 body 补 `data-wn-three`、插脚本到 `</body>` 前。
 * - 没有 `<body>`（片段页）⇒ 脚本追加到末尾，并**不**伪造 body 标记（让预检如实报结构问题）。
 */
export function assembleSceneScript(html: string, script: string | undefined): AssembledScene {
  if (script === undefined || script.trim() === '') {
    return { html, scriptBytes: 0, three: false, escaped: false }
  }
  const safe = escapeInlineScript(script)
  const stripped = stripSceneScript(html)
  const tag = '<script ' + SCENE_SCRIPT_ATTR + '="1">' + safe.text + '</script>\n'
  const bodyAt = stripped.toLowerCase().lastIndexOf('</body>')
  let out: string
  if (bodyAt === -1) {
    out = stripped + '\n' + tag
  } else {
    out = stripped.slice(0, bodyAt) + tag + stripped.slice(bodyAt)
  }
  // 补 data-wn-three 标记：只加到 body 开标签，已有则不重复加。
  if (!hasThreeAttribute(out)) {
    // 不加前导 \b：body 可能出现在字符串开头（片段页），'<\b' 在开头无词边界会漏匹配。
    const bodyOpen = /<body\b[^>]*>/iu.exec(out)
    if (bodyOpen !== null) {
      const marked = bodyOpen[0].replace(/>$/u, ' data-wn-three="1">')
      out = out.slice(0, bodyOpen.index) + marked + out.slice(bodyOpen.index + bodyOpen[0].length)
    }
  }
  return {
    html: out,
    scriptBytes: Buffer.byteLength(script),
    three: true,
    escaped: safe.escaped,
  }
}
