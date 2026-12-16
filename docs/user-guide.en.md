# VideoBuddy User Guide

> This guide is organised by **what you actually do**, not by feature menu.
> Just want a film out the door? Read [section 3](#3-making-a-film-ten-steps). Something broke? See [troubleshooting](troubleshooting.en.md). Curious about the reasoning? See [Why VideoBuddy](why-video-buddy.en.md).

---

## 1. Installation and first launch

### 1.1 Install

Grab the installer from the [project download page](https://www.dshdesktop.cn/) or the [latest GitHub Release](https://github.com/tablilixian/video_buddy/releases/latest).

| Platform | Package |
| --- | --- |
| Windows x64 | NSIS installer (`.exe`) |
| macOS (Intel and Apple Silicon) | DMG |

**You do not need to install Node.js, pnpm, or any command-line tooling.** The package already bundles Electron, Node.js, pnpm and a pinned set of runtime dependencies. VideoBuddy does not modify your system PATH or your shell configuration.

> The package is large because the runtime and dependencies are already inside — you get a more predictable first launch and version combination in exchange.

### 1.2 First launch

The first launch prepares a default profile and starts the local services. Closing the window usually only hides it — **the app is still in the tray**. To actually quit, use "Quit" in the tray menu.

### 1.3 The three parts of the main window

```
┌────────────┬──────────────────────────┬──────────────┐
│            │                          │              │
│  Projects  │        Canvas           │  Conversation│
│            │                          │              │
│ your       │  script / storyboard /   │ what you said│
│ projects,  │  assets / sound /         │ agent's      │
│ groups,    │  subtitles / the cut —    │ receipts,    │
│ home       │  all of it, laid out      │ tool calls   │
└────────────┴──────────────────────────┴──────────────┘
```

- **Projects rail (left)**: switch projects, groups, and go back home.
- **Canvas (centre)**: every intermediate product of one film — script, storyboard cards, assets, last frames, voice-over, subtitles, the finished cut. You can drag them, select them, and redo any single one.
- **Conversation (right)**: you describe the film here; the agent replies here. **Chat is the entry point, not the product** — the deliverable is the film.

---

## 2. Two ways to work

Same canvas state, two paths:

| | **One-click cut** | **Fine adjustment** |
| --- | --- | --- |
| What you do | Say what you want, wait | Say what you want, then open the canvas and change cell by cell |
| Fits | First film, clear genre, you just need something publishable | Changing one line of dialogue, one voice-over segment, one shot's image |
| Produces | A complete finished film | The same film, with every spot you named actually changed |
| Key point | In "hands-off" mode the agent assumes the undecided details | Changing one shot re-renders one shot — not the whole film |

---

## 3. Making a film: ten steps

> This section is the backbone of the guide. The agent handles the mechanics; what you need is to **know what to look at and what to supply** at each step.

### Step 1 · Say what you want

Describe the film in the conversation on the right. The agent will ask a few key questions one at a time (mode, genre, duration and aspect, what assets really exist, whether you want voice-over) and you answer them.

**You see**: the agent asking questions, or — in hands-off mode — making assumptions and moving on.

**Common snag**: a vague description ("make a product video") buys you a round of questions. Stating the **genre, duration, aspect ratio and what footage you actually have** in one go removes most of them.

### Step 2 · The intent card

The agent shows you an **intent card** laying out what it understood, for you to confirm.

**You see**: a card listing the goal, structure and key points.

**What to do**: **check it item by item before confirming.** This is a hard gate — until the intent card is confirmed, the agent may not write the storyboard.

### Step 3 · The shooting script

The agent writes the **shooting script**: script into §00 / §03 / §05, storyboard into §04.

**You see**: a "shooting script" block appear on the canvas; the receipt carries a per-shot table.

**Common snags**:
- Knowledge content (explainers, principles, mechanisms) goes through an extra **three-question orientation** first (audience / the one thing to remember / duration and aspect).
- The script is written **section by section and merged**: whatever it sends replaces its part, and whatever it does not send is left alone. So you do not have to wait for one giant write.

### Step 4 · Confirm landing

You press "confirm landing" on the canvas. The Host runs three layers of validation and seeds the script into the canvas.

**You see**: a confirmation overlay; a checklist of anything missing.

**Common snag**: **do not rush ahead**. Nothing is generated per shot before landing (except the sample frames and the look sheet).

### Step 5 · Assets and consistency

This step handles "what does this person look like, and what is the place" consistency. The agent builds **asset cards** (character sheets and the like) that lock the character and the scene down.

**You see**: asset card nodes appear on the canvas.

**Common snag**: the locked description on an asset card needs your confirmation — without it, the same character looks different in every shot.

### Step 6 · Look anchors and keyframes

- With an asset card, its anchor is used directly; without one, a look sheet is produced first.
- Films with an explicit scene also produce a scene concept image.
- **Per-shot images are off by default.** Keyframes are only produced for shots whose composition or blocking must be nailed down.

**Common snag**: if keyframes were produced, there is one extra **keyframe confirmation** step.

### Step 7 · Per-shot images and upload

The agent generates the image for each shot (reference combinations first), then **uploads them one at a time** to obtain asset handles — uploads are asynchronous, one shot at a time.

**You see**: image nodes appearing one by one on the canvas.

**Common snag**: the generation backend is **single-task serial**; concurrent submissions queue up. A timeout does not retry all the way through — retry manually or adjust the parameters.

### Step 8 · Copy and voice-over

The agent produces structured copy: dialogue, sound-effect descriptions, music direction.

**You see**: a copy node on the canvas; a question in the conversation about whether you want voice-over.

**Where the voice comes from**:
- The agent creates a **voice anchor** first, then clones that same voice segment by segment — the backend cannot reproduce a voice reliably, so switching voice between segments is very audible.
- Multiple narration segments are synthesized in one pass and scheduled onto the timeline.
- **To use your own recorded voice**: add the audio to the asset library and reference it.

### Step 9 · Per-shot video

The agent generates one video per storyboard shot. One shot = one video to start; splitting a shot into segments uses the segment parameter.

**You see**: video nodes appearing shot by shot.

**Common snags**:
- The reference-combination path **needs at least 3 reference images**; only a first-to-last transition inside one shot uses 2.
- Non-chained shots are dispatched in one go; chained shots go in chain order.

### Step 10 · Compose and export

There are two composition paths, and the agent picks by genre:

| Situation | Path |
| --- | --- |
| Just clips in sequence | Lightweight composition |
| Subtitles cards, data cards, transitions, slides, or frame-accurate timeline control | **Code-driven composition** |

**You see**: render progress, a preview, and the finished cut landing on the canvas.

**Common snags**:
- **One render window renders one job.** Reusing a render window wedges the renderer (measured: the second job produced zero frames across 139 seconds). Let the current job fully finish before dispatching the next.
- On the code-driven path, the first thing is **not** to write the manifest — it is to render a draft. See it, then enrich it.
- To change one screen, use the "patch one section" tool. Rewriting the whole manifest turns "change one segment" into redoing the entire film.

**Quality check**: if you explicitly ask for it, the agent will check each shot and hand you a quality report. **It does not run unless you ask**, and the report is advisory — it does not trigger automatic rework.

---

## 4. Using the canvas

| Action | How |
| --- | --- |
| Select | Click a node |
| Redo a failed node | Right-click the node → "Retry" |
| Bring into the conversation | Select an asset → "Reference in chat"; a handle is inserted and the agent can use the image once you send it |
| Preview | Select a segment → "Preview" |
| Download the cut | Cut node → "Download" |
| Split a reference video | Right-click a video asset → "Split video" to break it into usable segments |
| Tidy the layout | Have the agent run "tidy layout" to arrange nodes by structure |

**The shot frame** wraps "everything belonging to one shot" (storyboard card + keyframes + video + last frame + voice-over). **Row order and column widths follow the nodes' current coordinates** — if you have dragged things around, ask the agent to tidy the layout again.

**Rows are decided by shot number, not by layout.** The storyboard card, the dialogue and the voice-over all follow their shot number, so seeing "the dialogue drifted into another column" usually means a storyboard card's size was polluted by a media dimension — a tidy-layout pass self-heals it.

---

## 5. The asset readiness gate

The canvas keeps an **asset checklist**. Assets in it have three states:

| State | Meaning |
| --- | --- |
| `pending` | **Still missing.** While any `pending` exists, **no film can be delivered**, and you get told exactly which ones |
| `waived` | **Explicitly dropped.** You confirm the asset is not needed and mark it — blocking without offering a way out makes the feature unusable |
| Ready | Generated or uploaded, and therefore referenceable |

Each asset also carries `neededBy` (which shots it serves) and `source` (generated / uploaded / library / stock).

> When you are blocked, open the checklist, **supply the ones you actually need** and **waive the ones you genuinely do not**. Do not waive everything — that is the same as switching the feature off.

---

## 6. Models, accounts and credits

- The **model catalogue** lives under Settings → Models and AI, and shares storage with the desktop. Changes take effect for creative sessions immediately.
- The selected model decides which pipeline the agent uses. **With no usable model** you will see "no usable text model" — usually the credentials failed to resolve, so go to Settings and confirm the API key was saved.
- **Sign-in and credits**: after signing in, a balance card appears in the left rail. The balance only has **available** and **frozen**; there is no total quota.
- **You get a quote before spending**: billable tools check the balance before running, and a tool call is refused if it is insufficient. A refusal **does not deduct credits**, but it does count as a failed delivery.

> For where audio assets come from and what you may commercially use, see the [FAQ](faq.en.md#can-i-use-the-music-and-sound-effects-commercially).

---

## 7. Settings: six sections

| Section | What it covers |
| --- | --- |
| **Connection and credentials** | Backend address, sign-in state, keys |
| **Models and AI** | The model catalogue and routing — this app's brain, shared with the desktop |
| **Creation defaults** | Defaults that affect generated output, **overridable per project** |
| **Appearance** | App-level appearance, the only place to change it |
| **Storage** | Asset library location, disk usage |
| **Advanced and diagnostics** | Troubleshooting switches, planned items |

> **Creation defaults are defaults, not law.** A project can override them — when the same defaults serve two different films, changing the project beats changing the global setting.

---

## 8. Data, backup and migration

| Data | Location |
| --- | --- |
| Data home | `~/.videobuddy` (override with `$VIDEOBUDDY_HOME`) |
| Project registry | `<data home>/canvas-studio/projects.json` |
| Project files | `<data home>/canvas-studio/projects/<project dir>/` (canvas state, assets, build output) |
| Groups | `<data home>/canvas-studio/groups.json` |
| Device id | `<data home>/canvas-studio/device.json` |
| Logs / installation id / profile selection | macOS `~/Library/Application Support/VideoBuddy`, Windows `%APPDATA%\VideoBuddy` |

**Backup**: a whole project is the `<data home>/canvas-studio/` directory — copy it.

**Migrating**: point `$VIDEOBUDDY_HOME` somewhere else, or copy `~/.videobuddy` across.

> **A trap worth knowing**: the desktop **never honours** an external `$DSH_HOME`. A `$DSH_HOME` exported by your own DeepSeek Harness CLI will not affect VideoBuddy's data directory. Use `$VIDEOBUDDY_HOME` to relocate it.

**The asset library location** can be changed under Settings → Storage. It also decides where the project registry and project directories live — when you change it, replace `<data home>/canvas-studio/` in the table above with the new location.

---

## 9. Updates

Packaged builds check `https://www.dshdesktop.cn/api/desktop/version` in the background. The background check **does not block startup**, and stays silent on network errors or an older server version.

- **Tray → Check for Updates**: the manual check, which reports a result even when you are already on the latest version. You are only asked whether to download when the server version is strictly newer than the local one.
- After confirming, a native "save update package" dialog opens where you can change the directory and filename; **cancelling that dialog does not start the download**.
- On macOS you get a DMG and drag the app into Applications. On Windows an NSIS installer is prepared and you are asked whether to quit and install.
- After installing and restarting, the app asks whether to delete the installer to free disk space.
- **A failed download or install does not damage the current version** — you can retry from the tray.

> Updating **does not touch your projects** — they live in the data home, not the install directory.

---

## 10. Advanced capabilities

### Profiles

A profile is a set of plugins, dependencies and patches. The tray's Profile menu lists the existing profiles plus the default `desktop` and `web`.

- Switching profiles **restarts the app** in an orderly way.
- A new profile is only recorded as "last known good" once the Host, the window and the client have all started; a failed start falls back to the previous working choice.
- **Switching does not copy the old profile's plugins across.** Each profile has its own combination.

### The bundled terminal

Tray → open the terminal. It prints the app version, the active profile, the profile directory and the data home.

VideoBuddy generates private `dsh`, `pnpm` and `node` shims in its own user-data directory and sets PATH **for that terminal process only** — your system PATH and shell configuration are untouched.

### Plugins

Plugins follow the upstream DeepSeek Harness plugin model. In the bundled terminal:

```sh
dsh plugin add <plugin>
dsh plugin remove <plugin>
dsh plugin update
```

The commands act on the **currently active profile** by default; an explicit `--profile <name>` always wins. **Restart the app after changing plugins** so the new ones enter the loader composition.

### LAN access

By default the service listens on `127.0.0.1` only. Opening it to the LAN requires confirming the risk prompt in settings — at that point devices on the same network can reach your local service. **Do not enable it unless you know what you are doing.**

---

## 11. When something goes wrong

Start with the [troubleshooting guide](troubleshooting.en.md): symptom → cause → self-check, ending with a known-boundaries table and a report template.

The single most useful action: **tray → Export Diagnostics**, which produces `diagnostics-*.zip` (logs, crash evidence, system info) and shows it in your file manager.

---

Next: [FAQ](faq.en.md) · [Troubleshooting](troubleshooting.en.md) · [Why VideoBuddy](why-video-buddy.en.md) · [Architecture](architecture.en.md)
