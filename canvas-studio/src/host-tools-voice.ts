/**
 * 真人音色模板发现工具（`list_voice_templates`）。
 *
 * 为什么独立成文件：`host-tools.ts` 在文件行数与函数跨度双棘轮下只准减不准增；
 * 与 `host-tools-canvas-asset.ts` 同款外置，主文件只留一行 spread。
 *
 * 本工具只读：解析 `docs/voice-templates/manifest.csv` 并回执；登记 / 入库仍是
 * `attach_canvas_asset` → `add_to_library`（见 `src/voice-templates.ts` 头注）。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { renderTextResult } from './tool-result-text.js'
import {
  filterVoiceTemplates,
  readVoiceTemplateManifest,
  renderVoiceTemplateList,
  renderVoiceTemplatesUnavailable,
  voiceTemplatesDir,
  type VoiceTemplateQuery,
} from './voice-templates.js'

/** 音色模板工具组（当前仅 list_voice_templates）。 */
export function defineVoiceTools(): ReturnType<typeof defineTool>[] {
  return [
    defineTool({
      name: 'list_voice_templates',
      description:
        '**列出真人音色模板**（`docs/voice-templates/`：CC0 / Apache-2.0 真人录音，覆盖语言 × 性别 × 年龄；含印度次大陆与中东 / 高加索扩展）。'
        + '这是**商业成片唯一合规**的 `refaudio` 音色锚来源；Edge TTS 合成音（`docs/voice-refs/edge-tts`）只供试听 / 反推，不要拿来做商业成片。'
        + '\n\n**先查库**：资产库里若已有「音色模板 · …」条目，直接 `list_library_assets(category="voice")` 拿 `lib:<id>` 用，**不要重复入库**。'
        + '**什么时候用**：库里没有、或要别的语言/年龄，才用本工具取模板路径，不要猜路径。'
        + '可选 `lang`（en / zh / zh-CN / ja / yue / bn / ta / te / mr / ml / pa-IN / ur / fa / he / ckb / ps / az / hy-AM / ka…，`zh` 命中全部中文变体）、`gender`（female / male / 女 / 男）、`age`（child / teen / young / mid / senior / elder，或 童声 / 少年 / 青年 / 中年 / 老年）。'
        + '\n\n**返回**：每条样本的相对文件、语言、性别、年龄、时长、来源 / 许可 + **绝对路径**。'
        + '拿到路径后按三步落地：`attach_canvas_asset({ path, kind: "audio" })` → `add_to_library({ nodeId, category: "voice" })` → 合成时 `refaudio: "lib:<id>"`。'
        + '\n\n**边界**：这些不是运行时 `voiceId`；`tts_voiceover` / `tts_narration` 没有 voiceId 参数。'
        + '多段旁白全片共用同一个 `refaudio` + 逐字相同的 `instructPrompt`（见 voiceover-writing §零）。'
        + '若回执说目录缺失，说明安装不完整（该目录随安装包提供）；开发环境可在仓库根目录运行 `node scripts/fetch-voice-templates.mjs` 补齐。',
      parameters: {
        lang: { type: 'string' as const, description: '可选：语言过滤（目录名，如 en / zh / zh-CN / zh-TW / yue / ja / ko / fr / de / es / bn / ta / te / mr / ml / pa-IN / ur / fa / he / ckb / ps / az / hy-AM / ka…）。`zh` 命中 zh / zh-CN / zh-TW；大小写不敏感' },
        gender: { type: 'string' as const, description: '可选：性别过滤（female / male / 女 / 男）' },
        age: { type: 'string' as const, description: '可选：年龄过滤（child / teen / young / mid / senior / elder，或 童声 / 少年 / 青年 / 中年 / 老年）' },
      },
      output: {
        schema: {
          type: 'object' as const,
          additionalProperties: false,
          properties: {
            text: { type: 'string' as const, description: '模板清单 + 绝对路径 + 落地三步' },
          },
        },
        render: renderTextResult,
      },
      async execute(args) {
        const raw = args as { lang?: unknown; gender?: unknown; age?: unknown }
        const query: VoiceTemplateQuery = {
          ...(typeof raw.lang === 'string' && raw.lang.trim() !== '' ? { lang: raw.lang } : {}),
          ...(typeof raw.gender === 'string' && raw.gender.trim() !== '' ? { gender: raw.gender } : {}),
          ...(typeof raw.age === 'string' && raw.age.trim() !== '' ? { age: raw.age } : {}),
        }
        const dir = voiceTemplatesDir()
        const entries = readVoiceTemplateManifest(dir)
        if (entries === null) return { text: renderVoiceTemplatesUnavailable(dir) }
        const filtered = filterVoiceTemplates(entries, query)
        if (filtered.length === 0) {
          const available = [...new Set(entries.map((entry) => `${entry.lang}/${entry.gender}/${entry.age}`))].sort()
          return {
            text: [
              `没有命中：${JSON.stringify(query)}。`,
              `当前库共 ${String(entries.length)} 条；可用组合（语言/性别/年龄）：`,
              ...available,
              '去掉一个过滤条件再试，或按回执里的组合改参数。',
            ].join('\n'),
          }
        }
        return { text: renderVoiceTemplateList(filtered, query, dir) }
      },
    }),
  ]
}
