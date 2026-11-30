/**
 * RQ-22（REQ-038）· **聚合型原语**渲染组件：`logoWall` / `assetGrid` / `chipRow` /
 * `codePanel` / `ticker` —— 每种把 N 个同构元素压成 1 条轨。
 *
 * 分层：布局与入场在 `aggregate-layout.ts` 纯函数（可单测、确定性）；本文件只把
 * 参数贴到样式上（与 TextCard「组件只贴计划」同一纪律）。
 *
 * 口径（契约见 `manifest-aggregates.ts`）：
 * - 所有 px 参数 = 1080 高设计 px，经 `scaleDesignPx` 按画布高缩放；
 * - `box` 中心语义，内容在盒内居中；整轨动画（animate/fx/exit/fadeFrames）走
 *   `resolveAnimatedStyle` 通用折算 —— 与其他轨型同一接线点；
 * - 单元入场错峰是**纯帧函数**（`unitEnterAt`），零随机源。
 */
import type React from 'react'
import { AbsoluteFill, Img, useCurrentFrame, useVideoConfig } from 'remotion'
import { flowLayout, gridLayout, unitEnterAt, estimateTextWidthPx } from '../aggregate-layout.js'
import { resolveAnimatedStyle } from '../animated-style.js'
import type { AssetGridTrack, ChipRowTrack, CodePanelTrack, DotWaveTrack, FigureTrack, LogoWallTrack, ParticleFieldTrack, TickerTrack } from '../manifest-aggregates.js'
import { DOT_WAVE_DEFAULTS, dotWaveDistances, dotWaveDotState } from '../dot-wave-math.js'
import { PARTICLE_FIELD_DEFAULTS, particleDotState, particleFieldParticles } from '../particle-field-math.js'
import { FIGURE_DEFAULTS, figureHaulXPx, figureLimbDegrees, figureLimbEnd, figureProportions, figureSwingDeg } from '../figure-math.js'
import { boxStyle } from '../shape-geometry.js'
import { scaleDesignPx } from '../type-scale.js'

/** 整轨壳：通用动画折算 + box 定位（与 Shape/TextCard 同构；子元素盒内 absolute）。 */
const AggShell: React.FC<{
  track: Parameters<typeof resolveAnimatedStyle>[0]
  children: React.ReactNode
}> = ({ track, children }) => {
  const anim = resolveAnimatedStyle(track, useCurrentFrame())
  const box = track.box ?? { x: 50, y: 50, w: 80, h: 50 }
  const left = anim.xDeclared ? anim.x : box.x
  const top = anim.yDeclared ? anim.y : box.y
  return (
    <AbsoluteFill style={{ opacity: anim.opacity }}>
      <div
        style={{
          position: 'absolute',
          ...boxStyle({ x: left, y: top, w: box.w, h: box.h }, anim.shapeTransform),
          overflow: 'hidden',
        }}
      >
        {children}
      </div>
    </AbsoluteFill>
  )
}

/** 盒尺寸 → 容器像素（px 换算的唯一入口，两种网格轨共用）。 */
function containerPx(box: { w: number; h: number }, width: number, height: number): { w: number; h: number } {
  return { w: (box.w / 100) * width, h: (box.h / 100) * height }
}

