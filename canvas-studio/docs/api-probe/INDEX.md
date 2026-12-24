# api-probe 探针报告索引（INDEX）

> **探针报告 = 时点快照**：记录「某时刻对 Drama Backend 的实测结论」，供决策追溯；**现行契约一律以 [../api.md](../api.md) 为准**（其修订说明按时间线标注了作废关系，并多处引用本目录）。
> `archive/` 子目录存「结论已被后续复验吸收或推翻」的早期复验链；根目录保留仍在役的证据链（验收用例会指挥复跑的那种）。
> 新探针请放本目录 `<主题>-<YYYYMMDD>/report.md`，并在本表登记一行。

## 一、在役证据链（根目录）

| 报告 | 日期 | 一句话结论 / 用途 | 被引用于 |
| --- | --- | --- | --- |
| [krea2-turbo-20260916](./krea2-turbo-20260916/report.md) | 09-16 | Krea2 Turbo 三档分辨率实测（CV-190/191 证据） | api.md、STATUS 等 4 份 |
| [resolution-tier-1789462074585](./resolution-tier-1789462074585/report.md) | 09-15 | 分辨率三档逐档出图/出片实测 | api.md P0 实测段等 9 份 |
| [image2fix-20260918](./image2fix-20260918/report.md) | 09-18 | image2fix 接入实测：200 / 68.5s，SALLE→SALE 修复生效；产物名直用 500 快失败 | tools.md、验收用例 O-9 |
| [image2fix-20260920-text-spec](./image2fix-20260920-text-spec/report.md) | 09-20 | 修复 prompt = 完整「文字规格段」才能全对（字符清单会修错字+凭空多字） | api-usage §4、验收用例 |
| [image2fix-20260921-ab](./image2fix-20260921-ab/report.md)（含 report-r2 / analysis） | 09-21 | CV-218 真机 A/B（后端 09-21 恢复后复跑）；人判读见 analysis.md | 验收用例 O-9 指挥复跑 |
| [video2vl-20260922](./video2vl-20260922/report.md) | 09-22 | video2vl 接入实测：上传句柄 200 / 16.7s、产物名 0.1s 前置 500 | api.md CV-230 修订说明 |
| [video-reference-20260922](./video-reference-20260922/report.md) | 09-22 | H3 官方参考视频通道（video1–3）字段实证 | api.md、video-chain.md |
| [video-jobs-20260924](./video-jobs-20260924/report.md) | 09-24 | 后端 0.5.0 异步任务（202 + job_id + jobs 三端点）实测 | api.md 0.3.x、drama.ts 头注 |
| [txt2image-withtxt-20260930](./txt2image-withtxt-20260930/report.md) | 09-30 | `image_generate_withtxt`（Qwen Image 2.1）接入实测 | api.md 0.4.0（CV-270） |
| [txt2speech-20260930](./txt2speech-20260930/report.md) | 09-30 | `txt2speech`（VoxCPM2）接入实测，tts_voiceover 转真 | api.md 0.4.0（CV-271） |
| [video-megapixels-regression-20261027](./video-megapixels-regression-20261027/report.md) | 10-27 | **无结论**：mp=1 与对照组 mp=0.4 同报 502（上游 ComfyUI `/prompt` 400）⇒ 后端 H3 工作流当日故障，720P 真实像素仍未实证；附「502 ≠ 请求体被拒」判据补充 | resolution-unify §12.7-1 |
| [content-download-truncation-20261123](./content-download-truncation-20261123/report.md) | 11-23 | **旧 `/content` 端点的死因实测**（换代号的前半段证据）：恒定 ~55 KB/s + 响应开始后 ~31s 硬断流（HTTP 200 + chunked 正常收尾，不是报错）⇒ 单次响应上限 ~1.7 MB，大于它的产物**必然截断缺 `moov`**；`Range` 被完全忽略、客户端降速不延长时间 ⇒ 重试无效。Node fetch 与 curl 同时刻交叉验证 4 个 generation / 每 id 2 轮。探针 `scripts/probe-download-limits.mjs`（只读、token 仅进 Authorization 头） | 触发换代号 `generation-download-20261123`；回归守卫 `tests/video-download-integrity.test.mjs` |
| [generation-download-20261123](./generation-download-20261123/report.md) | 11-23 | 后端换代：`result_status` + `/download/{ordinal}` 票据直连 Blob/CDN；`succeeded` 不再等于可下载，旧 `/content` 仅兼容 | api.md v1.1.0 |
| [generation-download-20261123/session-replay-and-fixes](./generation-download-20261123/session-replay-and-fixes.md) | 11-23 | 真机 session 复盘：换代验收通过（旧截断零复发）；修视频 catch 错误码改写 + 产物回执缺绝对路径 + CS-NET-010 文案债 | 待真机完整跑完取号 |
| [txt2audio-instrumental-20261224](./txt2audio-instrumental-20261224/report.md) | 12-24 | 后端修复 BGM 人声后实测：`txt2audio.input.instrumental`（boolean）上线——报价 9 组（`true` 接受、字符串 `"true"` 与未知字段 400、`true` 时 `lyrics` 任意内容均 200）；真实创建 `instrumental:true + lyrics:""` 202 → succeeded/ready，下载 mp3 161,725 字节 / ffprobe 5.04s（请求 5s）。客户端统一口径：纯器乐发 `instrumental:true + lyrics:""`，后端走乐谱层「写谱 → Vocal 音符移 Ins 轨 → 重渲染」保证无 Vocal；旧 CV-544/545 口径退役 | api.md §2、canvas-studio-tools.md A10、music-prompt-writing skill、STATUS/changelog |

