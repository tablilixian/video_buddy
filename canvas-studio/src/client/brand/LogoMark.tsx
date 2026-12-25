/**
 * 品牌 mark（红眼 3D Velvet 素材，内联 data URL，零外部请求）。
 *
 * 定稿方向 = Playsout A · Anthracite First：官方 `Error_velvet@3x.png` 等比放入
 * `#25282A` 圆角底，不重绘、不变形、不染红扁平 Logo。几何与
 * `scripts/build-brand-assets.mjs`、`assets/brand/velvet-mark.png` 同源；
 * 12_App 官方批准的白标 master 仅用于托盘模板与单色内联位。
 */
import type { ReactElement } from 'react'
import { VELVET_MARK_DATA_URL } from './velvet-mark-data.js'

export interface LogoMarkProps {
  /** 渲染尺寸（px）；mark 为 1:1 方形。 */
  size?: number
  /** 额外 className（默认取 csLogoMark）。 */
  className?: string
}

export function LogoMark(props: LogoMarkProps): ReactElement {
  const { size = 22, className = 'csLogoMark' } = props
  // 始终保留 csLogoMark（display: block / 脉冲动画 hook），传入的 className（如上游 hero
  // 槽的 css.fish）追加其后，避免宿主 css 覆盖导致布局错乱。
  const composedClassName = `csLogoMark ${className}`.trim()
  return (
    <img
      className={composedClassName}
      src={VELVET_MARK_DATA_URL}
      width={size}
      height={size}
      alt="VideoBuddy"
      style={{ display: 'block', flex: '0 0 auto', width: size, height: size, borderRadius: '22.5%' }}
    />
  )
}
