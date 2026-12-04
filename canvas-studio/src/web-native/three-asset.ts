/**
 * three IIFE 包内产物读取（J1/J2 · web-native 3D 接入）。
 *
 * 为什么单独一个模块：route.ts 已 372 行且是敏感的下发路径，产物定位 + sha 校验不该混进去
 * （C13：新逻辑优先独立模块，照 route.ts 从 routes.ts 抽出的先例）。
 *
 * 为什么惰性读：非 3D 镜占绝大多数，不能让每次下发都付一次 684KB 读盘。用模块级缓存，
 * 进程内只读一次；产物缺失/损坏时返回 undefined，注入点按「不注入 three」降级 —— 镜页
 * 若真写了 3D 会因缺 THREE 全局而报错，这比下发崩掉 500 好排查。
 */
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 包内产物路径（随包发布；`assets/lib/manifest.json` 记 sha256）。
 *
 * 层级：源码 `src/web-native/`、编译产物 `lib/web-native/` —— 两者到包根都是 `../..`。
 * 别写成一层：`lib/web-native/..` 是 `lib/`，会找成 `lib/assets/lib/`（本批测试踩过）。
 */
export const THREE_IIFE_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'lib', 'three.iife.js')

let cached: string | undefined
let attempted = false

/**
 * 读 three IIFE 源码。返回 undefined = 产物缺失/读失败（降级、不打断下发）。
 * 进程内缓存：首次调用读盘，之后返回同一份字符串。
 */
export async function readThreeIife(): Promise<string | undefined> {
  if (attempted) return cached
  attempted = true
  try {
    cached = await readFile(THREE_IIFE_PATH, 'utf8')
  } catch {
    cached = undefined
  }
  return cached
}

/** 仅供测试：清缓存重新读（产物重建后验证用）。 */
export function resetThreeIifeCache(): void {
  attempted = false
  cached = undefined
}