/** 网格轨（logoWall / assetGrid）共用体 —— 两者只差内容字段与缺省 fit。 */
const GridWall: React.FC<{
  entries: readonly string[]
  columns?: number | undefined
  cellW?: number | undefined
  cellH?: number | undefined
  gapX?: number | undefined
  gapY?: number | undefined
  radius?: number | undefined
  grayscale?: boolean | undefined
  fit: 'contain' | 'cover'
  unitStagger?: number | undefined
  unitFadeFrames?: number | undefined
  cellBackground?: string | undefined
  track: Parameters<typeof resolveAnimatedStyle>[0]
  localStartFrame: number
}> = ({ entries, columns, cellW, cellH, gapX, gapY, radius, grayscale, fit, unitStagger, unitFadeFrames, cellBackground, track }) => {
  const frame = useCurrentFrame()
  const { width, height } = useVideoConfig()
  // 帧号口径：本组件由 Root 的 `<Sequence from={track.startFrame}>` 包住，
  // `useCurrentFrame()` 已经是**轨内局部帧**（轨首帧 = 0）。再减一次 startFrame 会让
  // 单元入场延迟整整一个 startFrame（真机：startFrame=360 的 chipRow 第 720 帧才出现，
  // 晚出来的篇幅直接整段不可见）。局部帧直接用，不要再做二次换算。
  const local = frame
  const s = (designPx: number): number => scaleDesignPx(designPx, height)
  const cw = s(cellW ?? 120)
  const ch = s(cellH ?? cw)
  const container = containerPx(track.box ?? { x: 50, y: 50, w: 80, h: 50 }, width, height)
  const cells = gridLayout({
    count: entries.length,
    ...(columns === undefined ? {} : { columns }),
    cellW: cw,
    cellH: ch,
    ...(gapX === undefined ? {} : { gapX: s(gapX) }),
    ...(gapY === undefined ? {} : { gapY: s(gapY) }),
    containerW: container.w,
    containerH: container.h,
  })
  return (
    <AggShell track={track}>
      {entries.map((src, index) => {
        const cell = cells[index]
        if (cell === undefined) return null
        const enter = unitEnterAt(local, index, { ...(unitStagger === undefined ? {} : { stagger: unitStagger }), ...(unitFadeFrames === undefined ? {} : { fadeFrames: unitFadeFrames }) })
        return (
          <div
            key={`${index}-${src}`}
            style={{
              position: 'absolute',
              left: cell.x,
              top: cell.y,
              width: cw,
              height: ch,
              borderRadius: s(radius ?? 12),
              ...(cellBackground === undefined ? {} : { background: cellBackground }),
              overflow: 'hidden',
              opacity: enter.opacity,
              transform: `translateY(${enter.offsetY.toFixed(2)}px)`,
            }}
          >
            <Img
              src={src}
              style={{
                width: '100%',
                height: '100%',
                objectFit: fit,
                display: 'block',
                ...(grayscale === true ? { filter: 'grayscale(1)' } : {}),
              }}
            />
          </div>
        )
      })}
    </AggShell>
  )
}

export const LogoWall: React.FC<{ track: LogoWallTrack }> = ({ track }) => (
  <GridWall
    entries={track.logos}
    track={track}
    localStartFrame={track.startFrame}
    fit={track.fit ?? 'contain'}
    {...(track.columns !== undefined ? { columns: track.columns } : {})}
    {...(track.cellW !== undefined ? { cellW: track.cellW } : {})}
    {...(track.cellH !== undefined ? { cellH: track.cellH } : {})}
    {...(track.gapX !== undefined ? { gapX: track.gapX } : {})}
    {...(track.gapY !== undefined ? { gapY: track.gapY } : {})}
    {...(track.radius !== undefined ? { radius: track.radius } : {})}
    {...(track.grayscale !== undefined ? { grayscale: track.grayscale } : {})}
    {...(track.unitStagger !== undefined ? { unitStagger: track.unitStagger } : {})}
    {...(track.unitFadeFrames !== undefined ? { unitFadeFrames: track.unitFadeFrames } : {})}
    {...(track.cellBackground !== undefined ? { cellBackground: track.cellBackground } : {})}
  />
)

export const AssetGrid: React.FC<{ track: AssetGridTrack }> = ({ track }) => (
  <GridWall
    entries={track.assets}
    track={track}
    localStartFrame={track.startFrame}
    fit={track.fit ?? 'cover'}
    {...(track.columns !== undefined ? { columns: track.columns } : {})}
    {...(track.cellW !== undefined ? { cellW: track.cellW } : {})}
    {...(track.cellH !== undefined ? { cellH: track.cellH } : {})}
    {...(track.gapX !== undefined ? { gapX: track.gapX } : {})}
    {...(track.gapY !== undefined ? { gapY: track.gapY } : {})}
    {...(track.radius !== undefined ? { radius: track.radius } : {})}
    {...(track.unitStagger !== undefined ? { unitStagger: track.unitStagger } : {})}
    {...(track.unitFadeFrames !== undefined ? { unitFadeFrames: track.unitFadeFrames } : {})}
    {...(track.cellBackground !== undefined ? { cellBackground: track.cellBackground } : {})}
  />
)

