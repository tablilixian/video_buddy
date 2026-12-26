/**
 * Canvas Studio 错误码注册表（catalog）。
 *
 * 这是「错误收敛」的单一事实来源：每条用户/AI 可见的错误都必须在此登记，
 * 声明其受众、严重度、可恢复性与首选展示面。新增错误 = 在此加一条
 * `registerError(...)`，禁止再用裸 `throw new Error('...')` 抛出可展示错误。
 *
 * 模块 A–K 与 docs/canvas-studio-error-handbook.md 一一对应；本文件先登记
 * 跨模块的「代表样例」（每模块 1–2 条），其余历史错误按 docs 附录的迁移清单
 * 分批补登。self-registering：在 Host / Client 入口各 `import './errors/catalog.js'`
 * 一次即可让全部错误码生效。
 *
 * 命名：`CS-<MODULE>-<NN>`
 *   MODULE: GEN 任务/超时 · PROV 供应商 · USER 工具入参 · COMP 合成 ·
 *           NODE 重试 · EFFECT 效果测试 · NET 后端通信 · H3IR H3 预检 ·
 *           REF 参考素材 · FFMPEG 基础设施 · AUTH 登录态 · STORY 故事板门禁
 */

import { registerError, type CanvasErrorSpec } from '../error-system.js'
// CV-235：占位值纪律句的唯一源 —— 同一份字面量既挂进工具 description（事前），
// 也拼进下面 CS-PARAM-002 的文案（事后）。方向是 catalog → param-guard 单向。
import { PLACEHOLDER_PARAM_RULE } from '../param-guard.js'

