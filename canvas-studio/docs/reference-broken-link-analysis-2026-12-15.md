# 参考「已断链」问题：彻底解决方案（面向后续数据）

> 日期：2026-12-15（定稿 v2）
> 范围：只保证升级后新写入的数据不再出现假断链；**存量历史数据不处理**（用户明确口径）
> 现状：`42b4cec297`（video 托盘记来源）、`8c59f6c966`（manual-only 隐藏输入 UI）已提交；**P0-1~P0-3 + P1 已按本文实施并提交本地 dev（未 push），全闸 5120 通过，待真机验收**（见 §10）
> 本文取代此前所有口头、日志和早期方案稿的口径

---

## 0. 先给结论

**目标定义（DoD 唯一判据）**：对修复后产生的新节点，只要参考素材仍在画布（或资产库）中，其参考位/详情托盘就**不出现**「参考已断链」；Host 改写节点 `filename`、客户端 store 快照过期、节点换名/重试自愈，都不影响显示。只有源节点被用户真正删除，或参考句柄本来就不是本画布/资产库的素材时，才允许无缩略图。

**根因一句话**：显示层把「句柄 → 缩略图来源」当成一个临时推断，而不是写路径里的硬不变量：

1. 来源记录 `refSources` 是**顺手记的**（各调用点自己记得传，裸句柄直接 `sourceRef: null`），不是写入必经的强制字段；
2. 句柄 → 本地资产的映射（`reference-manifest.json`）也**记账不全**：`upload_image` 绕过 `promoteAssetFile`，不写 manifest；
3. 显示层仍保留「用可变的 `node.filename === handle` 兜底」并在客户端过期 store 上计算。

**彻底方案**：把「来源记录」提升为**写路径不变量**，由两个 Host 单点兜底覆盖全部路径，显示层只信稳定来源（节点 id / `lib:`）：

| 优先级 | 动作 | 落点 | 解决的问题 |
|---|---|---|---|
| P0-1 | 生成入口统一补齐 `params.refSources`（缺失的逐句柄反查磁盘节点 + manifest） | `src/generate.ts` 的 `generateAsset` 入口 | 所有 agent 裸句柄、所有工具/重试/重放路径一次性覆盖 |
| P0-2 | `upload_image` 上传项目资产时补记 `reference-manifest.json` | `src/generate.ts` 的 `uploadImage`（或 `upload_image` 工具） | 旧句柄在节点换名/自愈后仍能反查回源节点 |
| P0-3 | 修掉现有「源码里有这行字」的弱守卫，补行为断言 | `tests/*` | 防止将来接线回退 |
| P1（辅） | `resolve-refs` 后就地同步客户端 store 中源节点 `filename` | `src/client/StudioFrame.tsx` 的 `resolveRefsForProject` | 关闭兜底链的残留失配与 UI 陈旧快照，非不变量成立的必要条件 |

做完 P0，**新数据的假断链在显示层不存在产生路径**；P1 顺手把旧的 filename 兜底也拉回一致。存量 277 类历史句柄不碰。

---

## 1. 断链到底是什么

UI 的「参考已断链」只出现在三个显示组件的占位卡渲染里：

| 位置 | 文件 |
|---|---|
| 节点卡参考托盘 / 参考槽 | `src/client/canvas/NodeInputCard.tsx` |
| 详情抽屉参考只读图 | `src/client/canvas/NodeDetailDrawer.tsx` |
| 详情参考槽编辑器 | `src/client/canvas/ReferenceSlotEditor.tsx` |

判定唯一实现是 `resolveReferenceSummaries`（`src/node-params.ts`）：

