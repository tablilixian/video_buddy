# Troubleshooting

When something goes wrong, work through it in this order: **collect evidence from §1 → look up the symptom in §2 → check the known boundaries in §3 → use the template in §4 when reporting**.

> This document is for users and maintainers. For the lower-level error-code index, see the [error handbook](canvas-studio-error-handbook.md).

## 1. Where to look first

### 1.1 The three places that matter

| Where | How to get it | What is inside |
| --- | --- | --- |
| **Diagnostic bundle** | Tray icon → "Export Diagnostics" | Logs, crash evidence, startup timings and app info, packaged in one archive |
| **Log directory** | macOS `~/Library/Application Support/VideoBuddy/logs`, Windows `%APPDATA%\VideoBuddy\logs` | Runtime logs, rolled per launch |
| **Diagnostic output** | `<userData>/diagnostics/diagnostics-<timestamp>-<uuid>.zip` | The exported archive itself |

> A diagnostic bundle **may contain local paths, workspace IDs and session IDs**; crash dumps may contain process memory. Read it before sending it to anyone.

### 1.2 Where errors show up

| Where it appears | Meaning |
| --- | --- |
| In the conversation | An agent tool call failed; the raw text carries an **error code** (e.g. `CS-USER-001`) |
| As a red badge on a canvas node | Media generation or composition failed; the node shows a red error marker and a "retry" entry point |
| As a panel message | State projections such as effect tests or generation-queue occupancy |
| Only in the logs | Diagnostic information the UI intentionally hides — no need to go digging for it |

**When the message carries an error code, include the code in your report** — it points straight at the file and the triggering condition.

## 2. Common symptoms

### 2.1 The film will not come out: blocked on asset readiness

- **Symptom**: the conversation names specific assets, says they are not ready, and refuses to produce a film.
- **Cause**: the canvas "asset checklist" contains entries with `status: "pending"`, and those **block** delivery. Each entry also carries `neededBy` (which shots it serves) and `source` (generated / uploaded / library / stock).
- **Self-check**:
  1. Open the asset checklist and look at the named entries.
  2. Either supply the asset, or explicitly mark it as **waived** — blocking without offering a way out makes the feature unusable.
  3. Before waiving, confirm that asset is not important to the final cut.

### 2.2 Rewriting a prompt fails with "no usable text model"

- **Exact message**: `没有可用的文本模型，无法按你的描述重写提示词。请在「设置 → 模型」里选择一个模型后重试。`
- **Cause**: the model catalogue has no usable entry. Most often the **credentials failed to resolve**, so the model-list call returns an empty table.
- **Self-check**:
  1. Pick a model under Settings → Model and save it.
  2. Check that the provider's API key is filled in **and saved** (a value echoed in the field is not proof it persisted).
  3. Return to the conversation and retry.

### 2.3 Rendering produces no frames for a long time

- **Symptom**: the render window opens, then both progress and heartbeat stop and zero frames are produced.
- **Cause**: **reusing the render window** pins the render page's main thread. Measured on a real machine: a second job in the same window froze progress and heartbeat at 10 seconds and produced zero frames across 139 seconds, while a fresh window per job succeeded 3/3.
- **Self-check and workaround**:
  1. **One render window renders one job.** Wait for the current job to fully finish before starting the next — **do not run them concurrently and do not reuse the window**.
  2. "The renderer is stuck" and "the render window exited" are different states: the former shows progress and heartbeat stopping together, the latter shows the window disappearing.
  3. A render job with no write-back for roughly 10 minutes is judged as timed out.

### 2.4 Images are missing from the finished film

- **Symptom**: the image is visible on the canvas but absent from the cut.
- **Cause**: the renderer **does not wait for background images to load**.
- **Self-check**: make sure the `url()` background has a preload + `delayRender` fallback in the same file, or use an image component (`<Img>`) instead of a CSS background.

### 2.5 "@ref cannot find the asset"

- **Exact message**: `参考图 @ref[xxx] 在当前项目画布中未找到（或该素材尚未取得 Drama 文件名）`
- **Cause**: the reference handle is not a canvas node id. It is usually an asset filename or a truncated title passed off as a handle.
- **Self-check**:
  1. Use the **handle returned in the tool result** — do not assemble one by hand.
  2. Or paste the asset filename directly into the parameter.
  3. The error lists the **three closest candidates**; use one of them.

