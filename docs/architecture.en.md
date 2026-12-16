# VideoBuddy Architecture

> For maintainers. How to use the product: [user guide](user-guide.en.md). When something breaks: [troubleshooting](troubleshooting.en.md). How to change it: [contributing](../CONTRIBUTING.en.md).
>
> This document only describes **what this repository owns**. The internal behaviour of upstream DeepSeek Harness (DSH) is outside our promise — upstream owns that.

## 1. Three-layer overview

VideoBuddy is assembled from three layers. Telling them apart is the first step to reading this repository.

```mermaid
flowchart TB
  subgraph Shell["① Desktop shell · dsh-plugin-desktop/"]
    Win[Electron windows / tray / dialogs]
    Prof[profiles and the bundled pnpm]
    Upd[Update check and download]
    Term[Bundled terminal]
  end
  subgraph Base["② DSH base · upstream deepseek-harness/"]
    Host[Cordis Host · Loader · plugin composition]
    Agent[Agent runtime / sessions / tool calls]
    Model[Model access / credentials / settings]
    Web[Web carrier (loopback HTTP + WebSocket)]
  end
  subgraph Canvas["③ Canvas layer · canvas-studio/"]
    Reg[Project registry / canvas state]
    Tools[Generation · composition · rendering tools]
    Frame[StudioFrame client UI]
    Skill[Skills and prompt assembly]
  end

  Shell --> Host
  Host --> Agent
  Host --> Model
  Host --> Web
  Canvas --> Host
  Web --> Frame
  Agent --> Tools
  Tools --> Reg
  Frame --> Reg
```

| Layer | Owner | Responsibility | Not responsible for |
| --- | --- | --- | --- |
| ① Desktop shell | This repo, `dsh-plugin-desktop/` | Native shell: windows, tray, profiles, bundled terminal, updates, diagnostic bundles, release | Not the main UI surface; never upstream internals |
| ② DSH base | Upstream `deepseek-harness/` (pinned) | Agent runtime, sessions, model access, credentials, settings, plugin loading, web carrier | Contains no concept of a canvas or a finished film |
| ③ Canvas layer | This repo, `canvas-studio/` | Project and canvas state, media generation / composition / rendering tools, the entire main UI, skills | Not its own agent runtime, not its own plugin loader |

> **Why three layers rather than two**: DSH supplies the "model + agent + session" capability; the canvas supplies the "finished film" output. They have different responsibilities and different release cadences — the base has to track upstream, the canvas has to track output quality. So the base is consumed as a **pinned upstream release package**, the canvas is implemented as an **owned Cordis plugin**, and the two meet inside the Cordis Host.

### How the three layers are wired together

The wiring lives in `dsh-plugin-desktop/cordis.patch.yml` — a declaration that patches upstream's default plugin table:

- **Inserts** the desktop's own plugins: `desktop-shell` (compatibility mode), `desktop-terminal`, `desktop-diagnostics`, `desktop-notifications`, `desktop-pnpm`, `desktop-profiles`, `desktop-updates`, plus `canvas-studio`.
- **Disables** upstream `ui-layout` and `ui-sidebar`: the canvas layer takes the whole root seat, and the upstream sidebar and root layout step aside with it.
- **Keeps** the upstream conversation seat: `StudioFrame` renders the official conversation slot on the right, so chat stays usable inside the canvas.
- **Keeps** upstream `web-runtime` behaviour but turns off "open a browser on start" and "print the URL" — a desktop launch has no terminal operator waiting for the readiness line.

## 2. Startup order

1. Electron takes the single-instance lock and reads the desktop's private profile/mode state.
2. The launcher prepares the active profile but **never rewrites the user's profile just to enumerate profiles**.
3. The launcher provides the current generation's native runtime, the `desktopProfiles` bootstrap and the bundled pnpm environment.
4. The Cordis root starts the Loader entries. **The desktop's own services are fully registered before any third-party plugin can read them.**
5. Upstream `dsh-base`, `dsh-web-app` and the profile's third-party bundles form the web carrier.
6. The Host binds loopback by default (all interfaces only after the user explicitly acknowledges the risk); Electron creates the `BrowserWindow` and loads the same-origin page from the loopback address.
7. **Only after the web surface loads successfully** is the tray created and the profile's last-known-good state committed.

Any profile or mode switch **disposes the current generation and starts a new one**. Service references, window objects and subprocess handles **must not be cached across generations** — this is the constraint the desktop shell breaks most easily and debugs least easily.

Platform differences (directory picking, menus, Dock icons, native materials, update downloads) are concentrated in the `ElectronPlatformStrategy` seam, selected once at startup; generation and runtime keep only the lifecycle flow shared by all platforms.

## 3. Who owns which surface

| Surface | Owner | Notes |
| --- | --- | --- |
| Main area (root seat) | **Canvas layer** | `StudioFrame` replaces the upstream default page; upstream `ui-layout` is disabled and the canvas provides the `ctx.layout` service it expects |
| Conversation (right) | **Upstream** | The conversation slot is kept and rendered by the canvas layer, so chat remains available |
| Sidebar | **None** | Upstream `ui-sidebar` is disabled; the sidebar client statically depends on `ui-layout`, and keeping it would break the client loader |
| Native window chrome, tray, menus | **Desktop shell** | Desktop-level confirmations, warnings and errors go to separate sandboxed modal windows, never into the web component tree |
| Settings and model panels | **Canvas layer** | The canvas provides the model directory, account and billing views |

