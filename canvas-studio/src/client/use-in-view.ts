/**
 * 视口可见性钩子（2026-12-21 首页动效）。
 *
 * 首页推荐案例 + 推荐技能共 14 张卡，每张都是动态演示 GIF（9 份素材约 20MB）。
 * 全部常驻会让浏览器同时解码 14 路 GIF；这里按「是否进入视口」挂载动态图：
 * 进入视口（含 120px 预加载边距）即挂载自动播放，离开视口卸载释放解码器。
 * 既让用户看到的每一张卡都在动，又不为屏外内容付解码成本。
 *
 * 无 IntersectionObserver 的环境（旧内核 / 测试）退化为 true：宁可多播，不装死。
 */
import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

export function useInView<T extends Element>(
  rootMargin = '120px',
): readonly [RefObject<T>, boolean] {
  const ref = useRef<T>(null)
  const [inView, setInView] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (el === null) return
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setInView(entry.isIntersecting)
      },
      { rootMargin },
    )
    observer.observe(el)
    return () => { observer.disconnect() }
  }, [rootMargin])
  return [ref, inView]
}
