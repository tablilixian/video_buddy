/**
 * `scripts/seed-voice-library.mjs` 的隔离测试。
 *
 * 只碰临时目录：造一份带 `TEST-*` 旧音色的最小资产库 + 一条模板，跑两次脚本，
 * 守四件事：
 *  - 旧 `TEST-*` 条目被移出索引并写墓碑，媒体不删、移到备份；
 *  - 模板落成 `音色模板 · …`，媒体与 contentHash 正确；
 *  - 重复执行幂等：第二次 created=0 / updated=1 / id 不变；
 *  - 非 voice 分类和用户自己的 voice 条目不受影响。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const ROOT = resolve(import.meta.dirname, '..')
const SCRIPT = join(ROOT, 'scripts', 'seed-voice-library.mjs')

function runSeed(library, source) {
  const stdout = execFileSync(process.execPath, [
    SCRIPT,
    '--library', library,
    '--source', source,
    '--json',
  ], { encoding: 'utf8' })
  return JSON.parse(stdout)
}

test('seed-voice-library：替换 TEST- 旧音色、写墓碑、可重复执行', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seed-voice-library-'))
  try {
    const library = join(dir, 'asset-root')
    const source = join(dir, 'templates')
    const oldId = '00000000-0000-4000-8000-000000000001'
    const userVoiceId = '00000000-0000-4000-8000-000000000002'
    const characterId = '00000000-0000-4000-8000-000000000003'

    mkdirSync(join(library, 'library', oldId), { recursive: true })
    writeFileSync(join(library, 'library', oldId, 'm_0.mp3'), 'old-audio')
    writeFileSync(join(library, 'assets-library.json'), `${JSON.stringify({
      version: 1,
      assets: [
        {
          id: oldId,
          schema: 1,
          category: 'voice',
          name: 'TEST-zh-f-child-01-r1',
          aliases: [],
          description: '旧克隆测试',
          tags: ['克隆测试'],
          media: [{ file: 'm_0.mp3', kind: 'audio', contentHash: 'old' }],
          anchors: [],
          lockedPrompt: '',
          usage: [],
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: userVoiceId,
          schema: 1,
          category: 'voice',
          name: '我的音色',
          aliases: [],
          description: '用户自己建的',
          tags: [],
          media: [],
          anchors: [],
          lockedPrompt: '',
          usage: [],
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: characterId,
          schema: 1,
          category: 'character',
          name: '主角',
          aliases: [],
          description: '不是 voice',
          tags: [],
          media: [],
          anchors: [],
          lockedPrompt: '',
          usage: [],
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    }, null, 2)}\n`)

    mkdirSync(join(source, 'zh'), { recursive: true })
    const audio = Buffer.from('curated-audio')
    writeFileSync(join(source, 'zh', 'zh-f-young-01.wav'), audio)
    writeFileSync(join(source, 'manifest.csv'), [
      'file,lang,gender,genderCn,age,ageCn,durationSec,source,license,sourceId,note',
      'zh/zh-f-young-01.wav,zh,female,女,young,青年,6.2,Common Voice 22.0,CC0-1.0,abc,',
    ].join('\n'))

    const first = runSeed(library, source)
    assert.equal(first.created.length, 1)
    assert.equal(first.updated.length, 0)
    assert.equal(first.removedCount, 1)
    assert.deepEqual(first.removedIds, [oldId])

    const document = JSON.parse(readFileSync(join(library, 'assets-library.json'), 'utf8'))
    assert.equal(document.assets.length, 3, '旧 TEST 条目删除，新增模板，用户条目与角色保留')
    assert.ok(document.deleted.includes(oldId), '旧条目必须写墓碑')
    assert.ok(document.assets.some((asset) => asset.id === userVoiceId))
    assert.ok(document.assets.some((asset) => asset.id === characterId))
    const seeded = document.assets.find((asset) => asset.name === '音色模板 · zh-f-young-01')
    assert.ok(seeded, '模板条目必须落库')
    assert.equal(seeded.category, 'voice')
    assert.equal(seeded.tags[1], 'zh')
    assert.equal(seeded.media[0].file, 'm_0.wav')
    assert.equal(
      seeded.media[0].contentHash,
      createHash('sha256').update(audio).digest('hex'),
    )
    assert.ok(existsSync(join(library, 'library', seeded.id, 'm_0.wav')))
    assert.ok(existsSync(join(first.backupMedia, oldId, 'm_0.mp3')), '旧媒体移到备份而不是删除')
    assert.ok(existsSync(first.backupDocument), '索引先备份')

    const second = runSeed(library, source)
    assert.equal(second.created.length, 0)
    assert.equal(second.updated.length, 1)
    assert.equal(second.removedCount, 0)
    const after = JSON.parse(readFileSync(join(library, 'assets-library.json'), 'utf8'))
    const reseeded = after.assets.find((asset) => asset.name === '音色模板 · zh-f-young-01')
    assert.equal(reseeded.id, seeded.id, '重复执行不得换 id，项目里的 lib:<id> 不能断')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