> **Compatibility mode** requires the upstream default client to run **without any override**. If upstream behaviour must change, do it by shipping an owned client plugin that replaces a documented slot — never by patching the upstream package.

## 4. Data flow

Here is the main line for a single request to produce a film:

```mermaid
sequenceDiagram
  participant U as User
  participant F as StudioFrame (canvas)
  participant A as DSH Agent
  participant T as Canvas tool surface
  participant R as Project registry
  U->>F: say what should be made
  F->>A: submit the turn (with the project cwd)
  A->>T: call write_screenplay / write_storyboard / video_generate / compose …
  T->>R: persist canvas nodes and assets
  T-->>A: return tool results (node ids, @ref handles)
  A-->>F: write back to the conversation
  F->>R: render the film, persist it and fill the node pointers back
```

Three cross-cutting rules:

1. **Tools are the only write path.** Canvas state may only be written through the canvas tool surface; the UI must never mutate the state file directly.
2. **`@ref` handles are the only way to reference an asset.** The handles returned in tool results are the sole credential the model has for referring to assets.
3. **Rendered output lands back on the canvas.** When a render completes, the artefact is written back to its node together with lineage pointers.

## 5. State and persistence

| Data | Location | Notes |
| --- | --- | --- |
| Data home | `~/.videobuddy` | Override with `$VIDEOBUDDY_HOME` |
| Upstream runtime home | `$DSH_HOME` (**pointing at the directory above**) | Set by the desktop itself; a `$DSH_HOME` exported by a user-installed DSH CLI is never honoured |
| Project registry | `$DSH_HOME/canvas-studio/` | Project records, asset library, device id `device.json` |
| Canvas state | Inside the project directory | One canvas JSON per project, persisted event-driven |
| Session records | Under `$DSH_HOME` | Managed by upstream DSH |
| App logs / installation id / profile selection | macOS `~/Library/Application Support/VideoBuddy`, Windows `%APPDATA%\VideoBuddy` | The installation id lives in `identity/installation-id` |

> **A convention that is easy to miss**: the desktop never adopts an external `$DSH_HOME`. That keeps a user-installed DSH CLI from polluting VideoBuddy's data directory. To relocate the data directory, use `$VIDEOBUDDY_HOME`.

## 6. Packaging and runtime closure

- Release packages use Electron Builder with `app.asar`. Dependencies that need physical unpacking (pnpm, node-pty, Windows ACL / native files) live in `app.asar.unpacked`.
- The packaged runtime gate checks the ASAR entry and the physical runtime entry; **the profile fallback must not symlink to virtual ASAR paths that Node cannot resolve**.
- The root workspace uses Yarn `4.18.0`; the pinned upstream submodule keeps its own pnpm workspace, and upstream is only ever touched through the root `upstream:*` scripts.
- Brand assets are **derived at build time**: the tray icon and the app icon share one source, `canvas-studio/assets/brand/icon-mono.svg`, generated by scripts under `dsh-plugin-desktop/scripts/` — there is no second copy to drift.
- ffmpeg ships with the package, fetched and verified by `dsh-plugin-desktop/scripts/fetch-ffmpeg.ts`. Its licensing is covered by the [ffmpeg source offer](legal/ffmpeg-source-offer.md) and `dsh-plugin-desktop/THIRD_PARTY_NOTICES.md`.

## 7. Extension points

| Location | Who may extend | Notes |
| --- | --- | --- |
| `dsh-plugin-desktop/profile-service` | Desktop plugins | Read-only profile discovery and selection (selection takes effect on restart) |
| `dsh-plugin-desktop/pnpm` | Desktop plugins | Bundled pnpm and plugin execution |
| Cordis plugin loader | Third-party plugins in a profile | Managed by the upstream Loader; desktop plugins register before third parties |
| Canvas host tool surface | `canvas-studio/src/host-tools.ts` | The tools registered with the agent; keep `canvas-studio/docs/canvas-studio-tools.md` in sync |
| Canvas HTTP surface | `canvas-studio/src/routes.ts` | The `/canvas-studio/*` prefix; reads require a loopback request, writes additionally require same-origin |
| Canvas skills | `canvas-studio/skills/` | The agent's capability assembly; the chapters and `SKILL.md` are bound by the progressive-disclosure gate |

## 8. Deliberately not doing

- **Not modifying upstream.** No edits inside `deepseek-harness/`, no patches on `@deepseek-ai/*`, no overriding upstream slots, no moving dependency pins. Upstream upgrades are their own batch and **their own commit**.
- **Not introducing a second source of truth.** Canvas capability status has exactly one authority: `canvas-studio/docs/STATUS.md`. Every other document references it.
- **Not letting the data directory be polluted from outside.** The desktop sets `$DSH_HOME` itself; `$VIDEOBUDDY_HOME` is the external relocation entry point.
- **Not selling the plugin marketplace.** The market shell exists but is off by default and is not part of the product story.
- **Not promising upstream behaviour in our docs.** This document and the others describe upstream only as "the base we build on".

## 9. Deeper reading for maintainers

- [Canvas Studio architecture review](../canvas-studio/docs/canvas-studio-architecture-review.md) — the module map and completion matrix for the canvas layer.
- [Desktop service contract](../dsh-plugin-desktop/docs/plugin-services.md) — the stable contract and TypeScript examples for the two public services.
- [Package reference](../dsh-plugin-desktop/README.md) — the complete build, run, release and known-limitations reference.
- [Status table](../canvas-studio/docs/STATUS.md) — the single source of truth for canvas capability status.
- [Error handbook](canvas-studio-error-handbook.md) — the error-code index and the triage path.
