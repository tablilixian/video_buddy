/**
 * CV-498 · `ctx.data` 的**嵌套数据通道**（D5 数值通道的扩展）。
 *
 * ## 为什么扩
 *
 * D5（CV-473）只收「键 → 有限数 / 短字符串」的扁平标量。演示类卡的真实参数集是
 * **结构**：ANA1 类比分屏卡要一次吃下双面板（`left` / `right` 各一套配色、拉行
 * keyframes、粒子密度），雪橇实验的生成器原型（`scripts/probe/sled-analogy/`）里
 * 这些是一个 `cfg` 对象 + `keys:[[帧比例,位移%]]` 折线。扁平标量只能把它压成
 * `leftSpan` / `rightSpan` / `leftKeysJson` 这类字符串 —— 模型写不出、校验读不懂。
 *
 * ## 边界（为什么不放开成任意 JSON）
 *
 * 放开的是**形状**，收紧的是**规模**：深度 ≤ 4、数组 ≤ 64 项、叶子总数 ≤ 256、
 * 字符串 ≤ 200 字符。理由：`data` 会随 spec / manifest 走完全链路（校验、编译、
 * 渲染、回执），一个能塞 1MB 的通道迟早会被塞 1MB；而这些上限已经比任何真实卡
 * 参数集宽一个数量级（雪橇双面板 = 2 层 × 20 键 + 2 条 8 点折线）。
 *
 * ## 兼容
 *
 * 扁平标量是嵌套的**子集** ⇒ 既有 `data: { radiusX: 26 }` 逐字段不变；既有卡的
 * `readDataNum` 走同一入口，产物零变化（老 manifest 逐像素不变铁律）。
 */

/** `data` 的叶子取值：有限数 / 短字符串。 */
export type RecipeDataScalar = number | string

/** `data` 的任意层级取值（嵌套对象或数组）。 */
export type RecipeDataValue =
  | RecipeDataScalar
  | readonly RecipeDataValue[]
  | { readonly [key: string]: RecipeDataValue }

/** 卡的 `ctx.data`（键 → 标量 / 嵌套对象 / 数组）。 */
export type RecipeData = Readonly<Record<string, RecipeDataValue>>

/** 单个字符串上限（与 D5 扁平口径一致 —— 短标注，不是正文）。 */
export const RECIPE_DATA_MAX_STRING = 200
/** 嵌套深度上限（顶层对象算第 1 层）。 */
export const RECIPE_DATA_MAX_DEPTH = 4
/** 单个数组项数上限（雪橇 keyframes 8 点、散粒颜色表几项）。 */
export const RECIPE_DATA_MAX_ARRAY = 64
/** 叶子总数上限（含标量与数组元素）。 */
export const RECIPE_DATA_MAX_LEAVES = 256

const isRecordValue = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * 形状校验（`validateContentSpec` 的唯一实现点）。
 *
 * 错误文案保留 D5 的三个既有措辞（`.data` / `键不能为空` / `短字符串`）——
 * 真机回执与既有断言都按这几句认路，扩展形状不该改写它们。
 */
export function checkRecipeData(value: unknown, at: string, errors: string[]): void {
  if (value === undefined) return
  if (!isRecordValue(value)) {
    errors.push(`${at}.data 必须是对象（键 → 有限数 / 短字符串，或嵌套对象 / 数组）`)
    return
  }
  let leaves = 0
  const walk = (node: RecipeDataValue, path: string, depth: number): void => {
    if (typeof node === 'number') {
      leaves += 1
      if (!Number.isFinite(node)) errors.push(`${at}.data.${path} 必须是有限数（收到 ${String(node)}）`)
      return
    }
    if (typeof node === 'string') {
      leaves += 1
      if (node.length > RECIPE_DATA_MAX_STRING) {
        errors.push(`${at}.data.${path} 必须是有限数或短字符串（≤${String(RECIPE_DATA_MAX_STRING)} 字符），收到 ${String(node.length)} 字符的字符串`)
      }
      return
    }
    if (Array.isArray(node)) {
      if (depth >= RECIPE_DATA_MAX_DEPTH) {
        errors.push(`${at}.data.${path} 嵌套超过 ${String(RECIPE_DATA_MAX_DEPTH)} 层（对象 / 数组混嵌）`)
        return
      }
      if (node.length > RECIPE_DATA_MAX_ARRAY) {
        errors.push(`${at}.data.${path} 数组最多 ${String(RECIPE_DATA_MAX_ARRAY)} 项（收到 ${String(node.length)}）`)
        return
      }
      node.forEach((entry, index) => { walk(entry, `${path}[${String(index)}]`, depth + 1) })
      return
    }
    if (isRecordValue(node)) {
      if (depth >= RECIPE_DATA_MAX_DEPTH) {
        errors.push(`${at}.data.${path} 嵌套超过 ${String(RECIPE_DATA_MAX_DEPTH)} 层（对象 / 数组混嵌）`)
        return
      }
      for (const [key, entry] of Object.entries(node)) {
        if (key.trim() === '') {
          errors.push(`${at}.data.${path} 的键不能为空字符串`)
          continue
        }
        walk(entry as RecipeDataValue, `${path}.${key}`, depth + 1)
      }
      return
    }
    errors.push(`${at}.data.${path} 必须是有限数或短字符串（≤${String(RECIPE_DATA_MAX_STRING)} 字符）、嵌套对象或数组，收到 ${node === null ? 'null' : typeof node}`)
  }
  for (const [key, entry] of Object.entries(value)) {
    if (key.trim() === '') {
      errors.push(`${at}.data 的键不能为空字符串`)
      continue
    }
    walk(entry as RecipeDataValue, key, 1)
  }
  if (leaves > RECIPE_DATA_MAX_LEAVES) {
    errors.push(`${at}.data 叶子总数 ${String(leaves)} 超过上限 ${String(RECIPE_DATA_MAX_LEAVES)}（参数集应远小于此；把长表拆成多段 / 用素材）`)
  }
}

/** 读短字符串：缺省 / 非字符串 / 空串 ⇒ fallback；超长截断（防把正文塞进参数）。 */
export function readDataStr(
  data: RecipeData | undefined,
  key: string,
  fallback: string,
  maxLength = 48,
): string {
  const raw = data?.[key]
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  if (trimmed === '') return fallback
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed
}

/** 读嵌套对象（数组 / 标量 / 缺省 ⇒ undefined）。 */
export function readDataRecord(data: RecipeData | undefined, key: string): RecipeData | undefined {
  const raw = data?.[key]
  if (raw === undefined || raw === null || Array.isArray(raw) || typeof raw !== 'object') return undefined
  return raw as RecipeData
}

/** 数值折线：`[[a,b],…]` 逐项取有限数并 clamp；缺省 / 空 ⇒ undefined。 */
export function readDataPairs(
  data: RecipeData | undefined,
  key: string,
  maxPairs: number,
): ReadonlyArray<readonly [number, number]> | undefined {
  const raw = data?.[key]
  if (!Array.isArray(raw)) return undefined
  const pairs: Array<readonly [number, number]> = []
  for (const entry of raw.slice(0, maxPairs)) {
    if (!Array.isArray(entry) || entry.length < 2) continue
    const [rawA, rawB] = entry
    const a = typeof rawA === 'number' ? rawA : typeof rawA === 'string' ? Number(rawA) : Number.NaN
    const b = typeof rawB === 'number' ? rawB : typeof rawB === 'string' ? Number(rawB) : Number.NaN
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue
    pairs.push([a, b] as const)
  }
  return pairs.length >= 2 ? pairs : undefined
}
