# VideoBuddy FAQ

[中文](faq.md)

This page is ordered by what people actually ask. The [latest GitHub Release](https://github.com/tablilixian/video_buddy/releases/latest) and the [user guide](user-guide.en.md) define the shipped product scope; when something breaks, start with [troubleshooting](troubleshooting.en.md).

## What is VideoBuddy?

A **local-first AI video production workbench**. You describe what you want in the conversation, the agent breaks it into a storyboard, generates assets, voice-over and subtitles, and composes a finished film — with **every intermediate product laid out on one canvas**, where each cell can be changed and re-run on its own.

Your projects, assets and finished films stay on your machine by default (data directory `~/.videobuddy`).

## Is this an official DeepSeek product?

No. VideoBuddy is an independent community-maintained open-source project with **no affiliation to and no endorsement from DeepSeek**. Its base is the upstream [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness); the name is used only to describe that technical relationship.

## How is it different from ChatGPT, CapCut or Premiere?

| | VideoBuddy | A chat model | An editor |
| --- | --- | --- | --- |
| Delivers | **A finished film** | Text | Assets and a timeline |
| Intermediate products | On one canvas, individually re-runnable | Buried in the conversation | In your own library and project files |
| Who orchestrates | The agent, advancing by a creation spec, with your step-by-step confirmation | You | You |
| Local-first | Projects and films stay local | Cloud | Local |

It is **not** "an AI editor" — its strength is the stretch from requirement to finished film, and the fact that the intermediate products stay editable.

## Do I need a network connection?

Two separate things:

- **Creating needs the network**: calling models, running generation and sending reference images to asset services all require it.
- **Editing and compositing run locally**: rendering happens on your machine, and with local assets you can edit and composite offline.

**What leaves your machine, and to whom**, is written down in the [privacy policy](../PRIVACY.md).

## Do I need Node.js, pnpm or a command line?

No. The package already includes Electron, Node.js, pnpm and a pinned set of runtime dependencies. VideoBuddy does not modify your system PATH or your shell configuration.

## Which operating systems are supported?

The current installers cover **Windows x64** and **universal macOS** (Intel and Apple Silicon). **There is no Linux installer right now** — do not infer one from the cross-platform code in the source.

## Does the first launch download a runtime?

No separate Node.js or runtime download. The package is large because the runtime and dependencies are already inside, which buys a more predictable first launch and version combination.

The first launch prepares a default profile and starts the local services. The network is still needed for cloud models, update checks and downloading new versions.

## Is my data kept locally? What reaches third parties?

**Projects, assets and finished films stay on your machine** (`~/.videobuddy`).

**What leaves**: the prompts and reference assets you send to model providers, the requests sent to the generation backend, uploads to asset hosts, version checks and update downloads, and any model or tool provider you configure. **With a cloud model, those requests go to that provider.**

The item-by-item breakdown is in the [privacy policy](../PRIVACY.md).

## Does it modify the official DeepSeek Harness?

No. The repository pins an **unmodified** upstream release: **no patches to upstream packages, no overriding upstream slots, no moving dependency pins**. Upgrading upstream is a separate batch and a separate commit.

Presentation changes always ship as our own plugin replacing a documented slot — never as edits to upstream source.

## Why can I not deliver a film until the assets are ready?

The canvas keeps an **asset checklist**, and while it contains `pending` entries **delivery is blocked**, with the specific assets named. This is a designed gate, not a malfunction.

Fix it by **supplying what you actually need** and **waiving what you genuinely do not need**. Do not waive everything — that is the same as switching the feature off. See [user guide §5](user-guide.en.md#5-the-asset-readiness-gate).

## What export formats are supported?

- **Container and codec**: MP4 / H.264.
- **Aspect**: at the 1080 tier — 16:9 is 1920×1080, 9:16 is 1080×1920. The rendered size is the aspect pixels multiplied by the quality-tier scale factor.
- **Subtitles**: the built-in burn-in and the command-line bilingual templates are unified to a short-video style (small white English on top, large white Chinese below, heavy black outline, centred at the bottom). External templates use a different base resolution, so the layout conversion differs.

What a given film actually comes out as depends on which composition path it took and which tracks it used.

## Where does the voice-over come from? Can I use my own voice?

- By default the agent creates a **voice anchor** first, then clones that same voice segment by segment — the backend cannot reproduce a voice reliably, so a voice that changes between segments is very audible.
- **You can use your own voice**: add your recording to the asset library and reference it.
- Voices can be reused across sessions, again through the asset library.

## Can I use the music and sound effects commercially?

Two different sources with **different licences — do not mix them**:

| Source | Licence | Usable in a commercial film |
| --- | --- | --- |
| **Voice templates** (89 items — Common Voice 22.0 CC0-1.0 + AISHELL-3 Apache-2.0) | CC0 / Apache-2.0 | ✅ Yes |
| **Sound-effect library** (31 Mixkit items + 5 build-time synthesized) | Mixkit commercial-use-no-attribution / self-produced | ✅ Yes |
| **Edge TTS synthetic voices** (303 items) | Microsoft / Azure terms, **not redistributable** | ❌ Local preview only |

Every item's licence can be looked up one by one in the [audio library page](../canvas-studio/docs/audio-library/index.html) (search by filename, tag, language or licence). **Check it yourself before shipping**: for every piece of audio that ends up in the film, you need to be able to state its licence.

## Do I need to bring my own API key? How is quota handled?

- Yes. The model catalogue lives under Settings → Models and AI and shares storage with the desktop.
- **With no usable model** you will see "no usable text model" — usually the credentials failed to resolve, so confirm the API key was saved.
- **You get a quote before spending**: billable tools check the balance before running and refuse the call if it is insufficient. **A refusal does not deduct credits**, but it does count as a failed delivery.
- After signing in, a balance card appears in the left rail with **available** and **frozen** only — there is no total quota.

## Rendering is slow, or no frames appear

Start with [troubleshooting §2.3](troubleshooting.en.md#23-rendering-produces-no-frames-for-a-long-time).

The most common cause: **one render window renders one job**. Reusing a render window wedges the renderer (measured: the second job produced zero frames across 139 seconds). Let the current job fully finish before dispatching the next one, and **do not run them concurrently**.

## How do I upgrade? Will it overwrite my project?

The app checks for new versions in the background (without blocking startup), and you can check manually from the tray. After confirming, a native save dialog lets you choose where the installer goes — cancelling means no download starts. macOS gets a DMG, Windows an NSIS installer.

**Upgrading does not touch your project** — projects live in the data directory, not the install directory. A failed download or install does not damage the current version either, and you can retry from the tray.

## Can I import and export my projects and sessions?

- **Projects**: a whole project is one folder inside the data directory, so copy it. To migrate, copy `~/.videobuddy` across or point `$VIDEOBUDDY_HOME` somewhere else.
- **Sessions**: session records are managed by the upstream base; there is no user-facing export entry point today.

## Can I install plugins? What about a plugin marketplace?

**Plugins: yes.** VideoBuddy keeps the upstream DeepSeek Harness plugin model. Use `dsh plugin add` / `remove` / `update` in the bundled terminal; the commands act on the current profile and **you must restart the app afterwards**.

**The plugin marketplace**: the capability is in the repository, but it is **off by default and we do not sell it as a feature**. The current build has no usable marketplace page or installer.

## Where do I download it and report problems?

Download the installer from the [project download page](https://www.dshdesktop.cn/) or the [latest GitHub Release](https://github.com/tablilixian/video_buddy/releases/latest).

If something breaks, check the [troubleshooting guide](troubleshooting.en.md) (which includes a report template) first. If it is still unresolved, open a [GitHub Issue](https://github.com/tablilixian/video_buddy/issues/new/choose) with your OS, app version, reproduction steps and the **exact error text including its code**.

---

Further reading: [user guide](user-guide.en.md) · [troubleshooting](troubleshooting.en.md) · [Why VideoBuddy](why-video-buddy.en.md) · [privacy policy](../PRIVACY.md)
