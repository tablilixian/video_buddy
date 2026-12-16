# Why VideoBuddy

> This page is about judgement and trade-offs. To get going, read the [user guide](user-guide.en.md); for the structure, read [the architecture notes](architecture.en.md).

## 1. The starting point: AI can write the script but cannot deliver the film

Ask an AI for a 60-second voice-over script and you get it in thirty seconds. Turning that into something you can actually publish — storyboard, footage or stills, voice-over, background music, subtitles, alignment, export — takes five tools and five windows of shuttling.

The problem is not that any single step is impossible. It is that **the intermediate products do not live in one place**. The script is in a chat, the storyboard in a spreadsheet, the voice-over in an audio tool, the subtitles in an editor. Change one and you have to sync it to the others. By the third revision, you stop wanting to revise.

So VideoBuddy is not aiming at "a better generative model". It aims at **laying every intermediate product of one film out on a single canvas, where each cell can be changed and re-run on its own**.

## 2. Why local-first

Projects, assets, finished films and render output **stay on your machine by default** (data directory `~/.videobuddy`).

The reason is simple: a video project is a personal asset — largest in size, highest in reuse, and the last thing you want hosted on someone else's server. Local-first also has two useful side effects: you can edit and composite with the network off, and your asset library can grow without a quota.

> **The boundary, stated plainly**: local-first does not mean fully offline. Calling models, running generation and sending reference images to asset services all require the network. **What leaves your machine, and to whom, is written down in the [privacy policy](../PRIVACY.md).** Local-first means: **your project files and finished films stay local; only the necessary inputs leave.**

## 3. Why a canvas

The canvas is not "a visual wrapper". It solves three concrete problems:

1. **Seeing.** Which shots exist, each shot's dialogue, assets, voice-over, subtitles and duration — all spread out. Progress is not reported by an agent in prose.
2. **Changing.** Any single cell can be redone — re-render just that shot, replace just that voice-over, fix just that subtitle — without restarting the whole film.
3. **Not losing things.** Every intermediate product carries provenance, so you know where it came from and who touched it.

It comes with **two ways to work**:

- **One-click cut** (default): say what you want, wait for a film.
- **Fine adjustment** (advanced): open the canvas and redo cell by cell, shot by shot.

Both paths operate on **the same canvas state**. They are not two products.

## 4. Why upstream DeepSeek Harness is the base

A base layer needs an agent runtime, session management, model access, credentials, settings and plugin loading. Upstream [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) already does all of that well, and keeps doing it.

Building our own would buy nothing: users want films, not runtimes. **Treating upstream as the base and ourselves as the canvas** lets us put all of our engineering effort where the difference actually lives — whether intermediate products can be laid out and re-run one at a time.

## 5. Why we refuse to modify upstream

Upstream is not unusable — it is **not modifiable**.

- The base has to track upstream. When upstream ships, our gain should be "new capabilities for free". If we had changed things inside upstream, every upgrade would mean re-porting our changes — a hole we dig for ourselves.
- So this repository **does not patch upstream packages, does not override upstream slots, does not move dependency pins**. Upgrading upstream is a separate batch and a separate commit.
- By the same logic the compatibility requirement is: **the upstream default client runs without any override**. To change presentation, we ship our own plugin that replaces a documented slot — we do not edit upstream.

## 6. What we deliberately do not do

- **We are not a general chat shell.** The conversation is the entry point, not the product. The deliverable is a film.
- **We are not building an asset marketplace.** The asset library is "yours, accumulated", not someone else's shelf.
- **We are not building a cloud render farm.** Rendering happens on your machine.
- **We do not sell the plugin marketplace.** Its design lives in the repository (`dsh-community-market/`), but it is off by default and not part of the product story — we would rather make the film good first.
- **We do not make promises about upstream behaviour.** Where the docs describe the base, they say "base + compatibility" only, so an upstream upgrade does not make the docs wrong.

## 7. Who it is for

**It fits**:

- People who need to deliver a film, not just a paragraph of text.
- Creators with local footage who want a quick cut.
- People who want to "change one thing and re-run one shot" rather than redo everything.
- People who care where their project files live and want them on their own machine.

**It does not fit**:

- People who only want to chat with a model — a chat product is faster.
- Teams that need a whole cloud collaboration and review pipeline — that is a different product.
- Pipelines that need to mass-produce hundreds of templated videos — that is a different class of tool.

---

Next: [user guide](user-guide.en.md) · [FAQ](faq.en.md) · [troubleshooting](troubleshooting.en.md)
