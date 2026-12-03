/**
 * T-37 判据：**移植署名 grep 可查**（CV-500）。
 *
 * ## 为什么要有这条
 *
 * 移植代码不带署名，半年后没人说得清「这段为什么长这样」「上游改了我们跟不跟」。
 * 更麻烦的是许可证：HyperFrames 与 rea-video 都是 Apache-2.0，署名是使用条件之一，
 * 不是礼貌。判据原文就一句「署名 grep 可查」，这里把它落成三条硬字段。
 *
 * ## 两类上游，两种形态
 *
 * 1. **HyperFrames**（`heygen-com/hyperframes`）：有具体文件级移植 ⇒ 必须写
 *    上游路径 + 上游 commit，否则对不上账（上游一升级就分不清哪些还是原样）。
 * 2. **rea-video**（`JuneYaooo/rea-video`）：只吸收算法思想、不 vendor 代码 ⇒
 *    写清来源文件名与「不 vendor」即可，没有文件级 commit 可对。
 *
 * ⚠️ 清单是**手维护**的：新增移植文件时把路径加进来，忘写署名就会红。这正是要它的原因。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** 文件级移植：头注必须含许可证、上游路径、上游 commit 三项。 */
const HYPERFRAMES_FILES = [
  'src/web-native/encoder-probe.ts',
  'src/web-native/bindings.ts',
  'src/web-native/shell-page.ts',
  'src/web-native/rules/nondeterministic.ts',
  'src/web-native/render-seek.ts',
  'src/web-native/snapshot-review.ts',
  'src/ffmpeg-run.ts',
]

/** 算法思想吸收：写清来源文件与「不 vendor 代码」即可。 */
const REA_VIDEO_FILES = [
  'src/shot-detect.ts',
  'src/plan-generation-units.ts',
]

function headOf(relativePath) {
  const source = readFileSync(join(ROOT, relativePath), 'utf8')
  // 只看文件头 40 行：署名必须在最前面，藏在第 300 行等于没有。
  return source.split('\n').slice(0, 40).join('\n')
}

test('T-37 文件级移植：许可证 + 上游路径 + 上游 commit 三项齐全', () => {
  for (const file of HYPERFRAMES_FILES) {
    const head = headOf(file)
    assert.match(head, /Apache-2\.0/u, `${file} 缺许可证声明`)
    assert.match(head, /上游路径/u, `${file} 缺上游路径（升级时对不上账）`)
    assert.match(head, /上游 commit/u, `${file} 缺上游 commit`)
    assert.match(head, /hyperframes/u, `${file} 缺上游仓库地址`)
  }
})

test('T-37 算法吸收：许可证 + 来源文件 + 「不 vendor」三项齐全', () => {
  for (const file of REA_VIDEO_FILES) {
    const head = headOf(file)
    assert.match(head, /Apache-2\.0/u, `${file} 缺许可证声明`)
    assert.match(head, /移植自/u, `${file} 缺来源说明`)
    assert.match(head, /不 vendor|不引入/u, `${file} 必须写明没有 vendor 上游代码（否则按文件级移植对待）`)
  }
})

test('T-37 清单本身可信：路径都存在（改名/删除后要同步清单）', () => {
  for (const file of [...HYPERFRAMES_FILES, ...REA_VIDEO_FILES]) {
    assert.doesNotThrow(() => readFileSync(join(ROOT, file), 'utf8'), `${file} 不在仓库里，清单已过期`)
  }
})