```text
给定参考句柄 name：
① params.refSources 有 handle === name 的条目？
   ├─ sourceRef 以 "lib:" 开头 → 回填 libAssets（source='lib'，不算断链）
   ├─ sourceRef 是画布节点 id → 在 nodes 按 id 找
   │     ├─ 找到 → node 命中，缩略图正常
   │     └─ 找不到 → node=null 且 source=null  【真断链：源节点被删】
② 没有来源记录（旧数据 / 裸句柄未记来源）→ 退回旧兜底：node.filename === name
   ├─ 找到 → node 命中
   └─ 没找到 → node=null，source 缺省  【假断链】
```

**两处 `node=null` 的语义不同**：`sourceRef` 存在但找不到节点 = 源节点真被删；没有来源记录且 filename 失配 = 假断链。UI 目前统一显示「参考已断链」，是用户困惑的表面来源。

**素材没有丢，生成也不依赖 `refSources`**：参考句柄就是 Drama asset_id，生成请求只发句柄；`refSources` 只被显示层读。删掉它图照样生成，只是缩略图显示不出来。

---

## 2. 素材落画布后的存储模型

| 存储 | 内容 | 角色 |
|---|---|---|
| `canvas.json` → `nodes[]` | `id`、`url`（指向 `assets/<file>`）、`filename`（后端句柄或产物名）、`generationPrompt`（JSON 串，参数全在里面） | 画布文档真相源 |
| `assets/<file>` | 实际落盘素材 | 素材本体 |
| `assets/reference-manifest.json` | `handles`: asset_id → 落盘文件名；`assetIds`: 文件名 → 最近上传 asset_id | 上传句柄的反查/加速缓存 |
| `generationPrompt.refSources` | `[{ handle, sourceRef }]`，`sourceRef` = 画布节点 id 或 `lib:<id>` | 仅显示层缩略图来源索引 |

**关键事实**：

- `refSources` 的读只在 `resolveReferenceSummaries`；写目前是「各调用点自己记得写」。
- manifest 的写只有 `recordReferenceHandle`，它**只被 `promoteAssetFile` 调用**（`src/generate.ts`）。`upload_image` 走 `uploadImage → uploadBytesToDrama`，全程不碰 manifest。
- `node.filename` 是可变字段：resolve-refs 惰性提升、自愈重试、character_sheet 覆盖都会由 Host 直接写盘改写它；客户端保存时 `ProjectRegistry.writeCanvas` 对 `filename` 有 Host 侧保护（`src/projects.ts` 的 `keepFilename`），磁盘保留新值而客户端 store 维持旧值。

---

## 3. 三条根因链（精确到代码）

### 3.1 写路径没有强制记录来源

| 路径 | 写入实现 | 是否记 `refSources` |
|---|---|---|
| UI image 参考槽 | `NodeInputCard.tsx` `commitRefs` / `resolveAndCommit` | 是（`learned` 来自 `resolve-refs` 的 `item.ref`） |
| UI video 全能参考托盘 | `NodeInputCard.tsx` `resolveIntoCategory` → `commitCategory` → `withCategorySources` | 本次已修（`42b4cec297`） |
| UI 详情参考槽 | `ReferenceSlotEditor.tsx` `commit` / `resolveAndCommit` | 是 |
| agent `@ref[节点]` | `resolveRefEntries` 返回 `sourceRef: node.id` → `recordRefSources` | 是（非裸句柄） |
| agent `lib:` 引用 | `resolveRefEntries` 返回 `sourceRef: lib:<id>` | 是 |
| agent 裸句柄 | `resolveRefEntryValue` 裸分支 `return { value, sourceRef: null }`；`recordRefSources` 跳过 null | **否，核心缺口** |

此外当前没有「所有生成工具在写节点前必须补全 `refSources`」的统一入口：每个工具自己决定是否调 `recordRefSources`，新增工具或改参数时很容易再漏。

### 3.2 manifest 记账不完整

`upload_image` 工具（`src/host-tools.ts`）的 `execute`：

- `uploadImage(a.imageUrl, ..., registry, projectId)` → `uploadBytesToDrama` 拿到 asset_id；
- `backfillUploadFilename` 把画布上 URL 末段匹配的节点 `filename` 写成这个 asset_id；
- 外链还会由 `ensureExternalImageNode` 建参考节点并带 `filename = asset_id`。

