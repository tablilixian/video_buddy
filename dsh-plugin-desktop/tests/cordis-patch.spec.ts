import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const packageRoot = new URL('../', import.meta.url)
const patchPath = new URL('cordis.patch.yml', packageRoot)
const patchText = readFileSync(patchPath, 'utf8')
const patch = parse(patchText) as unknown
const requireFromDesktop = createRequire(new URL('package.json', packageRoot))

/** Package names that can be resolved; Cordis builtins and display names are skipped. */
function packageNameOf(name: string): string | undefined {
  if (name.includes(' ') || name.includes(':') || name.includes('!')) return undefined
  if (name.startsWith('@')) {
    const segments = name.split('/')
    return segments.length >= 2 ? `${segments[0]}/${segments[1]}` : undefined
  }
  return name.split('/')[0] ?? undefined
}

/**
 * Collect `name` values on loader entries (objects inside arrays) that also declare a plugin `id`.
 * 非数组位置的普通对象是条目自己的 config（例如 preset 的展示名 `config.name`），不是插件包名，不能收集。
 */
function collectPluginNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(collectEntryNames)
}

function collectEntryNames(value: unknown): string[] {
  if (value === null || typeof value !== 'object') return []
  const entry = value as Record<string, unknown>
  const found: string[] = []
  if (typeof entry.id === 'string' && typeof entry.name === 'string'
    && packageNameOf(entry.name) !== undefined) {
    found.push(entry.name)
  }
  for (const nested of Object.values(entry)) found.push(...collectNestedArrays(nested))
  return found
}

/** 只在嵌套对象里找数组（插件条目都在数组里）；嵌套对象本身是配置，不算条目。 */
function collectNestedArrays(value: unknown): string[] {
  if (Array.isArray(value)) return collectPluginNames(value)
  if (value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(collectNestedArrays)
}

/** Find one loader entry by `id` anywhere in the patch tree. */
function findEntryById(value: unknown, id: string): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findEntryById(item, id)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (value === null || typeof value !== 'object') return undefined
  const entry = value as Record<string, unknown>
  if (entry.id === id) return entry
  for (const nested of Object.values(entry)) {
    const found = findEntryById(nested, id)
    if (found !== undefined) return found
  }
  return undefined
}