export const ChipRow: React.FC<{ track: ChipRowTrack }> = ({ track }) => {
  const frame = useCurrentFrame()
  const { width, height } = useVideoConfig()
  // 局部帧口径：Sequence 已把 `startFrame` 偏移掉，这里不再二次相减（否则芯片要等
  // 到第 2×startFrame 帧才淡入，晚段芯片整段不可见）。
  const local = frame
  const s = (designPx: number): number => scaleDesignPx(designPx, height)
  const fontPx = s(track.fontPx ?? 22)
  const gap = s(track.gap ?? 12)
  const padX = s(track.padX ?? 16)
  const padY = s(track.padY ?? 8)
  const isColumn = track.direction === 'column'
  const box = track.box ?? { x: 50, y: 50, w: 70, h: 10 }
  const container = containerPx(box, width, height)
  const background = track.background ?? 'rgba(255,255,255,0.08)'
  // 主轴尺寸：文本估宽 + 水平内距（column 方向主轴是高，按行高 1 + padY 算）。
  const sizes = track.chips.map((chip) => (isColumn
    ? fontPx * 1.4 + padY * 2
    : estimateTextWidthPx(chip, fontPx) + padX * 2))
  const mainSize = isColumn ? container.h : container.w
  const offsets = flowLayout(sizes, gap, mainSize)
    // 装不下：左对齐继续排（溢出被盒裁掉 —— 「截断要看得到」，不静默挤压）。
    ?? (() => {
      const out: number[] = []
      let cursor = 0
      for (const size of sizes) {
        out.push(cursor)
        cursor += size + gap
      }
      return out
    })()
  return (
    <AggShell track={track}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: isColumn ? 'column' : 'row',
          alignItems: 'center',
          // 起点 = flowLayout 的居中起点（row 用 paddingLeft / column 用 paddingTop），
          // 主轴一律 flex-start —— column 用 justifyContent:'center' 会与 paddingTop
          // 双重居中（自查 review 修）。
          justifyContent: 'flex-start',
          ...(isColumn ? { paddingTop: offsets[0] ?? 0 } : { paddingLeft: offsets[0] ?? 0 }),
        }}
      >
        {track.chips.map((chip, index) => {
          const enter = unitEnterAt(local, index, { ...(track.unitStagger === undefined ? {} : { stagger: track.unitStagger }), ...(track.unitFadeFrames === undefined ? {} : { fadeFrames: track.unitFadeFrames }) })
          const marginMain = index === 0 ? 0 : gap
          return (
            <div
              key={`${index}-${chip}`}
              style={{
                opacity: enter.opacity,
                transform: `translateY(${enter.offsetY.toFixed(2)}px)`,
                padding: `${padY}px ${padX}px`,
                borderRadius: Math.min(s(track.radius ?? 999), (fontPx * 1.4 + padY * 2) / 2),
                ...(background === 'transparent' ? {} : { background }),
                ...(track.border === undefined ? {} : { border: `1px solid ${track.border}` }),
                color: track.color ?? '#ECECF2',
                fontSize: fontPx,
                fontWeight: 600,
                whiteSpace: 'nowrap',
                display: 'flex',
                alignItems: 'center',
                ...(isColumn
                  ? { marginTop: marginMain }
                  : { marginLeft: marginMain, height: fontPx * 1.4 + padY * 2 }),
              }}
            >
              {chip}
            </div>
          )
        })}
      </div>
    </AggShell>
  )
}

const CODE_FONT_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

export const CodePanel: React.FC<{ track: CodePanelTrack }> = ({ track }) => {
  const frame = useCurrentFrame()
  const { height } = useVideoConfig()
  // 局部帧口径同上：Sequence 已偏移，`frame` 即轨内帧。
  const local = frame
  const s = (designPx: number): number => scaleDesignPx(designPx, height)
  const fontPx = s(track.fontPx ?? 18)
  const lineHeight = track.lineHeight ?? 1.5
  const padding = s(track.padding ?? 24)
  const speed = track.scrollSpeed ?? 0
  const lines = track.code.split('\n')
  return (
    <AggShell track={track}>
      <div
        style={{
          width: '100%',
          height: '100%',
          background: track.background ?? '#0D1117',
          borderRadius: s(track.radius ?? 16),
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {track.title !== undefined ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: s(10),
              padding: `${s(10)}px ${padding}px`,
              borderBottom: '1px solid rgba(255,255,255,0.08)',
              flexShrink: 0,
            }}
          >
            {['#ff5f57', '#febc2e', '#28c840'].map((dot, index) => (
              <div key={dot} style={{ width: s(10), height: s(10), borderRadius: '50%', background: index === 1 ? (track.accentColor ?? '#98A3FF') : dot, opacity: index === 1 ? 1 : 0.5 }} />
            ))}
            <div style={{ color: track.color ?? '#D4D4D8', fontSize: s(13), fontFamily: CODE_FONT_STACK, marginLeft: s(6) }}>{track.title}</div>
          </div>
        ) : null}
        <div style={{ flex: 1, overflow: 'hidden', padding, boxSizing: 'border-box' }}>
          <pre
            style={{
              margin: 0,
              fontFamily: CODE_FONT_STACK,
              fontSize: fontPx,
              lineHeight,
              color: track.color ?? '#D4D4D8',
              whiteSpace: 'pre',
              // 滚动：纯帧函数位移（0 = 静态）；内容超面板高时向上滚出（不循环）。
              ...(speed > 0 ? { transform: `translateY(${(-local * s(speed)).toFixed(2)}px)` } : {}),
            }}
          >
            {lines.join('\n')}
          </pre>
        </div>
      </div>
    </AggShell>
  )
}