## 二、已归档复验链（`archive/`，2026-09-10~09-11）

> 这一批是「带文件名端点全挂」误判（CV-145）→ 撤回 → 上传端点反转（CV-137）的完整取证链；结论已全部吸收进 api.md 横幅与现行契约，仅作追溯。

| 项 | 一句话 |
| --- | --- |
| `2026-09-10-backend-status.md` | 当日后端状态快照（已就地标注勘误） |
| `2026-09-10-file-endpoint-recheck.md` | CV-145「全 500」撤回证据链：根因是 1×1 占位图让后端读取即崩 |
| `2026-09-11-filename-consumability.md` | 两类 filename 消费性定案（上传句柄可用 / 产物名 500） |
| `contract-20260910/` · `contract-20260910-file/` | 当日 openapi 契约快照 |
| `file-recheck-full/` · `file-recheck-stage1/` | 带文件端点逐个复验记录 |
| `generated-refs-20260910/` | 生成产物引用形态快照 |
| `session-20260910/` · `session-20260911/` | 会话画像快照（`scripts/analyze-session.mjs` 产物） |
| `openapi-2026-09-10.json` | 时点 openapi 原文 |

## 三、已删除

- `video-backend-test-1789875595087/`、`video-backend-test-1789875604280/`（2026-09-30）：仅 `raw.json`、无报告、全库零引用（`scripts/probe-video-backend.mjs` 的输出残留）。
- `video-backend-test-1792051633856/`（2026-10-15）：同上（3 张自造参考图 + `raw.json`）—— **事故产物**，见下条。
- ⚠️ **2026-10-15 事故留痕（勿忘）**：`scripts/video-backend-test.mjs` 这个名字命中 Node 默认测试发现的 `**\/*-test.mjs`，一次**裸 `node --test`**（本仓入口是 `yarn test:smoke`）把它当测试执行了 ⇒ **真打了生产后端**：health + 上传 3 张自造图 + 提交 ref2va / fl2va **两个真实视频任务**。**处置**：脚本改名 `scripts/probe-video-backend.mjs`（`scripts/` 下 `probe-*` 家族，与 `probe-video-jobs.mjs` 等一致）+ 加「被当测试文件执行即退出」的运行时护栏；新增守卫 `tests/test-discovery-hygiene.test.mjs`。**结论：真机探针/工具脚本一律不得以 `*-test.mjs` 命名。**
