# 真人音色模板

89 条可商用真人录音，覆盖 **38 种语言 × 性别 × 年龄段**，用来给画布的
`tts_voiceover` / `tts_narration` 提供 `refaudio` 音色锚。

> 2026-12-06 扩展：新增印度次大陆 9 种（孟加拉 / 泰米尔 / 泰卢固 / 马拉地 / 马拉雅拉姆 /
> 旁遮普 / 乌尔都 / 阿萨姆 / 奥里亚）与中东 / 高加索 8 种（波斯 / 希伯来 / 中 & 北库尔德 /
> 普什图 / 阿塞拜疆 / 亚美尼亚 / 格鲁吉亚）。阿萨姆语与阿塞拜疆语在 Common Voice 22
> 没有足够的女性标注，只保留男声；覆盖明细见选型分册。

> 和 [`../voice-refs/`](../voice-refs/) 的分工：那边是 **Edge TTS 合成音**，语言覆盖全、
> 适合快速试听和反推风格；这里是 **真人录音**，是商业成片唯一合规的克隆来源。
> 两套授权不同，不要混用。

## 内容

- `manifest.csv`：每条样本的语言、性别、年龄、时长、来源、许可、来源 ID。
- `index.html`：**按语言 / 国家分组的离线试听页**（布局与 Edge TTS 音色参考页一致）：
  侧栏语言筛选 + 每语言一节 + 卡片 + 连播。生成物，见「重新生成试听页」。
- `<lang>/<lang>-<f|m>-<age>-<nn>.wav`：24 kHz 单声道 16-bit WAV，响度统一到
  `-18 LUFS`，方便 A/B。
- 来源：Common Voice 22.0（CC0-1.0，37 种语言）+ AISHELL-3（Apache-2.0，中文）。
- 年龄是**录音元数据里的真实年龄段**，没有变声伪造；取不到目标槽位时按
  `fetch-voice-templates.mjs` 的降级表顺次回退，`manifest.csv` 记录实际年龄。

## 试听

```sh
open canvas-studio/docs/voice-templates/index.html
```

按语言分组挑音色：左下角语言下拉按「语言名（国家）」列全部 38 种，可叠加性别 / 年龄
筛选；「试听当前筛选」连播当前可见的样本。中文分三节 —— `zh`（中国，7 条，含儿童与
少年）、`zh-CN`（中国大陆）、`zh-TW`（中国台湾）；粤语 `yue` 单列（中国香港）。

### 重新生成试听页

```sh
cd canvas-studio

corepack yarn gen:voice-templates-page            # 重写生成物
corepack yarn gen:voice-templates-page --check    # 只比对，不一致退出 1
```

脚本 `scripts/gen-voice-templates-page.mjs` 直接读本目录的 `manifest.csv` 渲染，
**新增样本只要 manifest.csv 有记录，重跑即可自动进页**。语言码 → 中文语言名 / 国家的
映射表在脚本的 `LANG_LABEL` 里，与 manifest 的 `lang` 取值一一对应（漂移时 `--check`
会报错）。

## 重新抓取

```sh
# 全量（约 89 条；依赖 ffmpeg / ffprobe）
node scripts/fetch-voice-templates.mjs

# 只补指定语言
node scripts/fetch-voice-templates.mjs --langs=zh,en
```

脚本只从可匿名访问的镜像拉**单条**音频，不下载整包数据集；中间文件落在
`canvas-studio/.cache/voice-templates/`（已 gitignore）。

## 灌进本地资产库

首次安装或换机器后，资产库里还没有这 89 条。用下面的脚本导入，后续 agent 就能
直接 `list_library_assets(category="voice")` 找到 `lib:<id>`，不用每次重新入库：

```sh
# 先看会改什么（不写盘）
node scripts/seed-voice-library.mjs --library /path/to/asset-root --dry-run

# 正式写入
node scripts/seed-voice-library.mjs --library /path/to/asset-root
```

`--library` 是 Canvas Studio 的「资产库位置」，也就是包含
`assets-library.json` 和 `library/` 的目录。VideoBuddy 桌面版的实际值在
`~/.videobuddy/profiles/desktop/cordis.patch.yml` 的 `canvas-studio.config.assetDir`；
CLI 缺省是 `$DSH_HOME/canvas-studio` 或 `~/.dsh/canvas-studio`。

> **建议先退出 app 再执行**。运行中也能写（墓碑会挡住旧条目复活），但 app 的
> 内存缓存要等重启或一次资产库写盘才刷新。

脚本行为：

1. 备份 `assets-library.json` 到 `<library>/backups/`；
2. 把名字以 `TEST-` 开头的旧 voice 条目移出索引，媒体目录**移动**到
   `<library>/backups/removed-*/`，不直接删除；
3. 为 89 条模板建 `音色模板 · <文件名>` 条目，媒体拷成 `library/<id>/m_0.wav`；
4. 给被移除的旧条目写墓碑（`deleted`），防止运行中的实例把旧条目合流回来；
5. 已存在的同名条目只更新元数据，不换 `id`，项目里的 `lib:<id>` 不会断。

想保留旧条目就不加替换：`--keep-old`。默认只替换 `TEST-` 前缀，不会碰用户自己
建的其他 voice 条目。

> 写入后需要让运行中的 app 重新加载资产库（重启，或触发一次资产库写盘）才会在
> UI / `list_library_assets` 里看到新列表。

## 在创作里怎么用

1. 先查库：`list_library_assets(category="voice")`，拿到 `lib:<id>`；
2. 合成时传 `refaudio: "lib:<id>"`；
3. 多段旁白全片共用同一个 `refaudio` + 逐字相同的 `instructPrompt`。

库里没有目标语言 / 年龄时，才调 `list_voice_templates` 取模板绝对路径，再走
`attach_canvas_asset` → `add_to_library`。选型方法见
[`../../skills/voiceover-writing/references/voice-selection.md`](../../skills/voiceover-writing/references/voice-selection.md)。