export const Ticker: React.FC<{ track: TickerTrack }> = ({ track }) => {
  const frame = useCurrentFrame()
  const { width: canvasW, height } = useVideoConfig()
  // 局部帧口径同上：Sequence 已偏移，`frame` 即轨内帧。
  const local = frame
  const s = (designPx: number): number => scaleDesignPx(designPx, height)
  const fontPx = s(track.fontPx ?? 28)
  const gap = s(track.gap ?? 48)
  const speed = s(track.speed ?? 2)
  const separator = track.separator ?? ' · '
  const color = track.color ?? '#6E6E86'
  const fadeWidth = s(track.fadeWidth ?? 120)
  // 一轮内容 = items 用 separator 连接；循环平移一轮宽度 = 内容宽 + gap。
  const loopText = track.items.join(separator)
  const loopW = estimateTextWidthPx(loopText, fontPx) + gap
  // 循环取模（速度 × 帧号，纯帧函数；right 方向反向）。
  const offset = loopW > 0 ? (local * speed) % loopW : 0
  // shift ∈ [-loopW, 0)：可见区从 -shift 起最长「容器宽 + loopW」
  // ⇒ 轮数按容器宽动态 = ceil(viewport / loopW) + 2（自查 review 修：固定三轮
  // 在「短内容 × 宽容器」时会露底）。
  const boxW = ((track.box?.w ?? 80) / 100) * canvasW
  const roundCount = loopW > 0 ? Math.max(3, Math.ceil(boxW / loopW) + 2) : 1
  const shift = track.direction === 'right' ? offset - loopW : -offset
  const rounds = Array.from({ length: roundCount }, () => loopText)
  return (
    <AggShell track={track}>
      <div
        style={{
          width: '100%',
          height: '100%',
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          overflow: 'hidden',
          ...(fadeWidth > 0
            ? { maskImage: `linear-gradient(90deg, transparent 0, #000 ${fadeWidth}px, #000 calc(100% - ${fadeWidth}px), transparent 100%)`, WebkitMaskImage: `linear-gradient(90deg, transparent 0, #000 ${fadeWidth}px, #000 calc(100% - ${fadeWidth}px), transparent 100%)` }
            : {}),
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            whiteSpace: 'nowrap',
            display: 'flex',
            alignItems: 'center',
            gap,
            transform: `translateX(${shift.toFixed(2)}px)`,
          }}
        >
          {rounds.map((text, round) => (
            <div key={round} style={{ color, fontSize: fontPx, fontWeight: 600, whiteSpace: 'nowrap' }}>
              {text}
            </div>
          ))}
        </div>
      </div>
    </AggShell>
  )
}

/**
 * CV-495 · `dotWave` 渲染：cols×rows 点阵，每帧逐点算波状态（纯函数 `dot-wave-math.ts`）。
 * 局部帧口径同 Ticker：Sequence 已偏移，`frame` 即轨内帧；t = 轨内归一化时间。
 * `hot` 硬切是**组件内条件渲染** —— manifest 一条轨，不需要复刻实验的 307 轨互补双轨
 * （聚合原语买断的东西）。辉光 = boxShadow（上游 `0 0 12px`，经 scaleDesignPx 缩放）。
 */
