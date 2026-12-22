/**
 * 2026-12-22：左栏项目管理菜单守卫。
 *
 * 需求：隐藏「项目」页签与「查看全部项目」；每条项目 hover 出「⋯」，菜单只留
 * 打开所在文件夹 / 重命名 / 删除（分组暂时不需要）；无本地文件夹时入口置灰并提示。
 * 直连 Host tsc 产物 lib/projects.js。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectRegistry } from '../lib/projects.js'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const tick = () => new Promise((resolve) => setTimeout(resolve, 12))

test('左栏：「项目」页签与「查看全部项目」入口隐藏（保留代码，可去 hidden 恢复）', () => {
  const frame = read('../src/client/StudioFrame.tsx')
  const list = read('../src/client/ProjectList.tsx')
  const styles = read('../src/client/styles.ts')

  assert.match(
    frame,
    /<button\s+type="button"\s+className="csRailMenuItem"[\s\S]{0,220}?hidden[\s\S]{0,220}?setProjectCenterOpen\(true\)/,
    '「项目」页签按钮必须带 hidden，且保留 ProjectCenter 入口代码',
  )
  assert.match(list, /className="csRecentAll"\s+hidden/, '「查看全部项目」按钮必须带 hidden')
  assert.match(styles, /\.csRecentAll\[hidden\]\s*\{\s*display:\s*none;/, '.csRecentAll 的 display:flex 会盖过 UA hidden，必须有显式隐藏规则')
})

test('最近项目：「⋯」不再被 display:none 收掉，改为 hover / 键盘焦点 / 菜单展开时出现', () => {
  const list = read('../src/client/ProjectList.tsx')
  const styles = read('../src/client/styles.ts')

  assert.doesNotMatch(styles, /\.csProjectListRecent \.csProjectRowActions\s*\{\s*display:\s*none/, '最近列表不得再整块藏掉行内动作')
  assert.match(styles, /\.csProjectListRecent \.csProjectItem:hover \.csProjectMenuBtn,[\s\S]{0,400}?opacity:\s*1;/, '悬停当前行必须显示「⋯」')
  assert.match(styles, /\.csProjectListRecent \.csProjectItem \.csProjectMenuBtn:focus-visible,[\s\S]{0,400}?opacity:\s*1;/, '键盘聚焦「⋯」必须可见（可达性）')
  assert.match(styles, /\.csProjectListRecent \.csProjectItem:focus-within \.csProjectMenuBtn\[aria-expanded='true'\]\s*\{\s*opacity:\s*1;/, '菜单展开时「⋯」保持可见')
  assert.match(styles, /\.csProjectListRecent \.csProjectItemActive \.csProjectMenuBtn\s*\{\s*opacity:\s*0;/, '最近列表的选中行不再常驻显示「⋯」')
  assert.match(list, /className="csProjectMenuBtn"[\s\S]{0,400}?aria-expanded=\{menuProjectId === project\.id\}/, '「⋯」必须带 aria-expanded 供展开态样式与可达性使用')
})

test('项目行菜单：只保留打开所在文件夹 / 重命名 / 删除，不再有分组入口', () => {
  const menu = read('../src/client/ProjectRowMenu.tsx')
  assert.match(menu, /t\('projectOpenFolder'\)/, '必须有「打开所在文件夹」')
  assert.match(menu, /t\('projectRename'\)/, '必须有「重命名」')
  assert.match(menu, /t\('projectDeleteConfirmButton'\)/, '必须有「删除」')
  assert.doesNotMatch(menu, /projectMoveToGroup|projectUngrouped|onMoveToGroup/, '分组移动入口暂时下线')
  assert.match(menu, /disabled=\{folderUnavailable !== null\}/, '无本地文件夹 / 环境不支持时入口必须置灰')
  assert.match(menu, /className="csMenuActionWrap" title=\{folderHint\}/, '置灰提示挂在外层包装（disabled button 的 title 在部分平台不出提示）')
})

test('ProjectList：菜单接线带上重命名与打开文件夹回调', () => {
  const list = read('../src/client/ProjectList.tsx')
  assert.match(list, /onRenameProject\(projectId: string, name: string\)/, '必须声明 onRenameProject 回调')
  assert.match(list, /onOpenProjectFolder\(project: StudioProject\): void/, '必须声明 onOpenProjectFolder 回调')
  assert.match(list, /onRename=\{startRename\}/, '菜单「重命名」必须切行内输入框')
  assert.match(list, /onOpenFolder=\{onOpenProjectFolder\}/, '菜单「打开所在文件夹」必须接到真实回调')
  assert.match(list, /className="csProjectRenameInput"/, '重命名必须是行内输入框（不另造弹窗）')
  assert.match(list, /project\.dirAvailable !== true/, '无本地文件夹判据必须读 Host 实测的 dirAvailable')
})

test('ProjectRegistry.renameProject：只改显示名与 updatedAt，目录不变；重名 / 空名拒绝', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-rename-'))
  try {
    const registry = new ProjectRegistry(root)
    const first = await registry.create('项目甲')
    const second = await registry.create('项目乙')
    await tick()

    const renamed = await registry.renameProject(first.id, '  项目丙  ')
    assert.equal(renamed.name, '项目丙', '名称要 trim 后落盘')
    assert.equal(renamed.dir, first.dir, '重命名不得改磁盘目录（会话 cwd / 工作区绑定依赖它）')
    assert.ok(Date.parse(renamed.updatedAt) > Date.parse(first.updatedAt), '重命名必须刷新 updatedAt')
    assert.equal((await stat(renamed.dir)).isDirectory(), true, '项目目录必须原样存在')

    await assert.rejects(() => registry.renameProject(second.id, '项目丙'), /项目名已存在/, '重名必须拒绝')
    await assert.rejects(() => registry.renameProject(second.id, '   '), /项目名不能为空/, '空名必须拒绝')
    await assert.rejects(() => registry.renameProject('missing-id', '新名字'), /CS-PROJ-001|不存在|未找到|missing-id/i, '不存在的项目必须报错')

    const same = await registry.renameProject(second.id, '项目乙')
    assert.equal(same.updatedAt, second.updatedAt, '同名重命名是无操作，不刷 updatedAt')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
