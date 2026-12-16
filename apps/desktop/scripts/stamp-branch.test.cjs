const assert = require('node:assert/strict')
const test = require('node:test')

const { ciBranch } = require('./stamp-branch.cjs')

const event = branch => () => JSON.stringify({ repository: { default_branch: branch } })

test('a branch build records its own branch', () => {
  assert.equal(ciBranch({ GITHUB_REF_NAME: 'feature/x', GITHUB_REF_TYPE: 'branch' }), 'feature/x')
  assert.equal(ciBranch({ GITHUB_HEAD_REF: 'topic' }), 'topic')
  assert.equal(ciBranch({}), null)
})

test('a tag build records the default branch, never the tag name', () => {
  const env = { GITHUB_EVENT_PATH: '/x', GITHUB_REF_NAME: 'desktop-v0.15.4', GITHUB_REF_TYPE: 'tag' }

  assert.equal(ciBranch(env, event('trunk')), 'trunk')
  assert.equal(ciBranch({ ...env, GITHUB_EVENT_PATH: undefined }, () => { throw new Error('no event') }), 'main')
  assert.equal(ciBranch(env, () => '{}'), 'main')
  assert.equal(ciBranch(env, () => 'not json'), 'main')
})