const SPECS: CanvasErrorSpec[] = [
  // ── A 任务调度与超时 ──────────────────────────────────────────────────────
  {
    code: 'CS-GEN-204',
    module: 'GEN',
    severity: 'S2',
    // 用户需要知道「没出图」，AI 需要知道「可以重试/缩短时长」。
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    // 「后端一直没回」三级处置归「服务不可达」：三态卡的提示是「请确认后端已启动」，
    // 正是此时该做的事（比泛泛的「重试一次」有用）；重试仍是可点的次行动。
    uiKind: 'unreachable',
    userMessage: 'Drama 后端在 {n} 秒内未返回结果（已放弃重试）：{note}\n本次可能是时长超出该档上限——可稍后重试或缩短时长。',
    devMessage: 'DRAMA_TIMEOUT_MS 触发；probeQueueDepthNow 返回 {note}；原始信号：{signal}',
    recoveryHint: '缩短生成时长 / 稍后重试；若频繁发生检查后端是否被占用或传输层是否静默退回 300s。',
  },
  {
    // 阶段二迁移（generate.ts 上传超时域）：原裸 `文件上传 {N}s 内未完成`。
    code: 'CS-GEN-205',
    module: 'GEN',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '文件上传在 {n} 秒内未完成：后端可能繁忙或文件过大——可稍后重试，或压缩素材后再上传。',
    devMessage: 'UPLOAD_TIMEOUT_MS 触发（{n}s）',
    recoveryHint: '稍后重试；若大视频/大参考音频频繁超时，检查后端是否被占用或传输层是否静默退回 300s。',
  },
  {
    // 阶段二迁移（generate.ts 生成响应失败 / video2vl）：原裸 `生成失败: <describeError>`。
    code: 'CS-GEN-206',
    module: 'GEN',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '生成失败（后端返回错误）：{safe}',
    devMessage: 'describeError: {detail}',
    recoveryHint: '查看 dev 详情定位后端错误；可重试或换参数 / 换参考图。',
  },
  {
    // CV-239：用户打断 / 取消（executor 的 signal 分支、排队等待被取消、dramaPost
    // 的 abort 透传统一收敛到本码）。客户端按码把占位节点**移除**而不是标红
    // 「生成失败」——取消不是故障（2026-09-24「测试多任务2」会话：一次打断在画布
    // 上留下约 10 个红色失败占位，全部是「没执行」或「被取消」的调用）。
    code: 'CS-GEN-207',
    module: 'GEN',
    severity: 'S3',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '生成已取消。',
    devMessage: 'generation aborted before completing: {detail}',
    recoveryHint: '这是主动取消，不是故障；需要时重新发起生成即可。',
  },

  // ── B 生成后端通信 ────────────────────────────────────────────────────────
  {
    code: 'CS-NET-001',
    module: 'NET',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '生成服务暂时连不上（已重试一次），请稍后重试或检查服务是否可达。',
    devMessage: '网络错误且 2 次均失败：{cause}',
    recoveryHint: '确认 Drama Backend ({host}) 可达；检查本机网络 / 代理。',
  },
  {
    // 仅开发者：undici dispatcher 符号缺失导致传输层静默退回 300s。
    // 用户看不懂也无法处理，生产环境完全隐藏，仅开发期日志可见。
    code: 'CS-NET-002',
    module: 'NET',
    severity: 'S3',
    audience: ['developer'],
    recoverability: 'auto',
    channel: 'log',
    userMessage: 'fetch 传输层超时上限未生效，长视频可能被提前掐断。',
    devMessage: '无法抬高 fetch 传输层超时上限，退回 undici 默认 300s：{detail}',
    recoveryHint: '在进程首请求前发一次廉价探活，确保 undici 全局 dispatcher 符号就位。',
  },
  {
    // 阶段二迁移（generate.ts 上传连接失败）：原裸 `文件上传连接失败: <cause>`。
    // 网络不可达是 agent / 开发期信息，用户看不懂也无法处理 → 仅 agent+developer。
    code: 'CS-NET-003',
    module: 'NET',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '文件上传连接失败，请检查 Drama Backend 是否可达后重试。',
    devMessage: '上传 fetch 异常：{cause}',
    recoveryHint: '确认 Drama Backend 可达；检查本机网络 / 代理。',
  },
  {
    // 阶段二迁移（generate.ts 上传 404）：后端未注册上传端点，纯配置/版本问题 → developer。
    code: 'CS-NET-004',
    module: 'NET',
    severity: 'S1',
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '文件上传失败（HTTP 404）：后端未注册上传端点，请确认 Drama Backend 版本。',
    devMessage: 'POST /api/v1/generate/upload 返回 404；期望端点已注册',
    recoveryHint: '升级 Drama Backend 到含 /api/v1/generate/upload 的版本。',
  },
  {
    // 阶段二迁移（generate.ts 上传非 2xx）：状态码非用户可处理 → agent+developer。
    code: 'CS-NET-005',
    module: 'NET',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '文件上传失败（HTTP {status}），请稍后重试。',
    devMessage: '上传返回非 2xx：HTTP {status}',
    recoveryHint: '非 4xx 类可重试；4xx 多为请求体 / 参数问题，检查上传内容。',
  },
  {
    // 阶段二迁移（generate.ts 上传成功却无 filename）：响应结构异常 → developer。
    code: 'CS-NET-006',
    module: 'NET',
    severity: 'S1',
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '文件上传成功但后端未返回文件名，上传通道异常，请联系开发。',
    devMessage: '响应未含 filename/name/data.url：{data}',
    recoveryHint: '检查 Drama Backend 上传响应结构是否与 ComfyUI 原生 {name,subfolder,type} 一致。',
  },
  {
    // 阶段二迁移（generate.ts downloadBytes / 三视图拼图 / 音频下载）：远程 HTTP 失败。
    // 用户只需知道「下载失败可重试」，原始状态码进 devMessage 脱敏隐藏。
    code: 'CS-NET-007',
    module: 'NET',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '下载「{label}」失败，请稍后重试或检查素材来源是否可达。',
    devMessage: 'fetch 非 2xx：{label} -> HTTP {status}',
    recoveryHint: '确认来源 URL 可访问；若为后端产物，检查生成是否成功。',
  },
  {
    // 阶段二迁移（generate.ts downloadBytes 超字节上限）：用户可压缩重试 → 用户可见。
    code: 'CS-NET-008',
    module: 'NET',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '下载「{label}」体积超过上限，请压缩后重试。',
    devMessage: '超过 {maxBytes} 字节（label={label}）',
    recoveryHint: '降低素材分辨率 / 质量后再上传或下载。',
  },
  {
    // 阶段二迁移（generate.ts assertSafeDownloadUrl）：SSRF / 受限网段拒绝。
    // 来源是 agent 提供的 URL，用户看不懂也无法处理 → agent+developer，仅日志。
    code: 'CS-NET-009',
    module: 'NET',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '下载地址不安全或不在允许范围内，已拒绝。',
    devMessage: 'SSRF/地址校验拒绝：{detail}',
    recoveryHint: '只允许 http/https 且非受限网段（loopback/私网/链路本地/保留）的下载地址。',
  },
  {
    // 阶段二迁移（generate.ts 生成响应缺产物 URL）：后端返回结构异常 → developer。
    code: 'CS-NET-010',
    module: 'NET',
    severity: 'S1',
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '产物尚未准备就绪或生成响应结构异常，本次结果不可用。请勿重复生成以免二次扣费；若反复出现请反馈 DramaServer。',
    // 2026-11-23 换代：此码现也用于「succeeded 但 result_status 非 ready / 无 download_url」
    // （generation-client.ts throwIfResultUnavailable + generate.ts 下载点）。旧 devMessage
    // 还停在 legacy 的 full_url/job_id 口径，真机日志（16:06/16:22）据此会误判成创建响应故障。
    devMessage: '产物不可用：succeeded 但 result_status 非 ready，或终态输出无 download_url（legacy: response 未含 full_url / data[0].url / job_id）',
    recoveryHint: '检查 generation 快照 result_status 是否为 ready、outputs[].download_url 是否存在；不要重试整单（二次扣费），反馈 DramaServer。',
  },

  // ── D 供应商层 ────────────────────────────────────────────────────────────
  {
    // 典型「用户看不懂、不会处理」但开发期有用的错误 → 用户给脱敏提示，dev 看细节。
    code: 'CS-PROV-001',
    module: 'PROV',
    severity: 'S1',
    audience: ['user', 'developer'],
    recoverability: 'fatal',
    channel: 'node',
    // 缺 Key 是唯一「重试必然复发」的典型：主行动必须是「去设置」，重试只能当次按钮。
    uiKind: 'config',
    userMessage: '视频生成（fal）未配置 API Key，生成已停止。请在设置中配置后重试。',
    devMessage: 'fal adapter 缺失 apiKey：{detail}',
    recoveryHint: '在运行时配置 fal API Key（setRuntimeConfig）。',
  },
  {
    code: 'CS-PROV-002',
    module: 'PROV',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '请求的视频供应商「{p}」未注册或不支持「{op}」。',
    devMessage: 'registry 查询失败：{detail}',
    recoveryHint: '检查 providers/registry 是否包含该供应商且声明支持该操作。',
  },

  // ── E 工具入参校验 ────────────────────────────────────────────────────────
  {
    code: 'CS-USER-001',
    module: 'USER',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '参考图 @ref[{ref}] 在当前项目画布中未找到，请先生成或上传该节点。{hint}',
    devMessage: 'findNodeByRef 未命中：{detail}',
    recoveryHint: '确认 @ref 令牌拼写；或先运行生成该参考图的工具。',
  },
  {
    // CV-238：裸画布节点 id 当 Drama 句柄传（2026-09-24 会话 21 连败的根因形态），
    // 在发后端之前拦下，报错本身教模型正确取法。
    // 2026-11-23 更正：判据从「UUID 形态」收窄成「本项目画布上真有这个节点」——
    // B3 迁移后参考句柄本身就是 asset_id（UUID），纯形态判据会把 upload_image /
    // @ref 解析出的合法句柄一起拒掉（真机：上传刚拿到的 asset_id 被这条守卫判成
    // 画布节点 id，而文案又让你「先调 upload_image 取句柄」，成了死循环）。
    code: 'CS-USER-002',
    module: 'USER',
    severity: 'S2',
    // RQ-R8/E3：句柄误用模型按文案自愈（改 @ref / upload_image），用户无从下手
    // ⇒ agent-only（用户界面隐藏）。2026-11-14 会话挖掘实证该错误纯噪音。
    audience: ['agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '「{value}」是本项目画布上的节点 id，不是 Drama Backend 的参考句柄，不能直接当 filename 传。请改用 `@ref[{value}]`（Host 会自动换成 asset_id），或直接传 upload_image 返回的 asset_id。',
    devMessage: 'canvas node id passed as Drama filename: {value}',
    recoveryHint: '`@ref[<画布节点 id>]` 精确引用画布节点（Host 自动换成 asset_id）；upload_image 返回的 asset_id（UUID）本身可直接作 filename。',
  },

  // ── F 生成参数校验 + H3 预检 ──────────────────────────────────────────────
  {
    code: 'CS-H3IR-001',
    module: 'H3IR',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '{rich}',
    devMessage: 'H3 IR precheck rejected: {n} errors（细节见 userMessage，含规则标记与修正指引）',
    recoveryHint: '按预检报告修正 prompt 中的 @ref 引用与模式声明。',
  },

  // ── G 参考素材 ────────────────────────────────────────────────────────────
  {
    code: 'CS-REF-001',
    module: 'REF',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '参考图「{name}」编码后 {mb} MB，超过单张上限，请压缩后重试。',
    devMessage: 'fal 单张上限校验失败：{detail}',
    recoveryHint: '降低参考图分辨率 / 质量后再上传。',
  },

  // ── H 成片合成 ────────────────────────────────────────────────────────────
  {
    code: 'CS-COMP-001',
    module: 'COMP',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '请先选择至少一个分镜片段再合成。',
    recoveryHint: '在画布勾选要拼接的视频节点。',
  },
  {
    code: 'CS-COMP-002',
    module: 'COMP',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'node',
    userMessage: '片段「{clipId}」转码失败，本次合成跳过该片段。',
    devMessage: 'ffmpeg 转码非零退出：{detail}',
    recoveryHint: '检查该片段文件完整性 / 分辨率是否被识别。',
  },

  // ── REQ-034 · B3 代码驱动合成（RENDER，route B / CSR 工单桥）──────────────
  {
    // 客户端（Electron 渲染进程）渲染失败：client 侧 `renderMediaOnWeb` 抛错后经
    // `POST /canvas-studio/remotion/cancel?failed=1` 把原因回写宿主，宿主据此立即
    // 结束等待（而不是干等到 10min 超时）。文案由客户端上报的 reason 填充；P0-1：正文必须自带「工单：」诊断（拼法见 `render-job.ts#diagHint`）。
    code: 'CS-RENDER-002',
    module: 'RENDER',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '{message}',
    devMessage: 'client-side render failed: {detail}',
    recoveryHint: '先读消息末尾「工单：」那一行。写「从未取走 / 一帧都没渲染 / 失联 / 未自报就绪」= 执行器链路故障（不是画面问题）：不要改 manifest，直接重试；连续失败请把应用窗口切到该项目并保持前台（画布页在后台会被节流），仍不行就重启客户端。写「已渲染 N%」= 渲到一半中断，再按渲染器给出的报错原文处理素材 / 尺寸 / 时长。',
  },
  {
    // 宿主建单后无人结算：既可能是没人取单，也可能是取走后没回写。
    //
    // REQ-035 F-03（2026-10-24 事故）：旧文案写「请确认画布页面已打开且可见」——
    // 这句话既与 render_composition 的工具描述（"可以切走、最小化，都不影响"）互相
    // 矛盾，也被实测否证（四档窗口 hidden/visible/occluded 耗时差 3ms）。它把一次
    // **执行器链路**故障误导成了"用户没把窗口摆对"，实际排障白烧 3 小时。
    // 现在文案只陈述可判定的事实，并把诊断串（谁认领、有没有出首帧）带出来。
    code: 'CS-RENDER-TIMEOUT',
    module: 'RENDER',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '成片渲染超时（{seconds} 秒内未完成）：{diagnosis}',
    devMessage: 'runRenderJob timeout after {seconds}s: {diagnosis}',
    recoveryHint: '这不是画面复杂度问题。若诊断为「未认领 / 无进度」，属渲染执行器链路故障，请查看应用日志中的 render-job 记录后重试；若为「已在渲染」，再考虑缩短时长或降分辨率。',
  },

  {
    // RQ-R8/E3（2026-11-14 会话错误挖掘）：探针/批注配额是**预算提示**不是故障。
    // 旧实现复用通用 CS-USER-ERR，UI 画成红错 —— 真机一次会话最多冒 4 条吓人卡
    //（3 探针 + 1 批注），用户完全无从下手（额度是设计，不是坏了）。
    // uiKind:'config' ⇒ 三态错误卡按「配置提示」分级呈现，不再红灯。
    code: 'CS-RENDER-PROBE',
    module: 'RENDER',
    severity: 'S3',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    uiKind: 'config',
    userMessage: '{message}',
    devMessage: 'probe budget gate: {detail}',
    recoveryHint: '额度是设计不是故障：把剩余问题记成未决项随片交付，转 standard/high 定稿。',
  },

  {
    // CV-502 · F2：**agent 自愈类拒收**（预算预检 / 字段数超限 / 参考句柄误用 /
    // 参数顺序门）从通用 CS-USER-ERR 拆出来。旧口径把「模型改一下就能过」的错误
    // 归成 user 受众（recoverability guided ⇒ recoverableBy user），界面语义是
    // 「需要用户处理」，而真机会话里这几次实际都是 agent 自己修好的。
    // audience 无 user ⇒ 用户界面隐藏；画布占位由 F1 按 recoverableBy 撤掉。
    code: 'CS-AGENT-FIX',
    module: 'TOOL',
    severity: 'S3',
    audience: ['agent'],
    recoverability: 'guided',
    recoverableBy: 'ai',
    channel: 'conversation',
    userMessage: '{message}',
    devMessage: 'agent-fixable rejection: {detail}',
    recoveryHint: '按回执给出的修法（补字段 / 改句柄 / 删稿或提速）自行修正后重试；不要为此询问用户。',
  },

  {
    // RQ-R8/E3：参数笔误（不认识的参数名）模型改个名就自愈 —— agent-only
    //（路由规则：audience 无 user ⇒ 用户界面隐藏）；模型仍从 `Error: …` 拿到全部信息。
    // 旧通用 CS-USER-ERR 会画成用户红错（真机会话实证：write_note 不认识 text_note）。
    code: 'CS-TOOL-PARAMS',
    module: 'TOOL',
    severity: 'S3',
    audience: ['agent'],
    recoverability: 'auto',
    channel: 'conversation',
    userMessage: '{message}',
    devMessage: 'unknown tool params: {detail}',
    recoveryHint: '按参数表改正参数名重试即可。',
  },

  // ── L 故事板门禁（故事板强约束 L1，2026-10-25）────────────────────────────
  {
    // 病史：会话 #5（187.6 分钟 / 219 步 / `render_composition` **0 次**）里用户 @36 分钟
    // 当场质问「故事板完成了吗？就开始设计图片？」。旧判据分三份且互相放水 ——
    // `approval-gate` 的 `mode !== 'confirm' → 放行`（2026-12-22 已删）让旧 auto 模式全开、
    // `state` 判据不看 landed、`landStoryboard` 内部只管「能不能落」。收敛成一个闸 + 一个名单后，
    // 这里就是**唯一**会被 agent 看到的那句话，所以路线必须写全、且不许指向不存在的工具。
    code: 'CS-STORY-001',
    module: 'STORY',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '本项目还没有落地故事板，产线工具「{tool}」暂不可用。\n'
      + '为什么拦你：故事板（storyboard.json）是全片规划的唯一事实源，画布上的分镜卡由它铸出来。'
      + '跳过它直接出片，画布会与规划脱节，返工成本更高。\n'
      + '怎么继续（按推荐顺序）：\n'
      + '1) 写故事板：用 write_storyboard 补 §02 视觉规范 + §04 分镜（至少 1 个 scene、每 scene ≥1 个 shot）；'
      + '阻断项清零后，请用户在画布顶条「拍摄定稿」点「确认落地」（Host 不会自动落地）。\n'
      + '2) 老项目迁移：画布上已经有分镜卡的，用 adopt_canvas_as_storyboard 从现有画布反推故事板骨架，'
      + '补齐阻断项后再落地。',
    devMessage: 'storyboard gate: landed === null for project {projectId} (tool {tool})',
    recoveryHint: '先落地故事板，再调产线工具。没有「豁免 / 跳过」这条路（按拍板：不豁免存量）。',
  },

  // 2026-11-06 会话 18（真机 §13）：落地是单向终点，`assertNotLanded` 拦下此后一切版本写操作。
  // 旧实现复用通用 `CS-USER-ERR`（无 uiKind ⇒ 回落 retryable），前端渲染成「出错了，重试一次？」，
  // 而那张卡唯一出口就是「重试」——点了只刷列表，用户以为在重试落地。终态必须自带分级。
  {
    code: 'CS-STORY-002',
    module: 'STORY',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'fatal',
    channel: 'conversation',
    uiKind: 'terminal',
    userMessage: '本项目已落地（{version}），版本写操作已冻结。版本列表仍可只读回看。',
    devMessage: 'storyboard already landed: version={version}; version writes frozen (assertNotLanded)',
    recoveryHint: '**不要重试本调用** —— 落地是单向终点，重试必然同样失败。项目已进入产出阶段：'
      + '把当前进度直接告诉用户；版本列表可只读回看，要看某个版本就调只读接口。',
  },

  // ── I 波形（仅开发者示例：用户无需也不应看到 ffmpeg 内部缺失）──────────────
  {
    code: 'CS-FFMPEG-001',
    module: 'FFMPEG',
    severity: 'S1',
    // 仅开发者：ffmpeg 缺失是运维/打包问题，终端用户既看不懂也无法处理。
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '视频处理组件当前不可用，相关功能已暂停。',
    devMessage: 'resolveFfmpegPath 返回 null：{detail}',
    recoveryHint: '确认内置 ffmpeg 已随包分发；CI 出包需走 LGPL 构建（CV-201 阻断遗留）。',
  },
  {
    // 第 1 批 P0（2026-12-24）：ffmpeg 超时必须可读 —— 旧实现落 CS-UNC-000「操作未完成（内部错误）」，
    // 真机 subtitle_burn 8 次超时模型看不到原因、换参数反复试，白烧 16 分钟。
    // 超时通常是「重任务 × 高分辨率 × 长时长」（4K 整片重编码 221s 撞 120s 墙），
    // 用户/模型都需要知道：源分辨率、时长、上限、下一步（降分辨率/裁短/走一次烧录路径）。
    code: 'CS-FFMPEG-003',
    module: 'FFMPEG',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '视频处理超时（{seconds}s 内未完成，源 {width}×{height} / {duration}s）：已自动终止。可降低分辨率或裁短视频后重试。',
    devMessage: 'ffmpeg timeout after {seconds}s (source {width}x{height}, {duration}s): {detail}',
    recoveryHint: '不要换参数反复重试同一工具：先看源分辨率/时长；4K 整片烧字幕改用 web_render_timeline({ subtitles }) 一次烧，或降分辨率/裁短后再试一次；仍失败向用户说明卡点。',
  },

  // ── C 重试（节点）─────────────────────────────────────────────────────────
  {
    code: 'CS-NODE-001',
    module: 'NODE',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'node',
    userMessage: '该节点没有可重放的生成参数（仅 agent 生成的媒体节点支持重试）。',
    recoveryHint: '让 agent 重新生成该节点，而非使用右键「重试」。',
  },

  // ── J 效果测试 ────────────────────────────────────────────────────────────
  {
    code: 'CS-EFFECT-001',
    module: 'EFFECT',
    severity: 'S2',
    // AI 可重新绑定项目/重试，无需打扰用户。
    audience: ['agent'],
    recoverability: 'guided',
    channel: 'effectTest',
    userMessage: '效果测试所需的会话绑定项目超时，请重新发起测试。',
    devMessage: '会话绑定项目等待超时：{detail}',
    recoveryHint: '重新触发效果测试流程，确保会话已绑定当前项目。',
  },

  // ── K 登录态（P2 401 自愈链，2026-10-15）──────────────────────────────────
  {
    // 两个触发点共用一条链（generate.ts requireDramaAuth / dramaPost·upload 的
    // 401 拦截）：① 未登录就发起消耗型请求（鉴权闸 fail-fast，未发网络请求）；
    // ② 后端验签拒绝（HTTP 401）。客户端收到该码后**静默** refreshSession()
    // 并等 Host 缓存落地（合并并发刷新、吸收旧 token 迟到 401；占位节点移除、
    // 不标红），agent 按恢复提示原样重试；仅续期/推送失败或新 token 持续被拒
    // 才弹登录窗 —— 用户视角应是无感的（token 过期自愈）。
    code: 'CS-AUTH-001',
    module: 'AUTH',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '本次操作需要登录（未登录或登录态已失效）。',
    devMessage: 'drama auth required: {detail}',
    recoveryHint: '客户端已自动续期登录态并同步到宿主；请**原样重试**本工具调用。若登录窗口已弹出，请提示用户完成登录后再重试。',
  },

  // ── BILL 订阅与积分（方案 `订阅与积分接入方案-20261102.md` §7 G1 门禁）──
  //
  // 只用于「**确定**读到余额 ≤ 0」这一种情况。读不到（`balance === null`：未登录、
  // 管理面关掉、网络失败）一律 fail-open 放行 —— 门禁的目标是拦住「余额见底还在
  // 一直消耗」，不是把网络抖动变成「生成不了」。
  {
    code: 'CS-BILL-001',
    module: 'BILL',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    // 重试必然复发（余额不会自己变多），要用户去做「购买」这个配置类动作。
    uiKind: 'config',
    userMessage: '积分不足：当前可用 {balance} 积分，本次生成未发起。',
    devMessage: 'billing gate blocked: available={balance} frozen={frozen} currency={currency} source=account-state',
    recoveryHint: '提示用户打开「订阅与积分」页购买套餐或积分包；到账后请**原样重试**本工具调用。不要建议用户反复重试，余额不变则必然再次失败。',
  },

  // ── 阶段二迁移（generate.ts / host-tools / providers / compose / projects / client 等）──
  // 通用三码：覆盖大量「单句用户可懂校验」与「仅开发者可见」错误，避免无限膨胀。
  {
    code: 'CS-USER-ERR',
    module: 'USER',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '{message}',
    devMessage: '{detail}',
    recoveryHint: '按提示修正输入后重试。',
  },
  {
    // S2（2026-11-28 超级月亮会话）：用户打断被落进 CS-UNC-000「内部错误，请重试或联系开发」——
    // 既吓唬用户（自己按的停止被报成故障），又诱导模型重试一个刚被取消的操作。
    // 文案必须同时说服两边：用户知道是自己按的停；agent 知道**不要重试**。
    code: 'CS-USER-ABORT',
    module: 'USER',
    severity: 'S3',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    uiKind: 'terminal',
    userMessage: '已按用户打断取消本轮操作；这不是故障，不要重试，按当前状态继续或收尾。',
    devMessage: '工具执行被中止信号取消（exec.signal.aborted 或 AbortError）：{detail}',
    recoveryHint: '不要重试；按当前状态继续或收尾。若为误中断，重新发起该操作即可。',
  },
  {
    code: 'CS-DEV-ERR',
    module: 'DEV',
    severity: 'S1',
    // 仅开发者：内部/配置类错误，用户看不懂也无从下手，生产环境完全隐藏。
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '操作未完成（内部错误），请稍后重试或联系开发。',
    devMessage: '{detail}',
    recoveryHint: '查看 dev 详情定位根因。',
  },
  {
    code: 'CS-CLIENT-ERR',
    module: 'CLIENT',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '{message}',
    devMessage: '{detail}',
    recoveryHint: '按提示重试或刷新页面。',
  },
  {
    code: 'CS-PROJ-001',
    module: 'PROJ',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '项目不存在（{id}），请确认项目 id 或先创建项目。',
    devMessage: 'project not found: {id}',
    recoveryHint: '确认 projectId 正确；或用列表接口获取可用项目。',
  },
  {
    // AR-02 Step 2：画布文档损坏、**且留证失败**（迁不走）⇒ 拒绝写入。这是本仓唯一
    // 一条「读不懂 + 迁不走 + 若继续写就会覆盖唯一一份数据」的路径，必须让用户看见。
    code: 'CS-PROJ-002',
    module: 'PROJ',
    severity: 'S1',
    // 用户必须知道「画布存不进去了」——否则继续干活会白干；AI 也必须知道**直接重试无用**
    // （要先处理磁盘上那个文件），所以两边都要看到。
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    // 刻意**不声明 uiKind**（= 回落 `retryable`）：把那个文件移走之后**重试确实会成功**，
    // 所以「重试」正是正解；`config`（打开设置）与 `unreachable`（检查后端）都会指错方向。
    userMessage: '画布文件已损坏，而且没法为它留备份（{reason}），所以**本次改动没有保存**。'
      + '为防止覆盖掉唯一一份数据，后续保存也已停住。请先处理项目目录里的 canvas.json：'
      + '把它改名（例如 canvas.json.bak）或移到别处，然后重试即可继续。',
    devMessage: 'loadCanvas 判定画布损坏；quarantineFile 失败（{reason}）；项目 {projectId}；文件 {file}',
    recoveryHint: '把 <项目目录>/canvas.json 改名或移走后重试；原文件是唯一一份数据，建议留待排查。',
  },
  {
    code: 'CS-NODE-002',
    module: 'NODE',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'node',
    userMessage: '重试目标节点不存在（{id}），无法重试。',
    devMessage: 'retry target missing: {id}',
    recoveryHint: '确认节点 id；或让 agent 重新生成该节点。',
  },
  {
    code: 'CS-NODE-003',
    module: 'NODE',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'node',
    userMessage: '{tool} 只支持原地重试（缺少 retryOf）；首次生成请走对应的工具调用。',
    devMessage: 'in-place retry only: {tool}',
    recoveryHint: '传入 retryOf 指向已有节点以原地更新。',
  },
  {
    code: 'CS-PARAM-001',
    module: 'USER',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '「{tool}」缺少必需参数「{param}」，无法继续。',
    devMessage: 'missing param {param} for {tool}',
    recoveryHint: '补上该参数（如 filename / caption_prompt / videoUrl / image）后重试。',
  },
  {
    // CV-235：入参填了**占位值**（`placeholder2` / `占位` / `placeholder-will-retry`…）。
    // 与 CS-PARAM-001（缺参）是两件事：那条是「没给」，这条是「给了个假货」。
    // 为什么必须是独立码而不是复用 CS-NET-009（下载地址安全）：实测两者会撞在同一个
    // 入参上 —— 占位串一路走到 SSRF 校验才被拦，于是用户看到「地址不安全」，
    // 而真因是「模型压根没去取真实值」。拆开后各自文案才说得准。
    //
    // 受众含 user：这条错误的文案本身是可读且可行动的（「本次调用没执行，模型该先取
    // 真实值」），且工具失败结果无论如何都会写进会话转录 —— 与其让框架用原文回显，
    // 不如给一份说清「什么都没发生」的准确文案。
    code: 'CS-PARAM-002',
    module: 'USER',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '「{tool}」的 {param} 填的是占位值「{value}」—— 本次调用未执行（没建节点、没发起生成）。\n'
      + PLACEHOLDER_PARAM_RULE,
    devMessage: 'placeholder arg rejected: {detail}',
    recoveryHint: '先调用产出该素材的工具（或工具结果里给出的取法）拿到真实值，或改用 @ref[节点标题] 引用画布节点，然后重试。',
  },
  {
    // 2026-12-16 隆兴寺会话（session-077ac5a7）：框架 `defineTool` 的入参 schema 校验
    // 抛 `ToolArgsError`（"dataJson" must be an object），错误边界把它当裸异常收敛成
    // CS-UNC-000「内部错误，请重试」⇒ 模型看不见真实字段/期望类型，原地重试 9 次耗尽
    // S2 额度、零镜产出。必须归到独立码并把真实校验原文交给模型；agent-only（用户
    // 界面隐藏，占位红标由 recoverableBy=ai 撤掉），模型按字段类型改正即可。
    code: 'CS-PARAM-003',
    module: 'USER',
    severity: 'S2',
    audience: ['agent'],
    recoverability: 'guided',
    recoverableBy: 'ai',
    channel: 'conversation',
    userMessage: '工具入参未通过 schema 校验（本次调用未执行）：{detail}\n'
      + '请按报错指出的字段改正类型后重试：对象字段传 JSON 对象而非字符串，数字/布尔字段传对应类型；不确定的可选字段先省略。',
    devMessage: 'tool args schema violation: {detail}',
    recoveryHint: '按报错指出的字段改正类型后重试（对象字段传对象、数字字段传数字）；不要原样重试。',
  },
  {
    code: 'CS-H3IR-002',
    module: 'H3IR',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '参考{kind}不符合 H3 官方规格（未发起生成）：\n{detail}',
    devMessage: 'H3 {kind} reference invalid: {detail}',
    recoveryHint: '按预检报告修正 prompt 中的 @ref 引用与模式声明。',
  },
  {
    code: 'CS-H3IR-003',
    module: 'H3IR',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '参考素材总数超出 H3 官方上限（未发起生成）：\n{detail}',
    devMessage: 'H3 budget exceeded: {detail}',
    recoveryHint: '减少参考图/视频数量或换更小素材后重试。',
  },
  {
    code: 'CS-H3IR-004',
    module: 'H3IR',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '未知的 H3 IR 模式「{mode}」（应为 T2VA / I2VA / L2VA / FL2VA / Ref2VA）。',
    devMessage: 'unknown IR mode: {mode}',
    recoveryHint: '检查 prompt 中的 irMode 声明拼写。',
  },
  {
    code: 'CS-H3IR-005',
    module: 'H3IR',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '{rich}',
    devMessage: 'IR mode mismatch: declared {declared} actual {actual}（细节见 userMessage）',
    recoveryHint: '修正 prompt 中的 irMode 声明或 @ref 引用位次。',
  },
  {
    code: 'CS-GEN-208',
    module: 'GEN',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '未知的生成工具：{tool}。',
    devMessage: 'unknown generation tool: {tool}',
    recoveryHint: '确认 tool 名称（video_generate / video_composite / character_generate / image_fix / music_generation 等）。',
  },
  {
    code: 'CS-NET-011',
    module: 'NET',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '本地文件引用超出资产库范围，已拒绝。',
    devMessage: 'local file ref out of asset root: {path}',
    recoveryHint: '只允许引用本项目资产库内的文件。',
  },
  {
    code: 'CS-PROV-003',
    module: 'PROV',
    severity: 'S1',
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '视频供应商初始化失败（缺少必要注入），请联系开发。',
    devMessage: 'provider missing injection: {detail}',
    recoveryHint: '确认 generate.ts 已向供应商适配器注入所需上下文（readReferenceBytes / dramaPostWithFallback）。',
  },
  {
    code: 'CS-PROV-004',
    module: 'PROV',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '视频供应商请求失败（HTTP {status}）：{safe}',
    devMessage: '{label} -> HTTP {status} {detail}',
    recoveryHint: '非 4xx 类可重试；4xx 多为请求体问题。',
  },
  {
    code: 'CS-PROV-005',
    module: 'PROV',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '视频供应商返回了无法解析的响应，可稍后重试。',
    devMessage: '{label} 响应非合法 JSON（HTTP {status}）',
    recoveryHint: '检查供应商端点是否健康；可重试。',
  },
  {
    code: 'CS-PROV-006',
    module: 'PROV',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '视频供应商任务提交失败（缺少任务标识），可稍后重试。',
    devMessage: 'fal submit 响应缺少 request_id / response_url',
    recoveryHint: '重试；若持续，检查 fal 端点。',
  },
  {
    code: 'CS-PROV-007',
    module: 'PROV',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: 'fal 供应商暂不支持参考视频（本次收到 {n} 段）。请改用 drama 供应商（provider: "drama"）。',
    devMessage: 'fal received {n} reference videos; not supported',
    recoveryHint: '将 provider 改为 "drama"（Drama 后端已支持 video1–video3）。',
  },
  {
    code: 'CS-PROV-008',
    module: 'PROV',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '生成已完成但结果缺少视频地址，请重试或联系开发。',
    devMessage: 'fal 结果缺少 video.url',
    recoveryHint: '重试；若持续，检查 fal 出图结构。',
  },
  {
    code: 'CS-PROV-009',
    module: 'PROV',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '非法的视频供应商「{value}」（仅支持 drama / fal）。',
    devMessage: 'invalid video provider: {value}',
    recoveryHint: '将 provider 设为 "drama" 或 "fal"。',
  },
  {
    code: 'CS-PROV-010',
    module: 'PROV',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '「{tool}」不是视频生成工具，无法解析能力。',
    devMessage: 'not a video tool: {tool}',
    recoveryHint: '仅 video_generate / video_composite 走供应商能力解析。',
  },
  {
    code: 'CS-PROV-011',
    module: 'PROV',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    // 「没有供应商支持这个能力」= 配置问题（设置里没启用），不是偶发失败。
    uiKind: 'config',
    userMessage: '没有可用的视频供应商支持「{op}」，请检查供应商配置。',
    devMessage: 'no provider supports capability: {op}',
    recoveryHint: '在设置中启用支持该能力的供应商（drama / fal）。',
  },
  {
    code: 'CS-PROV-012',
    module: 'PROV',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    // 同上：一个都没注册 = 设置里没启用任何供应商。
    uiKind: 'config',
    userMessage: '当前没有任何已注册的视频供应商，请检查供应商装配（drama / fal）。',
    devMessage: 'provider registry empty: {detail}',
    recoveryHint: '确认插件装配时已 registerProvider(drama) / registerProvider(fal)。',
  },
  {
    code: 'CS-PROV-014',
    module: 'PROV',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '视频生成超时（{seconds} 秒），已尝试取消任务。请稍后重试或缩短时长。',
    devMessage: 'provider {label} timeout after {seconds}s',
    recoveryHint: '缩短生成时长 / 稍后重试；确认后端未被占用。',
  },
  {
    // Drama 异步任务（0.5.0）在 ComfyUI 侧执行失败（status=failed）。
    code: 'CS-PROV-015',
    module: 'PROV',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '视频生成任务在后台执行失败，请重试或调整提示词后重试。{detail}',
    devMessage: 'drama job {jobId} failed: {detail}',
    recoveryHint: '重试；若持续失败，检查提示词是否包含后端不支持的内容，或查看后端日志。',
  },
  {
    // Drama 异步任务消失（状态查询 404）：后端重启清队列 / 排队中任务被取消后消散。
    code: 'CS-PROV-016',
    module: 'PROV',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '视频生成任务已丢失（后端不存在该任务，可能因后端重启被清空），请重新生成。',
    devMessage: 'drama job {jobId} not found (HTTP 404)',
    recoveryHint: '重新发起生成；若频繁出现，确认后端服务是否在生成期间重启。',
  },
  {
    code: 'CS-REF-003',
    module: 'REF',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '参考图合计 {mb}MB，超过 fal 单次请求上限，请减少数量或改用更小的图。',
    devMessage: 'fal total reference over limit: {mb}MB ({detail})',
    recoveryHint: '降低参考图数量 / 分辨率后再上传。',
  },
  {
    code: 'CS-REF-004',
    module: 'REF',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '引用句柄包含 [ 或 ]，无法生成 @ref 引用标记，请先重命名该节点。',
    devMessage: 'reference handle contains bracket',
    recoveryHint: '重命名节点去掉 [ ] 后再引用。',
  },
  {
    code: 'CS-EFFECT-002',
    module: 'EFFECT',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'effectTest',
    userMessage: '效果测试指令发出后回合未启动，请重新发起测试。',
    devMessage: 'effect test round did not start',
    recoveryHint: '重新触发效果测试流程。',
  },
  {
    code: 'CS-EFFECT-003',
    module: 'EFFECT',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'effectTest',
    userMessage: '等待 agent 回合结束超时，请重新发起测试。',
    devMessage: 'wait agent turn timeout',
    recoveryHint: '重新触发效果测试流程。',
  },
  {
    code: 'CS-EFFECT-004',
    module: 'EFFECT',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'effectTest',
    userMessage: '会话服务未就绪，请稍后重试。',
    devMessage: 'conversation service not ready: {detail}',
    recoveryHint: '确认会话已绑定当前项目后重试。',
  },
  {
    code: 'CS-CLIENT-002',
    module: 'CLIENT',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '配置已被其它改动覆盖，请刷新后重试。',
    devMessage: 'settings-conflict',
    recoveryHint: '刷新页面重新加载配置后再保存。',
  },
  {
    // 布局服务越权：调用方让画布切到一个未注册的主面板。画布自持 root，只承载
    // 「对话」这一个面板；把面板 id 混进注册表之外的值属于接线错误，不是用户
    // 可恢复的状态 —— 统一收敛成结构化错误，禁止裸抛（error-system 守卫要求）。
    code: 'CS-LAYOUT-001',
    module: 'LAYOUT',
    severity: 'S2',
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '无法切换到该面板：面板未注册。',
    devMessage: 'layout.selectPanel: main panel "{panelId}" is not registered',
    recoveryHint: '检查主面板注册表与调用方的 id 是否一致。',
  },
  // ── REQ-001 全局资产库（LIB） ─────────────────────────────────────────────
  {
    // 句柄解析 / 详情 / 更新 / 删除的第一失败点：`lib:<id>` 的 id 在库里查不到
    // （条目被删、id 拼错、另一个实例删过）。不带路径与 id 原文（脱敏纪律）。
    code: 'CS-LIB-001',
    module: 'LIB',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '该资产不存在或已被删除。',
    devMessage: 'library asset not found: {id}',
    recoveryHint: '刷新资产库列表后重试；若来自对话引用，重新用 @ 选一次该资产。',
  },
  {
    // 全局唯一名称是自然语言引用的主键（「用女主出一版」不能有第二个女主），
    // 大小写不敏感查重在 create/update 收口。
    code: 'CS-LIB-002',
    module: 'LIB',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '已有同名资产「{name}」，请换一个名称。',
    devMessage: 'duplicate library asset name: {name}',
    recoveryHint: '换一个名称，或编辑已有资产。',
  },
  {
    // F1 从画布入库的源侧失败：节点不存在 / 媒体文件已被 trash、GC 或手删。
    // 宁可拒绝入库，也不产出媒体悬空的库条目。
    code: 'CS-LIB-003',
    module: 'LIB',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '加入资产库失败：源画布节点不存在或素材文件缺失。',
    devMessage: 'library import source failed: {detail}',
    recoveryHint: '确认该节点仍在画布上且素材未被清理，再重试；或新建纯文本资产。',
  },

  // ── CV-331/333 用户上传 skill（SKILL）─────────────────────────────────────
  // 十条码覆盖「导入向导」的全部拒绝与失败面。共同点：**每条都要说清怎么改**
  // ——用户看不到本仓文档，提示必须自足（这是 `validateImport` 逐条写长 reason
  // 的原因，本表只做登记与受众声明）。
  {
    // 目录里没有 SKILL.md（或根级有多个 .md 无法确定入口）。
    code: 'CS-SKILL-001',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '{message}',
    devMessage: 'user skill import: entry file missing or ambiguous',
    recoveryHint: '把正文放进大写的 `SKILL.md`；其余 .md 放 `references/` 子目录。',
  },
  {
    // frontmatter 缺 name / description（上游缺任一即整条忽略）。
    code: 'CS-SKILL-002',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '{message}',
    devMessage: 'user skill frontmatter missing name/description',
    recoveryHint: '在 `---` 围栏内补 `name:`（小写 kebab-case）与 `description:`（模型选中它的唯一依据，≤500 字符）。',
  },
  {
    // role 缺失或非 knowledge：第一阶段只开放知识型（D1 拍板）。
    code: 'CS-SKILL-003',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '{message}',
    devMessage: 'user skill role rejected (knowledge only)',
    recoveryHint: '写 `role: knowledge`。决策型（编排 / 导演型）skill 由平台掌控，不开放上传。',
  },
  {
    // slug 非法 / 保留名 / 大小写重名 —— 也覆盖 `name` 不合法的情形。
    code: 'CS-SKILL-004',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '{message}',
    devMessage: 'user skill slug invalid',
    recoveryHint: '改成 2~64 字符的小写 kebab-case（如 `night-noir-lighting`）；避开 `.system` / `.trash`。',
  },
  {
    // 驼峰遗留键：上游 `rejectLegacyInvocationKey` 直接 throw ⇒ 整条丢弃，
    // 且不报错也不提示（用户只会看到「导入成功但广场没东西」）。必须提前拦。
    code: 'CS-SKILL-005',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '{message}',
    devMessage: 'legacy camelCase invocation key in frontmatter',
    recoveryHint: '改用中划线写法：`disable-model-invocation` / `user-invocable`。',
  },
  {
    // 规模上限（D5）：单文件 / 总量 / 文件数 / 目录深度。
    code: 'CS-SKILL-006',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '{message}',
    devMessage: 'user skill import over limits',
    recoveryHint: '精简文件（用户 skill 通常只有 SKILL.md 加几个 references/），或拆分多次导入。',
  },
  {
    // 落点已存在且未授权覆盖（D4：覆盖是允许的，但要用户显式确认）。
    code: 'CS-SKILL-007',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '{message}',
    devMessage: 'user skill target exists without overwrite',
    recoveryHint: '勾选「覆盖同名技能」后重试（旧版本先移入回收站，可恢复）。',
  },
  {
    // 落盘 IO 失败（磁盘满 / 权限）。
    code: 'CS-SKILL-008',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '技能写入失败，本次导入未生效（已回滚临时文件）。',
    devMessage: 'writeUserSkill failed: {detail}',
    recoveryHint: '确认磁盘空间与 `<DSH_HOME>/skills` 的写入权限后重试。',
  },
  {
    // 回收站操作失败（删除 / 清空）。
    code: 'CS-SKILL-009',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '回收站操作失败，技能未被删除。',
    devMessage: 'skill trash operation failed: {detail}',
    recoveryHint: '确认 `<DSH_HOME>/skills/.trash` 未被占用后重试。',
  },
  {
    // 路径逃逸（U-11 的**真拒绝点**）：`normalizeRelativePath` 只**折叠** `..` 与
    // 绝对路径，落到磁盘前的最后一道是 `user-skills.ts` 的 `assertInside`。
    // 正常路径不可能触发它 —— 触发即说明有调用方绕过了归一化。所以受众带上 agent：
    // 这类问题不能只让用户看到一句「导入失败」而无人知晓。
    code: 'CS-SKILL-010',
    module: 'SKILL',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'toast',
    userMessage: '导入被安全校验拦下：检测到越出技能目录的路径，未写入任何文件。',
    devMessage: 'skill path escaped the skills root: {detail}',
    recoveryHint: '请重新选择原始文件夹后再导入，不要手工改写包内层级。',
  },

  // ── REQ-038 · R11 分镜渲染（SHOT，段缓存 / 拼接，2026-11-15）────────────────
  {
    // 段拼接器的调用契约：C5 只在段数 ≥2 时才进拼接分支。空清单触发即接线 bug——
    // 受众不带 user（用户无从处置），也不能 auto（生产静默重试只会掩盖接线问题）。
    code: 'CS-SHOT-001',
    module: 'SHOT',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: 'shot-concat: segmentFiles 为空——没有可拼接的段',
    devMessage: 'concatShots called with empty segment list',
    recoveryHint: '触发即 host-tools 分镜装配接线 bug：确认 planShotRender 已保证 mode=shots 时段数 ≥2。',
  },
  {
    code: 'CS-SHOT-002',
    module: 'SHOT',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: 'shot-concat: 单段不需要拼接（调用方应直接使用该段产物）',
    devMessage: 'concatShots called with a single segment',
    recoveryHint: '触发即 host-tools 分镜装配接线 bug：单段应直接落正式资产，不进 concatShots。',
  },
  {
    // 拼接是交付路径的必要环节，失败不能静默降级（与缓存/锚点的「辅助设施」不同）。
    // stderr 尾部可能含绝对路径 → 诊断正文由抛出点组装进 {message}（CS-RENDER-002
    // 同款拼法），catalog 字面量保持无路径（脱敏闸只查模板本身）。
    code: 'CS-SHOT-003',
    module: 'SHOT',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '{message}',
    devMessage: 'shot-concat: ffmpeg concat failed: {detail}',
    recoveryHint: '拼接是机械步骤（concat demuxer + -c copy），直接重试通常可过；连续失败先查磁盘空间与分段产物完整性。',
  },
  {
    // 产物下载不完整（迁移 B3-3 真机实锤）：后台 content 端点对较大产物随机截断
    // （同 id 每次下载字节数不同、PNG 缺 IEND，探测见 cv-details CV-468）。重试后
    // 仍不完整才抛——真机观察后台大概率需要修 serving 层。
    // 注：CS-NET-011 已被 CR-011（本地文件引用越界）占用，本条顺延为 CS-NET-012。
    code: 'CS-NET-012',
    module: 'NET',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '生成产物下载不完整或校验失败（多次尝试仍失败），本次结果已丢弃。请稍后重试；若反复出现请反馈 DramaServer——不要重复生成，以免二次扣费。',
    devMessage: '产物下载 {attempts} 次均不完整：{label}（末次 {bytes} 字节，结构/票据校验失败）',
    recoveryHint: '下载链路故障（旧 content 端点 2026-11-23 实测 ~55KB/s + 31s 硬断流；新签名地址则比对 size_bytes/checksum）——同一 generation 重试通常无效；反馈 DramaServer，勿整单重生成（二次扣费且新产物更易截断）。',
  },
  {
    // W5（2026-12-26）：外链下载超时（downloadExternalBytes 的 AbortSignal.timeout）。
    // 旧实现把 4 分钟超时包成 CS-UNC-000「操作未完成（内部错误）」，不在 F4 retryTools，
    // 真机会话同 URL 重试 3 次烧掉 32 分钟；现在映射成可读码 + 重试/换链接指导，并进 F4。
    code: 'CS-NET-013',
    module: 'NET',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '下载「{label}」超时（{seconds} 秒内未完成），已中止。请稍后重试、换一个更小的文件，或改用其他来源。',
    devMessage: '下载超时：{label} 超过 {seconds}s 未完成，已中止（{detail}）',
    recoveryHint: '超时多为站点慢或文件过大：① 先重试一次；② 仍超时换更小的直链 / 截短片段；③ 反复超时不要同 URL 硬重试（同工具连续 3 次失败会被熔断），改让用户上传本地文件或换素材来源。',
  },
  {
    // 业务 API 异步任务超时（迁移 B3-3）：预算内后台未到终态，已自动 cancel。
    // 与 CS-PROV-014（视频供应商文案）分离——图像/理解/音乐等 operation 复用会张冠李戴。
    code: 'CS-GEN-209',
    module: 'GEN',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '{tool} 超时（{seconds} 秒未完成），已自动取消后台任务。可稍后重试。',
    devMessage: 'generation {label} 超时：{seconds}s 未到终态，已 cancel',
    recoveryHint: '后台排队或执行慢——稍后重试；反复出现按 operation 反馈 DramaServer。',
  },
  {
    // 2026-11-23 换代：succeeded 只代表生成+结算完成；result_status=failed 是
    // 「媒体归档失败」，与生成失败（CS-GEN-206）是两件事，且**不自动重生成**。
    code: 'CS-GEN-210',
    module: 'GEN',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    uiKind: 'terminal',
    userMessage: '{label}已生成成功，但结果文件准备失败，本次产物不可用。请勿重复生成以免二次扣费；稍后反馈 DramaServer 处理。',
    devMessage: 'generation result_status=failed: {label}',
    recoveryHint: 'result_status=failed 是服务端归档失败；重新生成会再扣一次积分，先反馈后端。',
  },
  {
    // 同上：结果文件已过保留期。稳定文案，不自动重生成（用户再请求才算新任务）。
    code: 'CS-GEN-211',
    module: 'GEN',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    uiKind: 'terminal',
    userMessage: '{label}的结果文件已过期，无法下载。不会自动重新生成；如需产物请重新发起生成。',
    devMessage: 'generation result_status=expired: {label}',
    recoveryHint: '签名票据/结果保留期由 DramaServer 决定；不自动重生成以免意外扣费。',
  },
  {
    // 2026-11-23 真机（会话「小道士夜捉红发女鬼」17:08 / 17:28）：DramaServer 对
    // image2videoref2va 跑到 ~15.5 分钟就以 status=timeout + error.deadline_exceeded
    // 收尾。视频链路当时缺「终态必须是 succeeded」的判定，快照落到下载段后被
    // 「无 download_url」判成 CS-NET-010「响应结构异常」⇒ agent 当成瞬时故障原样
    // 重试，连烧两条 15 分钟任务。
    // 与 CS-GEN-209（客户端预算用完、已 cancel）区分：**后端自己判死**的任务原样
    // 重试几乎必然复发，指引必须是减负换参数，不是「稍后重试」。
    code: 'CS-GEN-212',
    module: 'GEN',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    uiKind: 'terminal',
    userMessage: '{label}被后端判定超时（{detail}），本次没有产出任何产物。原样重试大概率同样超时：请减少参考图数量或缩短时长后再试。',
    devMessage: 'generation terminal=timeout（后端 deadline_exceeded）：{label} {detail}',
    recoveryHint: '后端自己放弃的任务不要原地重试：先减负（参考图 4→2、duration 降到 5s、必要时换 video_generate 单首帧通道）；反复出现按 generation id 反馈 DramaServer。',
  },
  {
    // PR0 本地 TTS 兜底（audio-first 2026-12-17）：单个本地引擎（edge 本地服务 / macOS say）
    // 失败原因。逐引擎记录后由 synthesizeLocalSpeech 汇总，不直接面用户；兜底全部失败时
    // generateSpeech 仍抛原始远端错误（并附本地失败原因）。
    code: 'CS-GEN-213',
    module: 'GEN',
    severity: 'S3',
    audience: ['agent', 'developer'],
    recoverability: 'auto',
    channel: 'log',
    userMessage: '本地 TTS 兜底引擎失败：{reason}',
    devMessage: 'local TTS fallback engine failed: {reason}',
  },
  {
    // quote 硬闸（迁移 B4，拍板 ⑤）：预估积分 > 可用余额 → 提交前拦截。
    code: 'CS-BILL-002',
    module: 'BILL',
    severity: 'S2',
    audience: ['user', 'agent'],
    recoverability: 'guided',
    channel: 'conversation',
    // CV-505 P0-0：与 CS-BILL-001 同口径 —— 预估超余额不是「再试一次」能解决的，
    // 主行动是去订阅/积分页或降规格。此前省略 uiKind ⇒ 默认 retryable，三态卡与
    // 画布红卡都会给一个必然复发的「重试」。
    uiKind: 'config',
    userMessage: '本次生成预计消耗 {estimated} 积分，但可用余额只有 {available}。请先充值或降低规格（时长 / 分辨率）后再试。',
    devMessage: 'quote 预检拦截：estimated_credits={estimated} > available_balance={available}',
    recoveryHint: '预估来自 POST /v1/generations/quote（不建任务不冻结）；充值后重试，或调小 duration / megapixels / 档位。',
  },
  {
    // 分镜装配的不变量：plan.segments 的每一段必须「缓存命中 / 新渲产物」二者有其一。
    // 触发即 C5 增量装配接线 bug（脏段渲染成功却没进 renderedByIndex，或复用清单错位）。
    code: 'CS-SHOT-004',
    module: 'SHOT',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '分镜渲染装配不完整：有分段既未命中缓存也没有新渲染产物',
    devMessage: 'shot-render: segment {index} has neither cache hit nor fresh render output',
    recoveryHint: '触发即增量装配接线 bug：检查 getDirtySegments 的 dirty/reused 是否与 plan.segments 序对齐。',
  },

  // ── ASSET 素材三段式上传（迁移方案 B2，2026-11-22；api(12).md §6.6）────────
  {
    // presign 失败：业务 API 不可达 / 401 / 限流。agent 可感知可重试。
    code: 'CS-ASSET-001',
    module: 'ASSET',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '素材上传预处理失败（HTTP {status}），请稍后重试或重新登录。',
    devMessage: 'presign 失败：{detail}',
    recoveryHint: '401 → 走登录自愈链后重试；429 → 遵守 Retry-After；503 → 有界退避；连续失败检查 businessApiBase 配置。',
  },
  {
    // PUT 直传失败：对象存储不可达 / 签名过期 / 网络抖动。重传一次即自愈。
    code: 'CS-ASSET-002',
    module: 'ASSET',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '素材直传失败（HTTP {status}），请重试。',
    devMessage: 'PUT upload_url 失败：{detail}',
    recoveryHint: '网络抖动直接重试；403/Expired 重新走 presign（预签名不幂等，会拿到新 asset）。',
  },
  {
    // complete 未返回 ready：响应形状坏 / 服务端校验流程异常 → 开发者问题。
    code: 'CS-ASSET-003',
    module: 'ASSET',
    severity: 'S1',
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '素材校验未完成，上传通道异常，请联系开发。',
    devMessage: 'complete 响应非 ready/形状坏：{detail}',
    recoveryHint: '检查 /v1/assets/complete 响应契约（api(12).md §6.6.3：status 必须 ready）。',
  },
  {
    // 409 conflict（checksum 不一致 / 素材状态冲突）：确定性坏消息，重传换新 asset。
    code: 'CS-ASSET-004',
    module: 'ASSET',
    severity: 'S2',
    audience: ['agent'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '素材校验冲突（{detail}），请重新上传。',
    devMessage: 'complete 返回 409 conflict：{detail}',
    recoveryHint: 'checksum 冲突 = 传的字节与 complete 声明不一致；重新走完整三段式（新 asset）。',
  },
  {
    // upload_url 不受信任（非 https/回环、带 userinfo）：安全护栏，永不放行。
    code: 'CS-ASSET-005',
    module: 'ASSET',
    severity: 'S1',
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '素材上传地址未通过安全校验，已中止上传。',
    devMessage: 'upload_url 未通过安全校验：{detail}',
    recoveryHint: 'presign 返回的 upload_url 必须 https 或回环 http 且无 userinfo（api(12).md §6.6.1）；触发即上游契约异常。',
  },

  // ── L web-native 渲染路线（CV-500，第四条 executor）─────────────────────────
  // 这一组全是**内部契约违反 / 工具入参非法**：用户无法处理，Agent 能自己改，
  // 所以 audience 以 developer/agent 为主、channel 走 log。文案刻意保留「哪一步错了」
  // 的原文（帧尺寸 / 帧号 / 缺哪个 token），因为排查时唯一有用的就是那个具体值。
  {
    code: 'CS-WEB-001',
    module: 'WEB',
    severity: 'S2',
    audience: ['developer', 'agent'],
    recoverability: 'auto',
    channel: 'log',
    userMessage: '帧尺寸不符：期望 {expected} 字节（{width}×{height}×4），实际 {actual}。错尺寸会让整片错位，不许猜。',
    devMessage: 'encode.pushFrame 收到 {actual}B；画幅 {width}×{height} 应为 {expected}B',
    recoveryHint: '对照 capturePage().getSize() 与当前 plan 的 expectedWidth/Height；1x 降级后期望值会变，喂帧必须按降级后的尺寸。',
  },
  {
    code: 'CS-WEB-002',
    module: 'WEB',
    severity: 'S2',
    audience: ['developer', 'agent'],
    recoverability: 'auto',
    channel: 'log',
    userMessage: '输出尺寸必须是偶数：{width}×{height}（H.264 的 2×2 宏块要求）。',
    devMessage: '编码参数收到奇数边长 {width}×{height}',
    recoveryHint: '分镜画幅改成双偶数；Windows 125%/150% 缩放会产出 2400×1350 这类非 2 倍尺寸，先归一到偶数再编码。',
  },
  {
    code: 'CS-WEB-003',
    module: 'WEB',
    severity: 'S2',
    audience: ['agent', 'developer'],
    recoverability: 'guided',
    channel: 'conversation',
    userMessage: '数据绑定失败：{detail}',
    devMessage: '{detail}',
    recoveryHint: '补齐 data.json 里缺的 token，或把 HTML 里多余的 data-bind 去掉；`___` 表示待注入，真实文案表示已写死。',
  },
  {
    code: 'CS-WEB-004',
    module: 'WEB',
    severity: 'S2',
    audience: ['developer', 'agent'],
    recoverability: 'auto',
    channel: 'log',
    userMessage: '时间轴入参非法：{detail}',
    devMessage: '{detail}',
    recoveryHint: '帧号（从 0 起）、帧率、镜时长、总帧数都必须是正有限数；帧率缺省 30，镜时长来自分镜。',
  },
  {
    code: 'CS-WEB-005',
    module: 'WEB',
    severity: 'S1',
    audience: ['developer'],
    recoverability: 'fatal',
    channel: 'log',
    userMessage: '渲染脚手架缺少随包资产，该镜无法开渲。',
    devMessage: 'tokens.css 脚手架取不到随包字体：{detail}',
    recoveryHint: '先跑 scripts/build-font-subset.mjs 生成 Noto Sans SC 子集，再重试；打包后核对 assets/fonts 是否进包。',
  },
  {
    code: 'CS-WEB-006',
    module: 'WEB',
    severity: 'S2',
    audience: ['developer', 'agent'],
    recoverability: 'guided',
    channel: 'log',
    userMessage: '视频编码失败：{detail}',
    devMessage: 'ffmpeg 编码进程退出码非 0：{detail}',
    recoveryHint: '看 stderr 尾部：常见是磁盘满、喂帧尺寸与 -s 不符、编码器在随包 ffmpeg 里不存在。',
  },
  {
    code: 'CS-FFMPEG-002',
    module: 'FFMPEG',
    severity: 'S2',
    audience: ['developer', 'agent'],
    recoverability: 'guided',
    channel: 'log',
    userMessage: '视频编码管道已中断，本帧未写入。',
    devMessage: 'ffmpeg 管道不可写（已中断或 stdin 已关闭）：{detail}',
    recoveryHint: '取消/超时导致的属预期；否则检查上游是否提前 end()/kill()，或子进程是否已退出。',
  },
]

for (const spec of SPECS) {
  registerError(spec)
}
