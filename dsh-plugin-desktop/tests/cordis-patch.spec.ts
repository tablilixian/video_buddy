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

/** Collect `name` values on entries that also declare a plugin `id`. */
function collectPluginNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectPluginNames)
  if (value === null || typeof value !== 'object') return []
  const entry = value as Record<string, unknown>
  const found: string[] = []
  if (typeof entry.id === 'string' && typeof entry.name === 'string'
    && packageNameOf(entry.name) !== undefined) {
    found.push(entry.name)
  }
  for (const nested of Object.values(entry)) found.push(...collectPluginNames(nested))
  return found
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

  it('does not reference the removed dsh-free-search plugin', () => {
    expect(patchText).not.toContain('dsh-free-search')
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