**但 `uploadImage` 不调 `recordReferenceHandle`**，manifest 没有这个句柄的映射。一旦源节点的 `filename` 后续被改写（重试自愈、重新 promote 换新句柄、覆盖产物），旧句柄就只剩「画布节点 filename 相等」这一条路，而它已经不相等了。

### 3.3 客户端 store 快照过期（旧兜底链的放大器）

`resolveRefEntries` 在 Host 侧 `promoteAssetFile` 成功后直接 `writeCanvas` 改写源节点 `filename`（`src/reference-resolve.ts`），`/canvas-studio/resolve-refs` 只回 `{ ref, handle }`，不回写源节点字段；客户端 store 仍持旧 filename。显示的 `refSources` 缺失时走兜底 `node.filename === handle` 就失配，表现为点参考的瞬间闪断链，reload 后恢复。

**注意**：这是症状级原因，不是全部。即使把 store 同步（旧稿 B2）做完，agent 裸句柄依然没有 `refSources` 且 filename 仍可能被改写；必须做 3.1 和 3.2。

---

## 4. 为什么必须是「单点补齐」而不是逐调用点打补丁

旧稿方案 A1 只改 `resolveRefEntryValue` 裸句柄分支，有三个漏洞：

1. **只覆盖工具调用入口**：`/canvas-studio/generate` 的节点重试（`retryStudioNode` 从节点 `generationPrompt` 取 params 直调 `generateAsset`）不经过 `resolveRefEntryValue`；之后任何新路由/重放分支还会再漏。
2. **反查会缺一条腿**：manifest 没有 `upload_image` 的句柄映射，裸句柄经 manifest 反查根本查不到；只改分支不补 3.2 无效。
3. **仍然依赖「谁记得调 `recordRefSources`」**：没有把不变量钉在 Host 的唯一生成入口上。

因此把补齐动作放在 `generateAsset` 入口（所有工具、重试路由、重放分支都必经），同时把 manifest 的缺口补上，才对「后续所有数据」成立。

---

## 5. 彻底方案（详细设计）

### 5.1 P0-1：`generateAsset` 入口统一补齐 `refSources`

**位置**：`src/generate.ts` 的 `generateAsset(registry, tool, projectId, params, signal)`，在函数顶部（必须先于 `replayDetachedAsset` 分支、早于任何节点落盘/`generationPromptOf(params)`）执行 `await attachMissingReferenceSources(registry, projectId, params)`。

**辅助函数（同文件内即可，manifest 读取已在同一模块）**：

```ts
// 句柄 → 画布节点 id 的确定性反查
async function resolveReferenceSourceId(
  registry: ProjectRegistry,
  projectId: string,
  handle: string,
  nodes: readonly StudioCanvasNode[],
): Promise<string | null> {
  // ① 磁盘上的 node.filename 精确命中
  const byName = nodes.filter((node) => node.filename === handle)
  if (byName.length > 0) return pickSourceNode(byName).id
  // ② manifest: handle → assetFile → 节点 url 的 assetKey
  const assetFile = await lookupReferenceAssetFile(registry, projectId, handle)
  if (assetFile === null) return null
  const key = `${projectId}/${assetFile}`
  const byAsset = nodes.filter((node) => node.url !== undefined && assetKeyFromUrl(node.url) === key)
  return byAsset.length > 0 ? pickSourceNode(byAsset).id : null
}
```

`pickSourceNode(candidates)` 必须有确定性规则（避免同一资产多节点时每次选不同 id）：

1. 优先未废弃的节点：`retired !== true && supersededBy === undefined`；
2. 再按 `createdAt` 新者优先；
3. 仍并列按节点 `id` 字典序，保证稳定。

**补齐流程**：

