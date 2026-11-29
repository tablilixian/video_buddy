/**
 * CV-494 批 3a · 卡参数文档表（L4 参数层的文档面）。
 *
 * ## 单一事实源（设计文档 §3.4「一次写入，三处消费，永不漂移」）
 *
 * 数值默认值**只活在各卡文件的 `*_DEFAULTS` 常量**里（generator 的
 * `readDataNum` fallback 与本表引同一常量）；本表补的是文档面（中文名 / 范围 /
 * 调节手感）。`card-usage.generated.md` 的参数表直接由本表渲染 ——
 * 改常量或改本表而不重跑生成器 ⇒ `tests/card-usage-drift.test.mjs` 红。
 * 「默认值 === generator 真实 fallback」由同源测试钉死
 * （`tests/card-param-gate.test.mjs`：data 缺省产物 === data 全 default 产物）。
 *
 * 范围值与 generator 里 `readDataNum(data, key, …, min, max)` 的 clamp 一致 ——
 * 两处都要同步改，改漏由同源测试的边界用例红。
 */
import { CAM1_DEFAULTS } from './recipe-cards-camera.js'
import { FX2_DEFAULTS, FX6_DEFAULTS } from './recipe-cards-effects.js'
import { ORB1_DEFAULTS } from './recipe-cards-orbit.js'
import { P5_DEFAULTS } from './recipe-cards.js'
import { DAT7_DEFAULTS } from './recipe-cards-data.js'

/** 一张可调参数的文档行（key ⊆ 该卡 dataKeys —— 注册期已保证）。 */
export interface CardParamDoc {
  /** `data` 键（与卡 `dataKeys` 同名）。 */
  readonly key: string
  /** 中文参数名（参数表首列）。 */
  readonly label: string
  /** 默认值（引 `*_DEFAULTS` 常量，不抄字面量）。 */
  readonly default: number | string
  /** clamp 下界（generator readDataNum 同值）。 */
  readonly min: number
  /** clamp 上界。 */
  readonly max: number
  /** 调节手感：调大/调小会发生什么、越过哪个界会坏（人写，评审把关）。 */
  readonly feel: string
}

