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
import { ANA1_DEFAULTS } from './recipe-cards-analogy.js'
import { CAM1_DEFAULTS } from './recipe-cards-camera.js'
import { DEM1_DEFAULTS, DEM2_DEFAULTS, DEM3_DEFAULTS } from './recipe-cards-demo.js'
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
  DEM1: [
    { key: 'span', label: '往复行程（面板宽比例）', default: DEM1_DEFAULTS.span, min: 0.02, max: 0.6, feel: '主体从起点走多远（占面板宽的比例）；>0.45 贴到面板边缘出画，<0.08 只抖不动（读成设备抖动而非位移）' },
    { key: 'periodSec', label: '循环周期（秒）', default: DEM1_DEFAULTS.periodSec, min: 0.5, max: 12, feel: '一个来回的秒数；<1s 读成抖动/故障，>8s 观众以为卡住了（段长不足一个周期时只见单程）' },
    { key: 'radius', label: '环行半径（画布 %）', default: DEM1_DEFAULTS.radius, min: 2, max: 40, feel: '仅 path=orbit 生效：横向半径；>30 贴画缘，被 ANA1 面板复用时还会按面板宽缩一次' },
    { key: 'radiusY', label: '环行竖向半径（画布 %）', default: DEM1_DEFAULTS.radiusY, min: 1, max: 40, feel: '仅 path=orbit：16:9 下取 radius×0.56 接近正圆；与 radius 相等会得到横向椭圆' },
    { key: 'bodies', label: '运动主体数', default: DEM1_DEFAULTS.bodies, min: 1, max: 3, feel: '1–3 个主体均分起始角；>3 会聚成一团（上限 3 是渲染成本与可读性的折中）' },
    { key: 'arrowLen', label: '受力箭头长度（画布 %）', default: DEM1_DEFAULTS.arrowLen, min: 0, max: 20, feel: '仅 path=line：箭头越长读成越费力；0 = 不出箭头；超过主体到面板边距会压到面板外' },
    { key: 'count', label: '粒子数', default: DEM1_DEFAULTS.count, min: 0, max: 300, feel: '环境粒子（地面附近）；<2 视为不画；>240 单帧成本明显上升（300 是硬闸）' },
    { key: 'dotPx', label: '粒子粒径（px）', default: DEM1_DEFAULTS.dotPx, min: 2, max: 16, feel: '粒径大读成石子、小读成沙；>12 会互相咬边' },
    { key: 'flow', label: '箭头流动速度', default: DEM1_DEFAULTS.flow, min: -4, max: 4, feel: '虚线偏移速度（px/帧），负号反向；0 = 不动（虚线仍在），>2 读成电流而非受力' },
  ],
  DEM2: [
    { key: 'amp', label: '振幅（面板高比例）', default: DEM2_DEFAULTS.amp, min: 0.02, max: 0.32, feel: '波峰高度；>0.26 峰顶会撞标题带，<0.04 读成直线噪点' },
    { key: 'waves', label: '波数（全宽周期数）', default: DEM2_DEFAULTS.waves, min: 1, max: 8, feel: '一个屏宽里有几个完整波；>6 采样点不够（波峰标记也会挤）；波峰标记数 = 本值' },
    { key: 'periodSec', label: '波峰脉冲周期（秒）', default: DEM2_DEFAULTS.periodSec, min: 0.6, max: 8, feel: '波峰标记的呼吸周期；<1s 读成闪烁，>5s 像静止' },
    { key: 'points', label: '采样点数', default: DEM2_DEFAULTS.points, min: 8, max: 64, feel: '折线密度；<16 峰顶会被削平（读成三角波），>56 体积换不到肉眼收益' },
    { key: 'spread', label: '次波相位滞后', default: DEM2_DEFAULTS.spread, min: 0, max: 0.9, feel: '次波形相对主波的滞后比例；0 = 两波重合（只剩一条），>0.7 看不出是一组波' },
    { key: 'grow', label: '波前生长时长（秒）', default: DEM2_DEFAULTS.grow, min: 0.2, max: 4, feel: '主波从左画到右的秒数；<0.4 读成闪入，>3 段短时画不完（后半段只有半条波）' },
  ],
  DEM3: [
    { key: 'rings', label: '脉冲环数', default: DEM3_DEFAULTS.rings, min: 1, max: 3, feel: '1–3 圈同心环；>3 重叠成一团光晕' },
    { key: 'periodSec', label: '脉冲周期（秒）', default: DEM3_DEFAULTS.periodSec, min: 0.8, max: 6, feel: '一次鼓胀的秒数；<1s 读成闪烁警示，>4s 像呼吸（慢节奏段才用）' },
    { key: 'count', label: '粒子数', default: DEM3_DEFAULTS.count, min: 0, max: 300, feel: '粒子场密度；<2 不画；= 300 是硬闸（再密就吃渲染预算）' },
    { key: 'dotPx', label: '粒子粒径（px）', default: DEM3_DEFAULTS.dotPx, min: 2, max: 16, feel: '同 DEM1：大读成颗粒、小读成粉尘' },
  ],
  ANA1: [
    { key: 'axisFlow', label: '中轴流动速度', default: ANA1_DEFAULTS.axisFlow, min: -2, max: 2, feel: '中央关系式竖轴的虚线偏移速度；0 = 静止竖线，>1 读成电流（对比轴不该抢主体）' },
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
