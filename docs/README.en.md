# VideoBuddy Documentation

[中文文档](README.md)

This is the VideoBuddy documentation index. The root [`README.en.md`](../README.en.md) is the 30-second product entry point; this page tells you what each document answers and when to read it.

Want to contribute? See [Contributing](../CONTRIBUTING.en.md).

## Pick by what you are doing

### I want to use this product to make a film

| Document | What you get | Status |
| --- | --- | --- |
| [User guide](user-guide.en.md) | The full path from installing to exporting a finished film | Being updated: the old version only covered installation, profiles, the terminal and plugin commands — the main surface (canvas, storyboard, assets, voice-over, subtitles, delivery) is not written yet |
| [FAQ](faq.en.md) | Direct answers to the questions people actually ask | Being updated: the question list is being rebuilt around the current product |
| [Troubleshooting](troubleshooting.en.md) | Start here when something breaks: symptom → cause → self-check, plus known boundaries and a report template | ✅ Available |
| [Why VideoBuddy](why-video-buddy.en.md) | What problem we solve, why local-first, why upstream is the base, and what we deliberately do not do | ✅ Available |
| [Privacy policy](../PRIVACY.md) | Where your data lives, what leaves your machine, and who receives it | Being updated: the legal entity and contact address are still missing, and it needs a legal review pass |

### I want to understand the product

| Document | What you get | Status |
| --- | --- | --- |
| [Architecture](architecture.en.md) | How the three layers fit (desktop shell / DSH base / canvas layer), who owns which surface, the data flow and persistence, packaging closure, extension points, and what is deliberately not done | ✅ Available |
| [Plugin development](plugin-development.en.md) | Writing ordinary DSH plugins and Desktop plugins, their lifecycle and debugging | Under maintenance: still written against the DSH base, to be unified in the DSH upgrade batch |
| [Plugin ecosystem proposal](plugin-ecosystem.en.md) | An open, composable, sustainable ecosystem vision and three principles | Under maintenance: same |

### I want to change the product

| Document | What you get | Status |
| --- | --- | --- |
| [Contributing](../CONTRIBUTING.en.md) | Environment setup, repository layout and hard boundaries, the verification chain, commit and numbering conventions, bilingual documentation rules | ✅ Available |
| [Desktop package reference](../dsh-plugin-desktop/README.md) | The desktop package's complete build, run, release and known limitations | Under maintenance |
| [Desktop service reference](../dsh-plugin-desktop/docs/plugin-services.md) | The stable contract and TypeScript examples for the two public services | ✅ Available |
| [Canvas Studio architecture review](../canvas-studio/docs/canvas-studio-architecture-review.md) | The module map and completion matrix for the canvas layer | ✅ Available |

## Status conventions

Capability labels use exactly three states:

| Label | Meaning |
| --- | --- |
| **✅ Available** | It is in the current build and the document can be followed as written |
| **Experimental** | It works, but the behaviour may change — do not depend on it as a stable contract |
| **Planned** | Not built yet. **"Planned" does not mean "already in your installer"** |

> This convention exists because of a specific past failure: the old docs said both "the plugin marketplace is built in" and "the marketplace has no page yet" at the same time, which sent people down a rabbit hole. Writing "not built" is always better than writing something that sounds available.

## Where facts live

One fact, one place — everything else links to it:

| Fact | Single source |
| --- | --- |
| Canvas capabilities and status | [`canvas-studio/docs/STATUS.md`](../canvas-studio/docs/STATUS.md) |
| Upstream version and commit | [`upstream.json`](../upstream.json) |
| Error codes and throw sites | [`canvas-studio/src/errors/catalog.ts`](../canvas-studio/src/errors/catalog.ts) (the code is the source; the handbook is an index) |
| Third-party license list | [`dsh-plugin-desktop/THIRD_PARTY_NOTICES.md`](../dsh-plugin-desktop/THIRD_PARTY_NOTICES.md) |

**The documentation does not copy the status table** — it references it. To check whether a capability exists, read that table.

## About the internal documents

These are engineering records. They are not part of the user documentation index, but they are worth reading before you change something:

| Location | What it is | When to read it |
| --- | --- | --- |
| `docs/plans/**` | Plans and decision documents | To find out why a design is the way it is |
| `docs/evidence/**` | Acceptance evidence (installers, upgrade runs) | To verify the evidence behind a claim |
| `docs/archive/**` | Archived historical material | To trace an older line of thinking |
| `docs/2026-*.md`, `docs/代码审查-*/**` | Process analyses and code-review records | To assess the blast radius of a past change |
| `docs/canvas-studio-error-handbook.md`, `docs/canvas-studio-error-system.md`, `docs/canvas-studio-task-timeout-spec.md` | Engineering docs on the error system and timeout discipline | Before changing error handling or timeouts |
| `canvas-studio/docs/**` (about 80 files) | The canvas layer's status table, technical plans, skill docs and acceptance records | Before changing the canvas layer |
| `canvas-studio/skills/**` | The agent's capability assembly and chapters | Before changing prompts or tool contracts |
| `deepseek-harness/**` | **The pinned upstream submodule** | Read-only; its own documentation is not part of this project |

## How the README files divide the work

The outer repository has two formal product READMEs plus one legacy-path compatibility entry:

- [`README.en.md`](../README.en.md) — the English product entry point.
- [`README.md`](../README.md) — the Chinese product entry point, covering the same product scope.
- [`README.zh.md`](../README.zh.md) — a compatibility page for the old Chinese path; it carries no independent content.

`README.i18n.yaml` records the bilingual hash for those two formal entry points only. `dsh-plugin-desktop/README.md` and `dsh-plugin-desktop/README.zh.md` are the package-level reference shipped with the npm package, and are more technical than the root README. `dsh-plugin-desktop/docs/` holds stable API contracts. `.agents/notes/implemented/` holds dated maintainer decision records — useful for tracing trade-offs, but not a replacement for user documentation.

## Maintenance rules

1. **If you change product behaviour, change the matching document.** Documentation is not a post-release patch.
2. **Both languages, same commit**: change the `.md` and the `.en.md` together, and update that bilingual pair's `.i18n.yaml` git blob hash in the same commit. The gate is `corepack yarn check:bilingual-docs`.
3. **Do not write things you have not verified.** Every capability claim needs a code or document reference, or an "experimental" / "planned" label.
4. **Never delete trademark or licence notices.** The trademark statement, the third-party licence list and `LICENSE` all stay.
5. **Describe upstream only as "base + compatibility"**. Do not promise upstream internal behaviour, or the docs go stale the next time upstream ships.
