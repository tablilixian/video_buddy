/**
 * 「不要 cd 进 web-native 子目录」守卫（2026-12-15，session-3db418cc 真机）。
 *
 * 真机 `cd "<项目>/web-native" && ls/mv` 在持久 bash 里两条都 120s 超时；同会话相对
 * 路径 `ls -1 web-native` / `mv web-native/...` 0 秒完成。守卫只拦创作会话的 `cd … web-native`。
 */
import assert from 'node:assert/strict'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const { cdTargetsOf, judgeWebNativeCd, WORKDIR_CD_REJECT_TEXT } = await import(resolve(HERE, '../lib/workdir-cd-policy.js'))

test('拒收：创作会话 cd 进绝对/相对 web-native 子目录', () => {
  const creation = { creationSession: true }
  for (const command of [
    'cd "/Users/wl/Desktop/job/VideoOut/new5/projects/帮我制作一段科普视频，为什么水结冰以后， 3/web-native" && ls -la && for d in s1-sh1 s1-sh2 s1-sh3; do echo "== $d"; ls $d; done',
    'cd "/Users/wl/Desktop/job/VideoOut/new5/projects/帮我制作一段科普视频，为什么水结冰以后， 3/web-native" && mv s1-sh1 S1-Sh1 && ls',
    'cd web-native && mv s1-sh1 S1-Sh1',
    'cd ./web-native/ && ls',
    'pwd; cd web-native; ls',
  ]) {
    const verdict = judgeWebNativeCd('bash', { command }, creation)
    assert.equal(verdict.block, true, `应拒收：${command}`)
    assert.equal(verdict.reason, WORKDIR_CD_REJECT_TEXT)
  }
})

test('放行：相对路径 ls/mv、其它 cd、非创作会话', () => {
  for (const command of [
    'ls -1 web-native',
    'mv web-native/s1-sh1 web-native/S1-Sh1',
    'ls -la web-native/S1-Sh1',
    'cd /tmp && ls',
    'cd canvas-studio/skills/canvas-studio-creation && ls',
  ]) {
    assert.equal(judgeWebNativeCd('bash', { command }, { creationSession: true }).block, false, `应放行：${command}`)
  }
  const absoluteCd = 'cd "/Users/wl/x/web-native" && ls'
  assert.equal(judgeWebNativeCd('bash', { command: absoluteCd }, { creationSession: false }).block, false, '非创作会话不拦')
  assert.equal(judgeWebNativeCd('read', { file_path: '/x/web-native/index.html' }, { creationSession: true }).block, false, '非 shell 工具不拦')
})

test('cdTargetsOf 解析：带空格引号路径、单引号、多段命令', () => {
  assert.deepEqual(
    cdTargetsOf('cd "/a/b c/web-native" && ls; cd \'/x/y/web-native\' && pwd'),
    ['/a/b c/web-native', '/x/y/web-native'],
  )
  assert.deepEqual(cdTargetsOf('cd web-native && ls'), ['web-native'])
})