- 收集本节点会被显示的所有参考键的句柄：`allReferenceHandlesOf(JSON.stringify(params))`（覆盖 `filename` / `filenameTail` / `filenames` / `videoRefs` / `audioRefs` / 历史 `styleFilename`；即 `referenceNamesOf` 与 video 托盘的全部显示面）。
- 先读已有的 `params.refSources` 形成 Map（已有条目**一律保留**，不覆盖，避免把「用户/解析链已有来源」改成猜测）。
- 对每个缺失句柄：
  - `handle.startsWith('lib:')` → `sourceRef = handle`（资产库来源不依赖画布节点）；
  - 否则调 `resolveReferenceSourceId`；
  - 命中 → 写 `{ handle, sourceRef: nodeId }`；
  - 未命中 → 保持缺失（这是外部无锚点句柄，见 §8 边界，不伪造来源）。
- 只有新增了条目才写回 `params.refSources`（不留空数组噪音）。顺序按首次遍历顺序，保证可重复。
- 生成落卡时 `generationPromptOf(params)` 自动包含 `refSources`；自愈换名的 `replaceValuesInPromptJson` 会递归改写 `refSources[].handle`，不需要额外接线。

**自定义序列化审计**：

- 普通 image/video 工具都走 `generationPromptOf(params)`，天然带上。
- `character_sheet` 在 `generateCharacterSheet` 里手写 `generationPrompt: JSON.stringify({ image: params.filename, step: 'four-view' })`：它当前不通过 `referenceNamesOf` 暴露参考位，不属于现有断链显示面；但为防后续加显示位时再掉链，应顺手在 generationPrompt 里带上 `refSources`（仅存 `generationPrompt`，不得进后端请求体）。
- music/tts/extract_last_frame 的 `body`/自定义 generationPrompt 不涉及参考位展示（`referenceNamesOf`/video 托盘均不读），不纳入本次断链修复；但遵守同一原则：**显示参考字段必须有 `refSources`，请求体绝不夹带 `refSources`**。

**为什么这是必要的**：它把任何工具路径（包括将来新增工具、裸句柄、重试路由）都收敛到同一个入口，不再依赖每个调用点记得 `recordRefSources`。已有 UI 写入的 `learned` 仍优先生效，本函数只补缺口。

### 5.2 P0-2：`upload_image` 补 manifest 记账

**位置**：`src/generate.ts` 的 `uploadImage(sourceUrl, signal, port, registry, projectId)`。

- 当 `sourceUrl` 指向当前项目资产（`parseCanvasAsset(sourceUrl)` 能解析出 `projectId/file`，且与传入 `projectId` 一致）时，上传拿到句柄后调用
  `await recordReferenceHandle(registry, projectId, handle, file)`。
- 外链（http/https）没有本地 assetFile：`ensureExternalImageNode` 已建节点且 `filename = handle`，反查靠 §5.1 的 ① 命中，无需 manifest。
- 这一步同时覆盖 `upload_image` 工具与其它内部对画布资产的 `uploadImage` 调用；manifest 只是多记一条映射，不改变上传语义。

**为什么必须做**：没有这条映射，`upload_image` 产生的句柄在源节点 `filename` 被改写/重新 promote 后，§5.1 的 ① 和 ② 都查不到；agent 用旧句柄生成时仍会落成无来源 → 重新出现假断链。这是上一版方案 A1 漏掉的血管。

### 5.3 P0-3：行为守卫替换弱断言

- `tests/canvas-video-tray-req031.test.mjs` 当前对组件源码做正则匹配（`assert.match(card, /withCategorySources,/)` 等），符合「源码里有这行字」的伪验证，必须替换为行为断言（见 §7）。
- `tests/typed-refs.test.mjs` 保留并扩展真实的 `resolveReferenceSummaries` 行为测试。

### 5.4 P1（推荐但非必需）：resolve-refs 后同步客户端 store `filename`

**位置**：`src/client/StudioFrame.tsx` 的 `resolveRefsForProject`。

