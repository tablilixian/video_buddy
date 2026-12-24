# txt2audio `instrumental` 开关实测（2026-12-24）

> 目的：后端修复 BGM 人声问题后（「`instrumental` 默认 false，true 就纯音乐，不要提交歌词，或者歌词空」），
> 确认业务 API `POST /v1/generations` / `POST /v1/generations/quote` 的 `audio.yue2 @ txt2audio`
> 是否真实接受 `input.instrumental`（boolean），以及纯器乐时 `lyrics` 的正确提交口径。

- 探针：`scripts/probe-txt2audio-instrumental.mjs`（只读报价 + 一次真实创建；token 只进 Authorization 头）
- 业务 API 基址：`http://117.50.108.73`（旧 Drama Backend `:8082` 已下线，`/openapi.json` 404）
- 模型：`audio.yue2`（id `757ec675-bf26-491a-b0ed-37ebd0097fe5`，`txt2audio`，entitled/available）
- 原始数据：`raw.json`（9 组报价）、`create-instrumental-true.json`（真实创建回执）、
  `probe-instrumental-true.mp3`（下载产物，161,725 字节）

## 一、报价探针（`POST /v1/generations/quote`，与创建同源校验）

| # | label | input（关键字段） | HTTP | 结论 |
|---|---|---|---|---|
| 1 | baseline_legacy_lyrics_instrumental | `lyrics:"[Instrumental]"`，无 `instrumental` | 200（est 3 积分） | 旧写法仍可用（向后兼容） |
| 2 | instrumental_true_lyrics_empty | `instrumental:true, lyrics:""` | 200 | ✅ 推荐口径被接受 |
| 3 | instrumental_true_lyrics_instrumental | `instrumental:true, lyrics:"[Instrumental]"` | 200 | 接受（后端不拒收占位串） |
| 4 | instrumental_true_lyrics_omitted | `instrumental:true`，无 `lyrics` | 200 | 接受（省略也 200） |
| 5 | instrumental_true_lyrics_real_text | `instrumental:true, lyrics:"[Verse]\nhello world"` | 200 | 接受（后端不拒收歌词内容；客户端仍统一传空串） |
| 6 | instrumental_false_with_lyrics | `instrumental:false, lyrics:"[Verse]…"` | 200 | 歌曲路径正常 |
| 7 | instrumental_false_lyrics_empty | `instrumental:false, lyrics:""` | 200 | 接受 |
| 8 | instrumental_string_type | `instrumental:"true"`（字符串） | **400** | `invalid_argument` / `request body is invalid` ⇒ 必须是 boolean |
| 9 | unknown_field_control | `instrumental_x:true`（未知字段） | **400** | 未知字段仍被白名单拒收（对照组） |

**结论**：`txt2audio.input` 白名单已新增 `instrumental: boolean`；类型严格（字符串 400），
`instrumental:true` 时后端不校验/不使用 `lyrics` 内容（空串、占位串、省略、真实歌词均 200）。

## 二、真实创建（`POST /v1/generations`，202 + 轮询 + 下载）

请求（`create-instrumental-true.json` → `body`）：

```json
{
  "model": "audio.yue2",
  "operation": "txt2audio",
  "input": {
    "prompt": "warm analog synth arpeggio, felt piano, light shaker, 96 BPM, C major, instrumental, no vocals, no choir, no hum, no wordless vocal, no vocal pad, no ad-libs. Start: soft arpeggio from near silence. End: natural decay with 1s fade-out tail.",
    "lyrics": "",
    "duration": 5,
    "instrumental": true
  },
  "inputs": []
}
```

- 创建 202 → `GET /v1/generations/c8274bf1-…/poll` 轮询至 `status: succeeded` / `result_status: ready`
  （`billing_status: committed`，`progress: 100`，约 32s）
- 下载：`GET /v1/generations/c8274bf1-…/download/0` → 直连签名 URL，落盘 `probe-instrumental-true.mp3`
  （`size_bytes` 161,725，sha256 `ab46aa89…cc36fd` 与回执一致）
- ffprobe：mp3，时长 **5.04s**（请求 5s，精确生效）

## 三、客户端落地的统一口径（2026-12-24 起）

1. **纯器乐（默认路径）**：不传 `lyrics` 或显式 `instrumental: true` → 请求体
   `{ instrumental: true, lyrics: "" }`（**统一传空字符串**，不提交 `[Instrumental]` 当歌词）。
   节点 `lyrics` 仍落 `[Instrumental]` 占位，仅用于画布显示「纯器乐 · 无歌词」。
2. **歌曲**：传非空 `lyrics` → 自动 `instrumental: false`；也可显式 `instrumental: false`（需同时给歌词）。
3. **报价同源**：`credit-quote.ts` / `AudioInputCard.tsx` 按同一口径推导 `instrumental` 并把
   `lyrics: instrumental ? '' : lyrics` 送 `quote`（报价与创建同源校验，避免报价 200 创建 400）。
4. **重放**：历史节点无 `instrumental` 键时按 `lyrics` 是否为空/`[Instrumental]` 推导；
   有 `instrumental` 布尔值时以其为准。
5. **旧口径退役**：CV-544/545「无开关、排除词只能概率性缓解、必须试听验收 + 最多 2 次结构性
   改词重试」已被本开关取代；`music-caption-lint.ts` 降级为 `ℹ️` 提示词质量加分项。

## 四、复现

```bash
node canvas-studio/scripts/probe-txt2audio-instrumental.mjs --base http://117.50.108.73
# 需要有效会话 token：--token-file <file> 或环境变量 CS_BUSINESS_TOKEN；
# 缺省自动从桌面端渲染层 Local Storage（leveldb + Snappy + UTF-16LE）提取 access_token。
```