export const CARD_PARAM_DOCS: Readonly<Record<string, readonly CardParamDoc[]>> = {
  CAM1: [
    { key: 'zoomTarget', label: '特写倍率', default: CAM1_DEFAULTS.zoomTarget, min: 1.2, max: 4, feel: '撞停后的特写倍率；<1.5 推近感弱读成平移，>3 截图低清区进画（终点必须高清，上游坑 Q2）。急推段长写死 6 帧 —— 超过 10 帧读成普通推近' },
    { key: 'shakePower', label: '震屏倍率', default: CAM1_DEFAULTS.shakePower, min: 0, max: 3, feel: '撞停震屏的幅度倍率；0 = 关震屏（安静强调），>2 首帧位移出画、读成故障特效' },
  ],
  FX2: [
    { key: 'zoomTarget', label: '急推倍率', default: FX2_DEFAULTS.zoomTarget, min: 1.2, max: 3.5, feel: '撞停瞬间倍率；keys 里回落 0.1/0.06 的「轻回弹」随它等比。越小冲击越弱，越大越像故障转场' },
    { key: 'flashFrames', label: '白闪时长', default: FX2_DEFAULTS.flashFrames, min: 1, max: 8, feel: '撞停白闪帧数；1–2 硬切感，>8 读成切白屏而非冲击' },
  ],
  ORB1: [
    { key: 'radiusX', label: '轨道半长轴', default: ORB1_DEFAULTS.radiusX, min: 2, max: 48, feel: '轨道横向半径（画布 %）；>40 绕行体贴近画缘出画，<8 轨道读成自转' },
    { key: 'eccentricity', label: '离心率', default: ORB1_DEFAULTS.eccentricity, min: 0, max: 0.999, feel: '0 = 正圆（走 orbit 一行轨）；>0.7 折线采样点变密、体积涨；radiusY 未给时由它派生' },
    { key: 'periodSec', label: '周期（秒）', default: ORB1_DEFAULTS.periodSec, min: 1, max: 60, feel: '一圈秒数；段长 < 周期只走部分弧（诚实展示，不硬绕整圈）；<2s 读成抖动' },
    { key: 'startAngle', label: '起始角', default: ORB1_DEFAULTS.startAngle, min: -720, max: 720, feel: '绕行体初始方位（度，0 = 画布右）；多体时按 360/bodies 均分' },
    { key: 'bodies', label: '绕行体数', default: ORB1_DEFAULTS.bodies, min: 1, max: 4, feel: '1–4 个绕行体；每多一个多 1 条轨（渲染成本线性）；>2 时错峰感主要来自起始角均分' },
    { key: 'scaleNearFar', label: '近远脉动', default: ORB1_DEFAULTS.scaleNearFar, min: 1, max: 3, feel: '近点/远点的尺寸比；1 = 关脉动；>2 近点过大抢中心体' },
    { key: 'tiltX', label: '轨道面倾角', default: ORB1_DEFAULTS.tiltX, min: -30, max: 30, feel: '整面 rotateX（度）；±30 之外 3D 校验层拒收；0 = 正视' },
  ],
  P5: [
    { key: 'fontPx', label: '代码字号', default: P5_DEFAULTS.fontPx, min: 12, max: 32, feel: '代码字号（px，1080 基准）；>26 长代码一屏装不下裁尾（滚动会补），<14 投屏可读性差' },
    { key: 'scrollSpeed', label: '滚动速度', default: P5_DEFAULTS.scrollSpeed, min: 0, max: 3, feel: '代码纵向滚动速度（屏高/秒）；0 = 不滚（≤8 行短代码用），>2 读不清在滚什么' },
  ],
  FX6: [
    { key: 'cols', label: '阵列列数', default: FX6_DEFAULTS.cols, min: 4, max: 40, feel: '<8 列距离分档太粗，波读作三四圈同心环在跳；列数上限另受渲染成本闸（点数 ≤960）' },
    { key: 'rows', label: '阵列行数', default: FX6_DEFAULTS.rows, min: 3, max: 24, feel: '17×9=153 是上游原版规模；改密先看点数上限与渲染成本（见已知坑）' },
    { key: 'waveSpeed', label: '波速系数', default: FX6_DEFAULTS.waveSpeed, min: 0.1, max: 1.5, feel: '波速倒数：调大波走得慢、拖尾长；>0.5 最外圈要等全片过半才亮' },
    { key: 'travel', label: '单点行程', default: FX6_DEFAULTS.travel, min: 0.03, max: 0.6, feel: '波前厚度：<0.1 锐利如扫描线，>0.3 全场几乎同时亮，扩散感消失' },
    { key: 'overshoot', label: '过冲幅度', default: FX6_DEFAULTS.overshoot, min: 0, max: 0.8, feel: '「弹一下」的量（峰值 ≈1+overshoot）；去掉正弦项退化成平淡 0→1；>0.8 点会互相咬边' },
    { key: 'secondWaveStart', label: '第二道波起点', default: FX6_DEFAULTS.secondWaveStart, min: 0.2, max: 2, feel: '两波之间的呼吸；提前到 0.5 以下与第一道波尾巴叠成一团乱闪；>1 = 关掉第二道波（single-wave 变体的关断哨兵）' },
    { key: 'hotThreshold', label: '高亮阈值', default: FX6_DEFAULTS.hotThreshold, min: 0.05, max: 2, feel: '越低发光段越长；这是硬切不是渐变，贴近 0 有可见开关跳变；>1 = 永不亮色（关辉光面）' },
  ],
  DAT7: [
    { key: 'periodA', label: 'A 带周期', default: DAT7_DEFAULTS.periodA, min: 0.2, max: 10, feel: 'A 常速带的节拍周期（秒）；两周期越接近重合越稀疏（lcm 变大）' },
    { key: 'periodB', label: 'B 带周期', default: DAT7_DEFAULTS.periodB, min: 0.2, max: 10, feel: 'B 错拍带的节拍周期；与 periodA 相等 = 恒重合（演示无意义），别这么设' },
    { key: 'alignAt', label: '重合读出数', default: DAT7_DEFAULTS.alignAt, min: 0, max: 12, feel: '标出前 n 个重合点；0 = 只演不打读；段长内重合点不足时有多少读多少（诚实展示）' },
  ],
}

/** 有参数文档的卡 id（确定性顺序）。 */
export function paramDocCardIds(): string[] {
  return Object.keys(CARD_PARAM_DOCS).sort()
}