export const DotWave: React.FC<{ track: DotWaveTrack }> = ({ track }) => {
  const frame = useCurrentFrame()
  const { height } = useVideoConfig()
  const dur = Math.max(1, track.durationInFrames)
  const t = Math.min(1, Math.max(0, frame / dur))
  const cols = track.cols
  const rows = track.rows
  const params = {
    waveSpeed: track.waveSpeed ?? DOT_WAVE_DEFAULTS.waveSpeed,
    travel: track.travel ?? DOT_WAVE_DEFAULTS.travel,
    overshoot: track.overshoot ?? DOT_WAVE_DEFAULTS.overshoot,
    secondWaveStart: track.secondWaveStart ?? DOT_WAVE_DEFAULTS.secondWaveStart,
    hotThreshold: track.hotThreshold ?? DOT_WAVE_DEFAULTS.hotThreshold,
  }
  const color = track.color ?? '#6c8cff'
  const hotColor = track.hotColor ?? '#b9f2ff'
  const glowColor = track.glowColor ?? '#7fd8ff'
  const glow = track.glow ?? true
  const dotPx = scaleDesignPx(track.dotPx ?? 10, height)
  const distances = dotWaveDistances(cols, rows, track.originX ?? 0.5, track.originY ?? 0.5)
  const dots = distances.map((dist, index) => {
    const state = dotWaveDotState(t, dist, params)
    return { index, state, hot: state.hot && glow }
  })
  return (
    <AggShell track={track}>
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        {dots.map(({ index, state, hot }) => {
          const c = index % cols
          const r = Math.floor(index / cols)
          return (
            <div
              key={index}
              style={{
                position: 'absolute',
                width: dotPx,
                height: dotPx,
                borderRadius: '50%',
                left: `${((c + 0.5) / cols) * 100}%`,
                top: `${((r + 0.5) / rows) * 100}%`,
                transform: `translate(-50%, -50%) scale(${Math.max(0.001, state.scale)})`,
                opacity: Math.min(1, Math.max(0, state.alpha)),
                background: hot ? hotColor : color,
                ...(hot ? { boxShadow: `0 0 ${dotPx * 1.2}px ${glowColor}` } : {}),
              }}
            />
          )
        })}
      </div>
    </AggShell>
  )
}

/**
 * CV-497（K3）· `particleField` 渲染：count 个散粒，逐粒位置/相位由
 * `particle-field-math.ts` 纯函数派生（hash 相位表 —— 同 manifest 两次渲染逐帧一致）。
 * 局部帧口径同 DotWave：Sequence 已偏移，`frame` 即轨内帧。散粒成本低（纯 div 圆点，
 * 辉光按需开）。
 */
export const ParticleField: React.FC<{ track: ParticleFieldTrack }> = ({ track }) => {
  const frame = useCurrentFrame()
  const { height } = useVideoConfig()
  const fps = useVideoConfig().fps
  const distribution = track.distribution ?? 'scatter'
  const motion = track.motion ?? 'jitter'
  const color = track.color ?? '#8fa3b8'
  const dotPx = scaleDesignPx(track.dotPx ?? PARTICLE_FIELD_DEFAULTS.dotPx, height)
  const glow = track.glow ?? false
  const particles = particleFieldParticles(track.seed ?? track.id ?? 'particles', track.count, distribution)
  const dots = particles.map((particle, index) => {
    const state = particleDotState(particle, frame, fps, motion, {
      periodSec: track.periodSec ?? PARTICLE_FIELD_DEFAULTS.periodSec,
      jitterAmp: track.jitterAmp ?? PARTICLE_FIELD_DEFAULTS.jitterAmp,
      breathAmp: track.breathAmp ?? PARTICLE_FIELD_DEFAULTS.breathAmp,
    })
    return { index, particle, state }
  })
  return (
    <AggShell track={track}>
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        {dots.map(({ index, particle, state }) => (
          <div
            key={index}
            style={{
              position: 'absolute',
              width: dotPx,
              height: dotPx,
              borderRadius: '50%',
              left: `${particle.x * 100}%`,
              top: `${particle.y * 100}%`,
              transform: `translate(-50%, -50%) translate(${state.dx}px, ${state.dy}px) scale(${Math.max(0.001, state.scale)})`,
              opacity: Math.min(1, Math.max(0, state.alpha)),
              background: color,
              ...(glow ? { boxShadow: `0 0 ${dotPx * 1.2}px ${color}` } : {}),
            }}
          />
        ))}
      </div>
    </AggShell>
  )
}

