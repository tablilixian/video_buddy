import assert from 'node:assert/strict'
import { test } from 'node:test'
import { describeRemoteIdentity, sameRemoteIdentity } from './upstream-origin.mjs'

test('collapses transport forms of the same repository', () => {
  assert.equal(
    sameRemoteIdentity('https://github.com/deepseek-ai/deepseek-harness.git', 'git@github.com:deepseek-ai/deepseek-harness.git'),
    true,
  )
  assert.equal(
    sameRemoteIdentity('https://github.com/deepseek-ai/deepseek-harness', 'ssh://git@github.com/deepseek-ai/deepseek-harness.git'),
    true,
  )
  assert.equal(
    sameRemoteIdentity('http://github.com/deepseek-ai/deepseek-harness.git', 'git@github.com:deepseek-ai/deepseek-harness.git'),
    true,
  )
})

test('keeps a different repository different', () => {
  assert.equal(
    sameRemoteIdentity('git@github.com:tablilixian/deepseek-harness.git', 'https://github.com/deepseek-ai/deepseek-harness.git'),
    false,
  )
  assert.equal(
    sameRemoteIdentity('git@gitlab.com:deepseek-ai/deepseek-harness.git', 'https://github.com/deepseek-ai/deepseek-harness.git'),
    false,
  )
  assert.equal(
    sameRemoteIdentity('https://github.com/deepseek-ai/other-harness.git', 'https://github.com/deepseek-ai/deepseek-harness.git'),
    false,
  )
})

test('rejects missing or unreadable remotes', () => {
  assert.equal(describeRemoteIdentity(''), null)
  assert.equal(describeRemoteIdentity('   '), null)
  assert.equal(describeRemoteIdentity(undefined), null)
  assert.equal(sameRemoteIdentity('', 'https://github.com/deepseek-ai/deepseek-harness.git'), false)
})

test('keeps the recorded upstream identity stable', () => {
  assert.equal(
    describeRemoteIdentity('https://github.com/deepseek-ai/deepseek-harness.git'),
    'github.com/deepseek-ai/deepseek-harness',
  )
})
