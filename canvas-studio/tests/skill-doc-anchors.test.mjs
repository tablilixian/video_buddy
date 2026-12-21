/**
 * skill 文档指针完整性 + 死指针 + 契约覆盖门禁（2026-12-15，P0/P1 复盘后补的第三道）。
 *
 * ## 为什么有这道门
 *
 * 2026-12-15 把 67KB `toolchain.md` 按阶段拆成 4 篇分册之后，22 个文件仍写
 * `toolchain.md` §7 / §参考图回退 / §"返工与版本"——文件都在、测试全绿，但**章节锚点
 * 已经不存在**（§7 其实只是「平台事实清单」第 7 条；后两个锚点从未在新分册出现）。
 * 同时 3 处 skill 文档指向 `canvas-studio/docs/**`，而 P0-1 源码禁读守卫正好把
 * `docs/` 封死——模型按图索骥必然被拒。结构门禁（skill-progressive-disclosure /
 * skill-tool-refs）只验文件在不在、工具名在不在，**验不到章节和死指针**。
 *
 * ## 本门禁怎么工作
 *
 * 1. **章节锚点存在性**：扫 `skills/**`（跳过 `vendor/`）所有 `<file>.md` + `§<anchor>`
 *    引用，解析目标文件（相对当前文件 / 相对 skill 根 / 相对 skills 根），断言：
 *    - 数字锚点（`§1` / `§2.0`）⇒ 目标文件必须有同号标题（`# 1` / `## §3` 均可）；
 *    - 文字锚点（`§平台事实清单` / `§"BGM 时长铁律"` / `§「…」`）⇒ 去掉标点后必须
 *      出现在目标文件标题或正文里（允许行级/表行级锚点，如 `§audioRefs`）。
 * 2. **禁死指针**：非 `vendor/` 的 skill 文档不得出现 `docs/xxx.md` 或
 *    `canvas-studio/docs/` 链接（创作会话被 `source-read-policy` 拒收）。
 * 3. **契约面覆盖**：`tool-contracts.md` 必须覆盖 web-native / 故事板主链 9 个工具；
 *    remotion 路线 7 个关键工具至少各有一处字段级 / 参数级说明（toolchain 分册或
 *    code-driven-explainer 分册），不能只靠工具描述。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS_DIR = join(ROOT, 'skills')
const CREATION_REF = join(SKILLS_DIR, 'canvas-studio-creation', 'references')

/** 递归收集 `skills/**` 下的 .md（跳过上游只读归档 `vendor/`）。 */
function collectSkillDocs(dir = SKILLS_DIR, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) {
      if (entry === 'vendor') continue
      collectSkillDocs(p, out)
    } else if (entry.endsWith('.md')) {
      out.push(p)
    }
  }
  return out
}

const DOCS = collectSkillDocs()
const BY_BASE = new Map()
for (const f of DOCS) {
  const list = BY_BASE.get(basename(f)) ?? []
  list.push(f)
  BY_BASE.set(basename(f), list)
}