/**
 * CV-497（P2）· `figure` 渲染：一人一轨 —— 线稿小人（头圆 + 躯干 + 双臂双腿），
 * 四肢摆角 = 参数化正弦（`figure-math.ts` figureSwingDeg，phaseDelay 错相位），
 * 整组拉行 = 折线插值（figureHaulXPx，雪橇「走走停停」卡顿曲线）。SVG 单盒渲染，
 * 肢体绕关节旋转用 SVG `rotate(deg cx cy)`（pivot 语义内建，不再逐轨手铺）。
 */
export const Figure: React.FC<{ track: FigureTrack }> = ({ track }) => {
  const frame = useCurrentFrame()
  const { width, height } = useVideoConfig()
  const color = track.color ?? FIGURE_DEFAULTS.color
  const pose = track.pose ?? FIGURE_DEFAULTS.pose
  const amp = track.swingAmp ?? FIGURE_DEFAULTS.swingAmp
  const periodSec = track.periodSec ?? FIGURE_DEFAULTS.periodSec
  const phaseDelay = track.phaseDelay ?? FIGURE_DEFAULTS.phaseDelay
  const prop = figureProportions(height * (track.box?.h ?? 20) / 100)
  const boxWpx = width * (track.box?.w ?? 8) / 100
  const cx = boxWpx / 2
  const haulPx = figureHaulXPx(track.haul, frame, track.durationInFrames, width)
  const swing = (from: number, to: number): number =>
    pose === 'walk' ? figureSwingDeg(from, to, frame, height > 0 ? height : 1080, periodSec, phaseDelay) : from
  const walking = pose === 'walk'
  const stroke = { stroke: color, strokeWidth: Math.max(2, prop.headR * 0.5), strokeLinecap: 'round' as const, fill: 'none' }
  // 四肢端点（肩/髋为轴）：armF/armB 镜像摆，legF/legB 镜像摆 —— 与网页 armPull/legA 语义同构。
  const armDegF = swing(-amp, amp)
  const armDegB = swing(amp, -amp)
  const legDegF = swing(-amp * 0.7, amp * 0.7)
  const legDegB = swing(amp * 0.7, -amp * 0.7)
  // CV-497 修复：后肢基准角从 170°/175°（cos<0 ⇒ 朝上）改为 -10°/-5°（同侧镜像、四肢向下）。
  // 唯一计算入口 figureLimbEnd/figureLimbDegrees 在 figure-math.ts，测试可直接覆盖做反向变异。
  const deg = figureLimbDegrees(armDegF, armDegB, legDegF, legDegB)
  const shoulder = { x: cx, y: prop.shoulderY }
  const hip = { x: cx, y: prop.hipY }
  const armF = figureLimbEnd(shoulder.x, shoulder.y, prop.armLen, deg.armF)
  const armB = figureLimbEnd(shoulder.x, shoulder.y, prop.armLen, deg.armB)
  const legF = figureLimbEnd(hip.x, hip.y, prop.legLen, deg.legF)
  const legB = figureLimbEnd(hip.x, hip.y, prop.legLen, deg.legB)
  return (
    <AggShell track={track}>
      <div style={{ position: 'relative', width: '100%', height: '100%' }}>
        <svg width={boxWpx} height={height * (track.box?.h ?? 20) / 100} style={{ display: 'block', overflow: 'visible' }}>
          <g transform={`translate(${haulPx}, 0)`}>
            <circle cx={cx} cy={prop.headCy} r={prop.headR} {...stroke} />
            <line x1={cx} y1={prop.neckY} x2={cx} y2={prop.hipY} {...stroke} />
            <line x1={shoulder.x} y1={shoulder.y} x2={armF.x} y2={armF.y} {...stroke} />
            <line x1={shoulder.x} y1={shoulder.y} x2={armB.x} y2={armB.y} {...stroke} />
            <line x1={hip.x} y1={hip.y} x2={legF.x} y2={legF.y} {...stroke} />
            <line x1={hip.x} y1={hip.y} x2={legB.x} y2={legB.y} {...stroke} />
            {/* 雪橇底板：脚下横线（拉行组内，随人走） */}
            <line x1={cx - prop.legLen * 0.7} y1={height * (track.box?.h ?? 20) / 100 - 2} x2={cx + prop.legLen * 0.7} y2={height * (track.box?.h ?? 20) / 100 - 2} {...stroke} />
            {!walking ? null : null}
          </g>
        </svg>
      </div>
    </AggShell>
  )
}
