/**
 * WN-09 无音轨（CV-500 · T-04，`【v4】` 新增）。
 *
 * 为什么必须是一条**阻断**规则而不是提示：真机实测页面里的 `<audio>` 确实在播
 * （`playState=playing`、`currentTime` 推进 0.45s），但成片里只有 `Stream #0:0 Video`、
 * **没有音频流**；而且页面音频走真实墙钟，与帧号时轴天然不同步。也就是说「页面自带音轨」
 * 不是「多一点声音」，是**用户以为有声音、成片必然静音**。音轨唯一来源 = 后置 mux（§6.4）。
 *
 * 三个判据分支：
 * 1. `<audio>` 元素 —— 直接判死；
 * 2. `new AudioContext()` / `new OfflineAudioContext()` / `webkitAudioContext` —— 判死
 *    （即便没接 `<audio>`，脚本发声同样进不了成片）；
 * 3. `<video>` —— 静态判不了它带不带音轨，给 **warning** 点名，让创作者自己确认
 *    「这个视频是画面素材、不是带声音的片段」。
 */
import { attributeOf } from '../document.js'
import type { PreflightRule, RuleOutcome } from '../preflight.js'

/** `new AudioContext` / `new OfflineAudioContext` / `webkitAudioContext`。 */
const AUDIO_API = /(?:new\s+(?:Offline)?AudioContext\s*\(|webkitAudioContext|\bAudioContext\s*\()/u

export const WN_09_RULE: PreflightRule = {
  id: 'WN-09',
  label: '无音轨',
  severity: 'error',
  run(context): RuleOutcome {
    const { doc } = context
    const hits: string[] = []

    const audioTags = doc.elements.filter((element) => element.tag === 'audio')
    if (audioTags.length > 0) hits.push(`<audio> ×${String(audioTags.length)}`)

    for (const script of doc.scripts) {
      if (AUDIO_API.test(script.text)) {
        hits.push(script.src === undefined ? '内联脚本里的 AudioContext' : `外链脚本 ${script.src}（含 AudioContext）`)
      }
    }

    if (hits.length > 0) {
      return {
        ok: false,
        detail: `页面自带音轨（成片必然静音且与帧号不同步）：${hits.join('；')}。`
          + '音轨唯一来源是后置 mux（TTS + BGM），页面内一律删掉',
      }
    }

    const videos = doc.elements.filter((element) => element.tag === 'video')
    if (videos.length > 0) {
      // 2026-12-16（R4）：`<video>` 必带 muted —— 逐帧渲染不采集页面音频（音轨只来自后置 mux），
      // 未静音的视频在真机里可能按真实墙钟播放；去音轨由 `web_attach_shot_asset` copy 负责，
      // muted 是页面侧第二道保险。
      const unmuted = videos.filter((element) => attributeOf(element, 'muted') === undefined)
      if (unmuted.length > 0) {
        return {
          ok: false,
          detail: `页面 <video> 缺 muted 属性（${String(unmuted.length)}/${String(videos.length)} 个）：`
            + '逐帧渲染不采集页面音频、成片音轨只来自后置 mux；未静音视频可能按真实墙钟播放导致帧位漂移。'
            + '给每个 <video> 补 `muted playsinline preload="auto"`；素材用 `web_attach_shot_asset`（copy 模式已 -an 去音轨）。',
        }
      }
    }
    const videosWithSource = videos.filter((element) => {
      const src = attributeOf(element, 'src')
      return src !== undefined && src !== ''
    })
    if (videos.length > 0) {
      return {
        ok: false,
        severity: 'warning',
        detail: `页面含 <video> ×${String(videos.length)}（其中 ${String(videosWithSource.length)} 条带 src）——`
          + '静态判不出音轨，请确认它们是画面素材；带声音的片段必须拆成 mux 侧音轨',
      }
    }

    return { ok: true, detail: '无 <audio> / 无 WebAudio / 无 <video>' }
  },
}