- `await resolveStudioRefs(projectId, refs)` 返回 items 后，对成功项且 `item.ref` 能在当前 store 找到同名节点、且 `node.filename !== item.handle` 的，调用 `actions.updateNode(projectId, item.ref, { filename: item.handle })`。
- 不额外落盘、不置脏：磁盘上 Host 已是新值；`ProjectRegistry.writeCanvas` 的 `keepFilename` 也会保护异步保存不把磁盘新值冲回旧值。
- 需要确认 `actions.updateNode` 不触发自动保存（当前实现是纯 store 更新，`persist` 由 `StudioFrame.handleUpdateNode` 额外调用），不需要新 action。

**定位**：做完 P0 后新节点显示按 `sourceRef` 节点 id 命中，不依赖 store filename；P1 只是让旧兜底链、`retry` 取用的 store 快照以及其它未来的 filename 消费者也保持一致，消除「点一下闪断链、刷新才好」的体验残留。若想最小改动，可不做 P1，不影响 P0 的验收结论。

---

## 6. 新数据路径覆盖表（为什么做完就闭环）

| 后续使用路径 | 句柄怎么来 | `refSources` 何时写入 | 源节点换名/自愈后显示 |
|---|---|---|---|
| UI image 槽选参考 | `resolve-refs` → handle | 组件 `commitRefs` 写 `learned`（已有） | 节点 id 命中 |
| UI video 托盘选参考 | `resolve-refs` → handle | `commitCategory` → `withCategorySources`（已修） | 节点 id 命中 |
| UI 详情参考槽换参考 | `resolve-refs` → handle | `ReferenceSlotEditor.commit` 写 `learned`（已有） | 节点 id 命中 |
| agent `@ref[节点 id/标题]` | `resolveRefEntries` | `recordRefSources` 写 `sourceRef=node.id` | 节点 id 命中 |
| agent `lib:` / `@ref[lib:...]` | `resolveRefEntries` | 写 `sourceRef=lib:<id>` | 资产库回填 |
| agent `upload_image`（画布资产）→ 裸句柄 | `uploadImage` 返回 asset_id | `uploadImage` 记 manifest + `generateAsset` 入口补齐（①/②） | ①或②命中节点 |
| agent `upload_image`（外链）→ 裸句柄 | 同上 | 建节点写 `filename=handle` + `generateAsset` 入口补齐（①） | ①命中节点 |
| agent 直接传已有节点 `filename` 当句柄 | 磁盘读到的句柄 | `generateAsset` 入口补齐（①/②） | 节点 id 命中 |
| 节点重试 / 换清晰度 / 重放 | 节点旧 `generationPrompt` 的 handle | 原 `refSources` 随参数保留；缺口由 `generateAsset` 入口补齐 | 节点 id 命中 |
| 自愈换名（`healReferenceFilename`） | replacements old→new | `replaceValuesInPromptJson` 同步改参数与 `refSources[].handle` | 节点 id 命中 |
| 用户删除源节点 | — | `sourceRef` 仍在，按 id 找不到 | 显示真断链（正确语义） |

**结论**：升级后产生的新参考，只要源还在画布/库，显示只走稳定 `sourceRef`；`filename` 怎么改、store 是否即时刷新都不再能让缩略图失效。只有删除源节点或外部无锚点句柄会无缩略图。

---

## 7. 验证方案（行为断言，必须能反向变红）

### 7.1 自动化测试

1. **来源反查单测**（`tests/typed-refs.test.mjs` 或新建 `tests/ref-source-backfill.test.mjs`，import 产物 `lib/**`）：
   - 节点 `filename === handle` → 返回该节点 id；
   - 节点 `filename` 已变但 manifest `handles[handle] = file` 且节点 `url` 指向该 file → 返回节点 id；
   - 两个候选节点 → 按确定性规则（未废弃/新→旧/id）稳定返回；
   - 无源 → 返回 null，不伪造来源。