/** 解析 `<file>.md` 引用的目标文件（当前文件目录 → skill 根 → skills 根 → 唯一 basename）。 */
function resolveTarget(fromFile, ref) {
  const candidates = [
    resolve(dirname(fromFile), ref),
    resolve(dirname(fromFile), '..', ref),
    resolve(SKILLS_DIR, ref),
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  const hits = BY_BASE.get(basename(ref)) ?? []
  return hits.length === 1 ? hits[0] : undefined
}

/** 从 `§` 之后读出锚点文本：引号优先，其次数字，再次中文/标识符连续词。 */
function readAnchor(rest) {
  if (rest === '') return ''
  const first = rest[0]
  const close = { '「': '」', '“': '”', '"': '"' }[first]
  if (close !== undefined) {
    const end = rest.indexOf(close, 1)
    return end > 0 ? rest.slice(1, end) : rest.slice(1)
  }
  const numeric = /^[\d.]+/u.exec(rest)
  if (numeric !== null) return numeric[0]
  const word = /^[A-Za-z0-9_\u4e00-\u9fff][A-Za-z0-9_.\-\u4e00-\u9fff]*/u.exec(rest)
  return word !== null ? word[0] : rest
}

function norm(s) {
  return s.toLowerCase().replace(/[`"“”'‘’「」『』()（）[\]【】:：,，。.、\-–—/!\s]/gu, '')
}

function headingNumbers(text) {
  const nums = new Set()
  for (const line of text.split('\n')) {
    const m = /^#{1,6}\s*§?(\d+(?:\.\d+)*)/u.exec(line)
    if (m !== null) nums.add(m[1])
  }
  return nums
}

/** 返回所有断链 / 锚点失效项（空数组 = 全通过）。 */
function findBrokenAnchors() {
  const refPattern = /(`?)([A-Za-z0-9_][A-Za-z0-9_./-]*\.md)\1\s*§\s*/gu
  const broken = []
  let total = 0
  for (const file of DOCS) {
    const text = readFileSync(file, 'utf8')
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      refPattern.lastIndex = 0
      for (let m = refPattern.exec(line); m !== null; m = refPattern.exec(line)) {
        const ref = m[2]
        const anchor = readAnchor(line.slice(m.index + m[0].length))
        if (anchor === '') continue
        total += 1
        const target = resolveTarget(file, ref)
        const where = `${relative(ROOT, file)}:${i + 1} → ${ref} §${anchor}`
        if (target === undefined) {
          broken.push(`${where}：目标文件不存在`)
          continue
        }
        const targetText = readFileSync(target, 'utf8')
        if (/^\d/u.test(anchor)) {
          const nums = headingNumbers(targetText)
          const ok = nums.has(anchor) || [...nums].some((n) => n.startsWith(`${anchor}.`))
          if (!ok) broken.push(`${where}：目标文件无 §${anchor} 同号标题（现有 ${[...nums].slice(0, 8).join(',')}）`)
        } else if (!norm(targetText).includes(norm(anchor))) {
          broken.push(`${where}：目标文件里找不到「${anchor}」`)
        }
      }
    }
  }
  return { total, broken }
}

test('章节锚点存在性：所有 `<file>.md §<anchor>` 必须指向真实章节 / 词条（扫描面非空）', () => {
  const { total, broken } = findBrokenAnchors()
  assert.ok(total >= 80, `只扫到 ${total} 处章节锚点，扫描面可能失效（旧断链也会因此漏报）`)
  assert.deepEqual(broken, [], `发现失效章节锚点：\n${broken.join('\n')}`)
})

test('禁死指针：非 vendor skill 文档不得链接 `docs/**.md`（创作会话源码禁读会拒收）', () => {
  const dead = []
  for (const file of DOCS) {
    const lines = readFileSync(file, 'utf8').split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      // 2026-12-21 修正：原正则的字符集只认 ASCII，中文文件名（如
      // `docs/2026-12-21-code-video-无模板路径提示词.md`）整条漏掉——门禁当时是绿的，
      // 而模型照着这个指针读文件必然被守卫拒收。字符集改成「非空白非引号」。
      if (/(?:canvas-studio\/)?docs\/[^\s`'"（），。；：、]+\.md/u.test(lines[i])) {
        dead.push(`${relative(ROOT, file)}:${i + 1}`)
      }
    }
  }
  assert.deepEqual(dead, [], `skill 文档仍指向被守卫封死的 docs/（模型照读必被拒）：\n${dead.join('\n')}`)
})

test('契约面覆盖：tool-contracts.md 覆盖 web-native / 故事板主链 9 个工具', () => {
  const text = readFileSync(join(CREATION_REF, 'tool-contracts.md'), 'utf8')
  for (const tool of [
    'confirm_intent_card', 'write_note', 'write_storyboard',
    'web_write_shot_html', 'web_preview_open', 'web_render_shot',
    'tts_narration', 'music_generation', 'web_render_timeline',
  ]) {
    assert.ok(new RegExp(`^### \\d+\\.\\d+ \`${tool}\``, 'mu').test(text), `tool-contracts.md 缺 ${tool} 的字段级契约`)
  }
})

test('契约面覆盖：remotion 路线 7 个关键工具至少各有一处参数 / 字段说明', () => {
  const pool = [
    join(CREATION_REF, 'tool-contracts.md'),
    join(CREATION_REF, 'toolchain.md'),
    join(CREATION_REF, 'toolchain-shots.md'),
    join(CREATION_REF, 'toolchain-voice.md'),
    join(CREATION_REF, 'toolchain-assemble.md'),
    join(CREATION_REF, 'toolchain-storyboard.md'),
    join(SKILLS_DIR, 'code-driven-explainer', 'SKILL.md'),
    ...collectSkillDocs(join(SKILLS_DIR, 'code-driven-explainer', 'references')),
  ]
  const haystack = pool.map((p) => readFileSync(p, 'utf8')).join('\n')
  for (const tool of [
    'render_composition', 'scaffold_manifest', 'patch_spec_section', 'patch_segment_tracks',
    'list_cards', 'list_templates', 'tts_voiceover',
  ]) {
    assert.ok(new RegExp(`\`${tool}\`|^\\| \`?${tool}\`? \\|`, 'mu').test(haystack), `remotion 工具 ${tool} 缺少契约说明`)
  }
})
