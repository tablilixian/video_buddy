# Contributing

Thanks for taking the time to contribute to VideoBuddy.

VideoBuddy is a **local-first AI video production workbench**: your projects, assets and finished films stay on your own machine, and one canvas lays out the script, storyboard, footage, sound, subtitles and the final cut — every step is visible, editable and re-runnable in the same place.

Whether you are a regular user, a plugin author or a developer, there is a way for you to contribute.

> **Naming convention**: the application name, data directory and package name in this repository are all `VideoBuddy` (app id `com.videobuddy.desktop`, data directory `~/.videobuddy`). The outward-facing brand name is being decided separately. Please stick to `VideoBuddy` in documentation, UI copy and commit messages, and do not mix in other names.

## Regular users: using, reporting and spreading the word

- If something breaks or looks wrong, open an issue in the [repository](https://github.com/tablilixian/video_buddy/issues) and include your operating system (macOS / Windows), the app version and the steps to reproduce.
- Feature ideas and improvement suggestions are welcome as issues too.
- Write tutorials, share your experience, or help us proofread and translate the documentation.
- Before filing, skim the [FAQ](docs/faq.en.md) and the [troubleshooting guide](docs/troubleshooting.en.md) — it saves a duplicate report.

For the full walkthrough, see the [user guide](docs/user-guide.en.md).

## Plugin authors: extending the ecosystem

VideoBuddy is built on upstream DeepSeek Harness (DSH) and keeps DSH's plugin model. Before writing a plugin, read:

- [Plugin development](docs/plugin-development.en.md): how to write ordinary DSH plugins and Desktop plugins, their lifecycle, compatibility mode and debugging.
- [The DSH plugin ecosystem proposal](docs/plugin-ecosystem.en.md): an open, composable and sustainable ecosystem vision, plus three principles — composition first, clear declarations, compatibility first.
- [DSH Community Fabric Draft](dsh-community-fabric/README.zh.md): the public discussion of Manifests, Capabilities, Host Descriptors and event contracts.
- [Community Market design](dsh-community-market/docs/market-shell.zh.md): how a marketplace discovers plugins, and why "listed" does not mean "security reviewed".

> `dsh-community-fabric` and `dsh-community-market` currently contain **documentation only and are not loadable**. Both are design drafts, not shipped features.

Plugins that follow the proposal coexist more easily with other plugins.

## Developers: contributing code

### Development environment

| Requirement | Version |
| --- | --- |
| Node.js | `^22.19.0` or `>=24.0.0` |
| Package manager | Yarn `4.18.0` (invoked through Corepack; the root `packageManager` field is pinned) |
| Dependency layout | `nodeLinker: node-modules` |

```sh
git submodule update --init --recursive   # fetch the pinned upstream submodule
corepack yarn install --immutable         # install exactly what the lockfile says
```

Common commands:

```sh
corepack yarn dev       # start the desktop dev environment (needs a GUI)
corepack yarn build     # build all four workspaces
corepack yarn typecheck
corepack yarn test
corepack yarn check     # the complete headless gate
```

The upstream submodule keeps its own pnpm workspace — always go through the root scripts:

```sh
corepack yarn upstream:version
corepack yarn upstream:install
corepack yarn upstream:build
```

### Repository layout

| Path | Responsibility |
| --- | --- |
| `canvas-studio/` | Canvas layer: project and canvas state, generation / composition / rendering tools, client UI, skills |
| `dsh-plugin-desktop/` | Desktop shell: Electron bootstrap, windows and tray, profiles, terminal, updates, packaging and release |
| `dsh-community-fabric/` | Community interoperability spec drafts (documentation only, not loadable) |
| `dsh-community-market/` | Plugin marketplace shell design (documentation only, not loadable) |
| `deepseek-harness/` | **The pinned upstream submodule**; its version and commit live in `upstream.json` |
| `patches/`, `.yarn/patches/` | Dependency patches |
| `scripts/` | Repository-level gates and tooling |
| `docs/` | Product and engineering documentation |

The three owned packages share the outer Yarn workspace; the upstream submodule is not part of it.

### Things you must not change

These are hard boundaries — touching them breaks the upgrade path or the compliance notices:

- **Any file inside `deepseek-harness/`.** Upstream upgrades happen as a **dedicated pin commit**, never bundled into a feature change.
- **The `DSH_HOME` mechanism and the `~/.videobuddy` data-home isolation contract.**
- **The versions of `@deepseek-ai/*` packages**, pinned centrally by `upstream.json`.
- **Model names and provider ids.**
- **Trademark notices, the third-party license list (`THIRD_PARTY_NOTICES.md`) and `LICENSE`.**

### The verification chain

The full gate (all four workspaces):

```sh
corepack yarn check
```

It expands to:

| Stage | Contents |
| --- | --- |
| `check:layout` | Bilingual document consistency, architecture dependency direction, voice references and library, upstream origin, `verify-layout` |
| `dsh-community-fabric check` | The draft package's own gate |
| `dsh-community-market check` | The market shell's own gate |
| `dsh-plugin-desktop check` | Build, typecheck, unit tests, runtime closure, CLI / Loader / Profile boot, licenses, reliability |
| `canvas-studio check` | Three-stage IIFE, typecheck, generated-artifact consistency and compile output, loader verification, smoke |

For iterating inside the canvas package use this one (**the order must not change**):

```sh
cd canvas-studio
corepack yarn typecheck && corepack yarn build && corepack yarn verify:loader && corepack yarn test:smoke
```

- `test:smoke` runs against the **compiled output** in `lib/`, so `typecheck` and `build` must pass first.
- `test:smoke` is a gate wrapper: the failure set must be a subset of `tests/baseline-red.json` to pass. The baseline is currently empty, so **any red is a real regression**. Use `test:smoke:raw` to run raw `node --test`.

Builds, typechecks, unit tests and loader smokes must stay **headless-safe**: no windows, no GUI dependency, no network.

### Commits and pull requests

- Message format: `type(scope): Chinese summary`, then a blank line and `-` bullets. The repository's actual convention is visible in `git log`.
- Common scopes: `canvas-studio` / `desktop` / `scripts` / `docs`.
- **Ship desktop behaviour changes and documentation changes as two separate commits**; upstream pin updates get their own commit.
- `git add` exact paths — never `git add <directory>`.
- Run `corepack yarn check` locally and keep it green before committing. **The maintainer pushes.**
- Describe three things in the PR: what changed, why, and how it was verified.

### Numbering and the status ledger

- A **CV number** is the largest number in the canvas status table plus one. **Grep the whole `docs/` tree before claiming a number** (we have collided three times).
- The **single source of truth for status** is `canvas-studio/docs/STATUS.md`. Other documents reference it; they do not duplicate it.
- When you change canvas behaviour, finish with four steps: update the status column and the §8 change log in `STATUS.md` → describe the implementation in `canvas-studio/docs/canvas-ux-backlog.md` → sync `canvas-studio/docs/tracking.md` when REQ/BUG entries are involved → include the entry number in the commit message (e.g. `feat(canvas-studio): … (CV-528)`).

### Documentation rules

- **Both languages, same commit**: if you change a `.md`, change the matching `.en.md` in the same commit.
- Update that bilingual pair's `.i18n.yaml` in the same commit, recording the git blob hash of both files:

  ```sh
  git hash-object --path=docs/architecture.en.md -- docs/architecture.en.md
  ```

  Skip this and `corepack yarn check:bilingual-docs` goes red.
- If you change product behaviour, update the matching user documentation in the same commit.

## License and contributor declaration

This project is released under the [GNU General Public License v3.0 or later](LICENSE). Submitting a pull request means you agree to license your contribution under the same license.

We use the [Developer Certificate of Origin 1.1](https://developercertificate.org/) (DCO), not a CLA:

- Every commit must carry a `Signed-off-by` line; `git commit -s` generates it for you.
- The declaration means you have the right to submit the code and agree to its distribution under this project's license.
- Copyright stays with you; there is no extra document to sign.

The name and email in `Signed-off-by` must be real and reachable.

## Joining the technical team

If you would like to join the technical team, get in touch at [t4wefan@qq.com](mailto:t4wefan@qq.com).

## Code of conduct

Please keep it friendly and respectful, and keep the discussion about the work. We want this to be a community that welcomes newcomers. The full [Code of Conduct](CODE_OF_CONDUCT.en.md) applies to all project spaces.