2. **生成入口补齐行为测试**：构造项目 + 源节点，给出含裸句柄的 `params`，调用补齐函数/`generateAsset` 前处理，断言 `params.refSources` 包含 `{ handle, sourceRef: nodeId }`；再改写磁盘源节点 `filename`（模拟 promote/自愈），用产物 `lib/node-params.js` 的 `resolveReferenceSummaries` 复算，断言该参考 `node !== null`、0 断链。
3. **upload_image manifest 行为测试**：对项目资产 URL 调用上传路径（桩上传接口返回固定 handle），断言 `reference-manifest.json.handles[handle] === file`，且源节点换名后上述反查仍命中。
4. **UI 托盘接线行为测试**：不要源码正则。用纯函数或组件测试驱动「选择参考 → 写入 generationPrompt」的实际结果，断言 `refSources` 含 `learned`；再换名源节点后复算显示 0 断链。若现有测试环境只能跑纯函数，至少把 `withCategorySources` 输出 + 反查结果作为行为测试，并在 GUI 验收里覆盖组件接线。
5. **真断链回归**：删除源节点后 `resolveReferenceSummaries` 返回 `node=null, source=null`，显示仍出现「已断链」（不能被本次修复误消）。
6. **反向变异**（每条都要先变红再还原）：
   - 去掉 `generateAsset` 入口补齐 → 裸句柄测试失败；
   - 去掉 `uploadImage` manifest 记账 → 换名后的 upload 句柄测试失败；
   - 把 `withCategorySources` 的 `learned` 去掉 → 托盘行为测试失败；
   - 把 `resolveReferenceSourceId` 的 manifest 分支删掉 → ② 用例失败。

### 7.2 工程闸

按仓库铁律分层执行，缺一不可：

1. `clean.mjs`（如需清产物）
2. `tsdown` + `tsc -p tsconfig.json` + `tsc -p tsconfig.client.json --emitDeclarationOnly`（测试 import `lib/**`，只跑 tsdown 会测到旧码）
3. `yarn verify:loader`
4. `yarn test:smoke` 全量（当前基线 5112 通过 / 0 失败）
5. 反向变异结果记录到交付说明

### 7.3 GUI 真机验收（新建项目，不看历史项目）

1. 新建项目，上传/生成一张参考图，`upload_image` 返回裸句柄 → 用它生成图/视频 → 看节点参考位与详情抽屉：不显示「参考已断链」。
2. 让宿主改写/重生成该源节点（或触发重试换 filename）→ 目标节点参考位仍正常显示缩略图；重启项目后仍正常。
3. 三个 UI 入口各加一次参考（节点卡、详情抽屉槽、video 托盘）→ 重新打开项目，全部无假断链。
4. 删除源节点 → 目标节点参考位出现真断链占位（预期行为，不算故障）。
5. 资产库 `lib:` 引用 → 正常显示，删本地节点不影响。

---

## 8. 边界与明确不做的事

- **存量历史数据不处理**：不写回填脚本，不改旧 `canvas.json`；用户口径是「后面的使用正确即可」。旧项目里已有的 277 类无来源句柄、143 类历史断链不纳入本次验收。
- **真断链不消除**：用户删除源节点后继续显示占位是正确产品语义；本次只消灭「源还在却显示断链」的假阳性。
- **无画布锚点的外部句柄不是本次缺陷**：agent 若拿来路不明的外部 asset_id、本画布无对应节点，缩略图本来就无从显示；保持无来源占位。若后续要优化，是单独改占位文案（「外部参考，无画布缩略图」），不影响生成正确性。
- **不做 A2（把 manifest 下发客户端）**：显示组件拿不到 Host manifest，要新端点 + API + 多层 props，6-8 文件；P0 后新数据都有 `sourceRef`，不需要客户端反查 manifest。
- **不做 B1（resolve-refs 后整表 reload）**：整表 reload 与 `canvasIoChain`、`persistCanvasQueued`、未落盘编辑存在覆盖时序风险，收益可用 P1 的局部同步替代。
- **不碰 `deepseek-harness/`**；**不动 ffmpeg**；**不处理页面偶发历史遗留**（生成产物遗留文件、同源外链等多种语义不在本次断链修复范围）。
- **不 push commit**：仅本地提交，push 由用户手动执行（运行时 checkout 需要用户同步后才能真机验收）。

