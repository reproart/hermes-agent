import { describe, expect, it } from 'vitest'

import { isTopicFilter, NEW_RULE, parseTopics, ruleReady } from './mqtt'

describe('mqtt rules', () => {
  it('accepts wildcards only as whole levels', () => {
    for (const ok of ['a', 'a/b', '+', '#', 'a/+/c', 'a/#', '+/b/#', '/a']) {
      expect(isTopicFilter(ok), ok).toBe(true)
    }

    for (const bad of ['', '  ', 'a+', 'a/b#', '#/a', 'a/#/b']) {
      expect(isTopicFilter(bad), bad).toBe(false)
    }
  })

  it('needs what its own action uses', () => {
    const rule = { ...NEW_RULE, topic: 'a' }

    expect(ruleReady(rule)).toBe(false)
    expect(ruleReady({ ...rule, text: 'x' })).toBe(false)
    expect(ruleReady({ ...rule, prompt: 'x' })).toBe(true)
    expect(ruleReady({ ...rule, action: 'message', text: 'x' })).toBe(true)
  })

  it('needs one exact topic to publish the result to', () => {
    const rule = { ...NEW_RULE, prompt: 'x', topic: 'a' }

    expect(ruleReady({ ...rule, deliver: 'mqtt:' })).toBe(false)
    expect(ruleReady({ ...rule, deliver: 'mqtt:b/+' })).toBe(false)
    expect(ruleReady({ ...rule, deliver: 'mqtt:b/set' })).toBe(true)
  })

  it('reads topics one per line', () => {
    expect(parseTopics(' a/b \n\n c/# ')).toEqual(['a/b', 'c/#'])
  })
})