### 2.6 Audio breaks between shots / loudness jumps

- **Symptom**: the soundtrack cuts at shot boundaries, or some passages are noticeably louder or quieter.
- **Cause**: segments without an audio track did not get an equal-length silent track, and concatenating tracks at different sample rates corrupts the stream level.
- **Self-check**:
  1. Read the **audio pre-flight** panel before exporting.
  2. A BGM shorter than the film is padded with silence automatically and the tool tells you — adjust accordingly.
  3. Delivery loudness has a single reference (a −1.5 dBTP true-peak margin target). Report a clear deviation.

### 2.7 Subtitle styling does not match the example

- **Symptom**: font size, position or outline of the burned-in subtitles differ from what you expected.
- **Cause**: the built-in subtitle burn and the external command-line templates are two separate systems. The built-in one is unified to a short-video style (small white English on top, large white Chinese below, heavy black outline, centred at the bottom).
- **Self-check**: confirm you are using the **built-in subtitle burn** rather than an external template — external templates use a different base resolution, so the layout conversion differs.

### 2.8 "ffmpeg not found"

- **Exact message**: `未找到可用的 ffmpeg：应用内置的 ffmpeg 组件缺失或被移除，请重新安装应用后重试。若你自行管理 ffmpeg，可设置环境变量 FFMPEG_PATH…`
- **Self-check**: reinstall the app, or install ffmpeg yourself and set the `FFMPEG_PATH` environment variable.

### 2.9 Asset name rejected

- **Exact message**: `非法资产文件名: {name}`
- **Cause**: the filename contains invalid characters, or contains `..`.
- **Self-check**: rename it to plain ASCII letters and digits plus `-` and `_`. Asset names must be unique — a collision reports `已有同名资产`.

### 2.10 Generation or upload times out

- **Exact messages**: `Drama Backend {N}s 内未返回结果（已放弃重试）` / `文件上传 {N}s 内未完成`
- **Cause**: the generation backend is **single-task serial** — it handles one task at a time. Video generation endpoints are asynchronous (submit → poll).
- **Self-check**: retry later, or shorten that shot's duration. Note that **a timeout does not retry all the way through** — retry manually or adjust the parameters.

### 2.11 The app will not start

- **Self-check**:
  1. Tray icon → "Restart in Recovery Mode". The recovery page states the reason first, then offers four workflow tabs; destructive actions ask for a second confirmation.
  2. Check the crash evidence at `<userData>/crash-evidence/active-run.json`.
  3. Export a diagnostic bundle before reporting.

## 3. Known boundaries

These are things the current version **genuinely cannot do**. They are not bugs — don't burn time looking for workarounds:

| Boundary | Details |
| --- | --- |
| **One render job per window** | Reusing a render window reliably wedges it. The system now recycles on settlement and rebuilds on dispatch, but manually dispatching concurrent jobs will still collide |
| **Asset filename whitelist** | ASCII whitelist characters only; leading `.` and `..` are rejected. Names are globally unique |
| **CSR renderer field limits** | `mask` supports only `linear-gradient` / `url()`; `blend`, `perspective` and `backdrop-filter` are **entirely inert** in the current Remotion version (pixel-verified) — this is not a syntax mistake |
| **Audio component source** | `<Audio>` / `<Video>` must be imported from `@remotion/media`; importing them from remotion core throws under the web renderer |
| **Single-task serial generation backend** | One generation task at a time; concurrent submissions queue up |
| **The model list can be empty** | When credentials fail to resolve, the model-list call returns an empty table and the symptom reads "no usable text model" |

## 4. Report template

When opening an issue or sending a diagnostic bundle, fill these in — **it saves a round trip**:

```text
App version:
OS: macOS <version> / Windows <version>
Project: <project name, or a redacted project directory structure>
Model / provider used:
Genre or skill used:
Steps to reproduce:
  1.
  2.
  3.
Exact error text (paste in full, including the error code, e.g. CS-USER-001):
Expected result:
Actual result:
Diagnostic bundle: diagnostics-<timestamp>-<uuid>.zip (checked for sensitive data)
```

**Required**: app version, OS, steps to reproduce, and the **exact error text including its code**. The diagnostic bundle is optional but saves a triage round.

---

If you are changing the code rather than using the product, see [the architecture notes](architecture.en.md) (who owns which part) and [the contributing guide](../CONTRIBUTING.en.md) (how the gates run).