---

## 9. 实施清单（按顺序）

1. [P0] `src/generate.ts`：新增 `resolveReferenceSourceId` / `pickSourceNode` / `attachMissingReferenceSources`；在 `generateAsset` 入口调用。
2. [P0] `src/generate.ts`：`uploadImage` 对项目资产来源补 `recordReferenceHandle`。
3. [P0] `src/generate.ts`：`character_sheet` 自定义 generationPrompt 若带参考则携带 `refSources`（仅 generationPrompt，不进请求体）。
4. [P0] `tests/typed-refs.test.mjs`（或新增测试文件）补行为断言；替换 `tests/canvas-video-tray-req031.test.mjs` 的源码正则断言。
5. [P1] `src/client/StudioFrame.tsx` `resolveRefsForProject` 就地同步源节点 `filename`（不落盘）。
6. 跑全闸 + 反向变异 + GUI 真机验收；验收通过后再按仓库流程登记 CV 号（当前不预领号）。

---

## 10. 实施与验证记录（2026-12-15，待真机验收）

**改动文件**

| 文件 | 内容 |
|---|---|
| `src/generate.ts` | 新增 `pickSourceNode` / `resolveReferenceSourceId` / `attachMissingReferenceSources`；`generateAsset` 入口调用补齐；`uploadImage` 对项目资产补 `recordReferenceHandle`（写失败不让上传失败）；`generateCharacterSheet` 的 `generationPrompt` 携带 `refSources`（仅落盘，不进请求体） |
| `src/client/StudioFrame.tsx` | `resolveRefsForProject` 用 `nodesRef` 对照解析回执，就地 `actions.updateNode(projectId, ref, { filename: handle })`（仅内存态，不落盘不标脏） |
| `tests/ref-source-backfill.test.mjs` | 新增行为测试：磁盘 filename / manifest 反查、确定性选源、补齐保留/幂等/不伪造、`generateAsset` 入口落 `generationPrompt` 且请求体不夹带、`uploadImage` manifest 记账 + 换名反查 |
| `tests/canvas-video-tray-req031.test.mjs` | 删除 CV-5xx 源码正则守卫，改为 `withCategorySources` → `resolveReferenceSummaries` 行为断言（换名仍命中 + 删类别不误伤他类） |

**工程闸结果**：`canvas-studio build`（clean + tsdown + tsc host + tsc client emitDeclarationOnly）通过；`verify:loader` 通过；`test:smoke` 5120 通过 / 0 失败（基线红 0，名单外新增 0）。

**反向变异（均先变红后还原，还原后全闸复绿）**

| 变异 | 变红用例 |
|---|---|
| 删 `generateAsset` 入口 `attachMissingReferenceSources` | `P0-1 行为：generateAsset 入口为裸句柄补齐 refSources…`（1 条） |
| 删 `uploadImage` 的 `recordReferenceHandle` | `P0-2 行为：uploadImage 对项目资产补记 manifest…`（1 条） |
| `withCategorySources` 丢弃 `learned` | 托盘行为断言 + typed-refs 3 条（共 4 条） |
| 删 `resolveReferenceSourceId` 的 manifest 分支 | `P0-1 反查②` 等 4 条（含确定性选源、补齐、upload 换名反查） |

**未做 / 待办**：真机 GUI 验收（§7.3）；CV 号登记待验收通过后执行；存量历史数据未触碰；已 commit 本地 dev、未 push。
