/**
 * CV-500 · B5-1：HyperFrames vendor 是**只读归档**。
 *
 * 归档值钱的前提是「它确实是上游那份，一个字节都没改」。这句话没法靠人保证 —— 复制完
 * 手滑改一行、或者顺手把上游 `scripts/` 里的 `.mjs` 一起搬进来（那是运行时，不是知识），
 * 都不会有任何报错。所以这里守四件事：
 *
 * ① 盘上每个文件都在 manifest 里，且 sha256 / 字节数逐一相等（漂移、漏登记、多余登记）；
 * ② 归档里只有 Markdown —— 没有 `scripts/` 目录，没有 `.mjs`、`.mp3`、`.woff2`、`.html`
 *    （`assets/` 下的设计规格 Markdown 是知识，放行；可执行与二进制一律判红）；
 * ③ LICENSE 与 NOTICE 在位，且 NOTICE 写明来源、commit、许可与「未改动」声明；
 * ④ `manifest.json` 与盘上实际内容一致（生成物过期会红，而不是被当成真相）。
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const VENDOR = join(ROOT, 'skills', 'hyperframes-mechanics', 'vendor', 'hyperframes')
const MANIFEST = join(VENDOR, 'manifest.json')
const GEN = join(ROOT, 'scripts', 'gen-vendor-manifest.mjs')

const { buildManifest, listVendorFiles, ALLOWED_EXT } = await import(pathToFileURL(GEN).href)

const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))

test('B5-1 归档在位：9 个 skill、111 个文件、LICENSE + NOTICE', () => {
  assert.equal(manifest.upstream.repository, 'https://github.com/heygen-com/hyperframes')
  assert.equal(manifest.upstream.commit, '740b389', '上游 commit 是归档可追溯的唯一坐标，不许改')
  assert.equal(manifest.upstream.license, 'Apache-2.0')
  assert.equal(manifest.counts.skills, 9)
  assert.equal(manifest.counts.files, 111)
  assert.ok(existsSync(join(VENDOR, 'LICENSE')), 'vendor 缺 LICENSE（Apache-2.0 要求随附许可全文）')
  assert.ok(existsSync(join(VENDOR, 'NOTICE')), 'vendor 缺 NOTICE（来源 / commit / 未改动声明）')
  const notice = readFileSync(join(VENDOR, 'NOTICE'), 'utf8')
  for (const required of ['heygen-com/hyperframes', '740b389', 'Apache', 'None']) {
    assert.ok(notice.includes(required), `NOTICE 缺少「${required}」`)
  }
})

test('B5-1 逐文件 sha256 与字节数相等（漂移 = 归档失真，必须红）', () => {
  const fresh = buildManifest(VENDOR)
  assert.deepEqual(
    manifest.files,
    fresh.files,
    'manifest.json 与盘上内容不一致 —— 若确实要更新归档请跑 `node scripts/gen-vendor-manifest.mjs`；'
    + '但 vendor 是只读的：内容变了先问「为什么上游文本会被改」',
  )
  assert.deepEqual(manifest.counts, fresh.counts)
  assert.deepEqual(manifest.perSkill, fresh.perSkill)
})

test('B5-1 只归档知识：vendor 里没有运行时（scripts 目录 + 非 Markdown 扩展名）', () => {
  /** 归档自身的元数据文件（不是上游内容），不算「混进运行时」。 */
  const SELF_FILES = new Set(['LICENSE', 'NOTICE', 'manifest.json'])
  const offenders = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        // 只禁可执行的 scripts/ 目录；assets/ 下的设计规格 Markdown 是知识，
        // 按扩展名判，不按目录名判（判错维度会把规格文档连坐，见 CV-501）。
        if (entry.name === 'scripts') offenders.push(`${entry.name}/ 目录`)
        walk(full)
        continue
      }
      if (SELF_FILES.has(entry.name)) continue
      if (!ALLOWED_EXT.some(ext => entry.name.endsWith(ext))) offenders.push(entry.name)
    }
  }
  walk(VENDOR)
  assert.deepEqual(
    offenders,
    [],
    `vendor 里混进了非 Markdown 文件（上游运行时不是知识，本仓从不执行它）：\n${offenders.join('\n')}`,
  )
})

test('B5-1 清单覆盖：盘上每个内容文件都被登记，且清单里没有幽灵条目', () => {
  const onDisk = listVendorFiles(VENDOR)
  const inManifest = manifest.files.map(f => f.path)
  assert.deepEqual(onDisk, inManifest, '盘上与清单的文件集合不一致')
  assert.equal(new Set(inManifest).size, inManifest.length, '清单里有重复路径')

  // 每个 skill 必须有 SKILL.md。
  // 注意**不能**断言「每个 skill 都有 references/」：上游 `figma` 就只有 `SKILL.md` + `scripts/`
  // （已对上游 checkout 核对），它的分册压根不存在。硬写「≥2 个文件」会把上游事实判成复制漏项。
  let withReferences = 0
  for (const skill of manifest.perSkill) {
    assert.ok(onDisk.includes(`${skill.name}/SKILL.md`), `${skill.name} 缺 SKILL.md`)
    const hasRefs = onDisk.some(p => p.startsWith(`${skill.name}/references/`) || p.includes(`/${skill.name}/references/`))
    if (hasRefs) withReferences += 1
    else assert.equal(skill.files, 1, `${skill.name} 没有 references 却登记了 ${String(skill.files)} 个文件`)
  }
  assert.ok(withReferences >= 7, `只有 ${String(withReferences)} 个 skill 带分册 —— references 的递归复制很可能断了`)

  const total = manifest.files.reduce((sum, f) => sum + statSync(join(VENDOR, f.path)).size, 0)
  assert.equal(total, manifest.counts.bytes)
})