describe('cordis patch package references', () => {
  it('resolves every plugin package named by the patch', () => {
    const names = [...new Set(collectPluginNames(patch))]
    expect(names.length).toBeGreaterThan(0)

    const unresolved = names.filter((name) => {
      const packageName = packageNameOf(name)
      if (packageName === undefined) return true
      try {
        requireFromDesktop.resolve(`${packageName}/package.json`)
        return false
      } catch {
        return true
      }
    })

    expect(unresolved).toEqual([])
  })

  it('mounts the keyless search plugin inside the canvas preset and ships it with the desktop package', () => {
    const preset = findEntryById(patch, 'preset-canvas')
    expect(preset).toBeDefined()
    const config = preset?.config as Record<string, unknown> | undefined
    const plugins = Array.isArray(config?.plugins) ? config.plugins : []
    const freeSearch = plugins.find((entry) => {
      const item = entry as Record<string, unknown>
      return item.id === 'canvas-web-search-free' && item.name === 'dsh-free-search'
    })
    expect(freeSearch).toBeDefined()
    // 挂在 profile 根会因缺 tools / systemPrompt 永远 pending：只允许出现在 preset 内。
    const rootEntries = (patch as unknown[]).filter((entry) => {
      const item = entry as Record<string, unknown>
      return item.name === 'dsh-free-search'
    })
    expect(rootEntries).toEqual([])
    // 包必须声明在 desktop 依赖里，安装包才会带上它（2026-12-17 缺包拖垮 renderer boot）。
    const manifest = JSON.parse(readFileSync(new URL('package.json', packageRoot), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    expect(manifest.dependencies?.['dsh-free-search']).toBeTruthy()
  })

  it('defaults the theme preference to dark in the desktop layer', () => {
    // 2026-12-21 产品要求默认深色：上游 schema 默认是 system（跟随系统），
    // 桌面层把默认偏好钉到 dark；用户设置写入 profile patch（更高优先级）仍可覆盖。
    const theme = findEntryById(patch, 'ui-theme')
    expect(theme).toBeDefined()
    const config = theme?.config as Record<string, unknown> | undefined
    expect(config?.preference).toBe('dark')
  })

  it('pins the default model so the hidden composer model seat still resolves to the gateway model', () => {
    // 2026-12-21：输入卡工具行隐藏了 LLM 模型座椅与权限选择器（canvas-studio 样式
    // 按槽锚隐藏），默认值必须仍在 patch 里钉死：模型走唯一网关 deepseek-flash；
    // 权限走宿主默认预设 workspace-write（工作区内修改）。
    const model = findEntryById(patch, 'agent-default-model')
    expect(model).toBeDefined()
    const config = model?.config as Record<string, unknown> | undefined
    expect(config?.provider).toBe('canvas-studio-gateway')
    expect(config?.model).toBe('deepseek-flash')
  })

  it('hides the developer-facing conversation header controls in the desktop layer', () => {
    // 2026-12-21：默认关开发者工具（轨迹页签 / 代码差异 / 高级预设一并隐藏；
    // 只剩 chat 视图时上游连整行页签都不渲染），并禁用 Session 日志导出插件
    // （头部「…」菜单：下载 Session 日志 / 反馈）。
    const settings = findEntryById(patch, 'ui-settings')
    expect(settings).toBeDefined()
    const config = settings?.config as Record<string, unknown> | undefined
    expect(config?.enabled).toBe(false)
    const logExport = findEntryById(patch, 'session-log-download')
    expect(logExport).toBeDefined()
    expect(logExport?.disabled).toBe(true)
  })

  it('drops the manual /compact command while keeping automatic compaction in the canvas preset', () => {
    // 2026-12-21：隐藏「+」命令菜单里的「压缩」行 = 从 preset-canvas 的 compaction
    // 组里去掉 command-compact（手动 /compact）。自动压缩由同组的 compaction-basic
    // 负责（auto 默认 true，按阈值在 step 边界自动触发 + 溢出恢复），两条注册独立，
    // 去掉命令插件不影响自动压缩；这里钉死「compaction-basic 仍在、且没有被关自动」。
    const preset = findEntryById(patch, 'preset-canvas')
    expect(preset).toBeDefined()
    const config = preset?.config as Record<string, unknown> | undefined
    const plugins = Array.isArray(config?.plugins) ? config.plugins : []
    const compaction = plugins.find((entry) => {
      const item = entry as Record<string, unknown>
      return item.id === 'compaction'
    }) as Record<string, unknown> | undefined
    expect(compaction).toBeDefined()
    const groupPlugins = Array.isArray(compaction?.config) ? compaction.config : []
    const ids = groupPlugins.map((entry) => (entry as Record<string, unknown>).id)
    expect(ids).not.toContain('command-compact')
    expect(ids).toContain('compaction-basic')
    const basic = groupPlugins.find((entry) => {
      const item = entry as Record<string, unknown>
      return item.id === 'compaction-basic'
    }) as Record<string, unknown> | undefined
    const basicConfig = basic?.config as Record<string, unknown> | undefined
    expect(basicConfig?.auto).not.toBe(false)
  })

  it('disables the client model-selection plugin so the plus menu has no /model row or model seat', () => {
    // 2026-12-21：「+」命令菜单的「指令」组只留不下任何一行 —— 模型行来自
    // ui-model-selection 客户端插件（/model 弹层 + 输入卡模型座椅），整插件禁用后
    // 行与座椅一起消失；默认模型仍由 agent-default-model 钉死在网关上。
    const model = findEntryById(patch, 'ui-model-selection')
    expect(model).toBeDefined()
    expect(model?.disabled).toBe(true)
  })

  it('keeps the TypeScript compiler API out of the packaged runtime import path', () => {
    const source = readFileSync(
      new URL('../canvas-studio/src/web-native/rules/script-purity.ts', packageRoot),
      'utf8',
    )
    expect(source).not.toMatch(/^import\s+ts\s+from\s+['"]typescript['"]/mu)
    expect(source).toContain('getTypeScript()')
  })
})
