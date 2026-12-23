import { describe, expect, it } from 'vitest'

import { type ChatMessagePart, foldCheckedDraft, toChatMessages } from './chat-messages'

const text = (value: string) => ({ text: value, type: 'text' }) as ChatMessagePart

const tool = (toolName: string, result?: unknown) =>
  ({ args: {}, argsText: '', result, toolCallId: toolName, toolName, type: 'tool-call' }) as unknown as ChatMessagePart

describe('foldCheckedDraft', () => {
  it('moves only the draft into the card of the check', () => {
    const parts = foldCheckedDraft([
      text('Let me look.'),
      tool('read_file', {}),
      text('Draft'),
      tool('second_pass', { report: 'fine' }),
      text('Final')
    ])

    expect(parts.map(part => (part.type === 'text' ? part.text : part.type))).toEqual([
      'Let me look.',
      'tool-call',
      'tool-call',
      'Final'
    ])
    expect(parts[2]).toMatchObject({ args: { draft: 'Draft' }, toolName: 'second_pass' })
    expect(foldCheckedDraft(parts)).toEqual(parts)
  })

  it('leaves the draft while the check runs and when it failed', () => {
    for (const result of [undefined, { error: 'Stopped.' }]) {
      const parts = [text('Draft'), tool('second_pass', result)]
      expect(foldCheckedDraft(parts)).toBe(parts)
    }
  })

  it('looks the same when the chat is opened again', () => {
    const [, answer] = toChatMessages([
      { content: 'Q', role: 'user', timestamp: 1 },
      {
        content: 'Draft',
        role: 'assistant',
        timestamp: 2,
        tool_calls: [{ function: { arguments: '{}', name: 'second_pass' }, id: 'c1' }]
      },
      { content: '{"report":"fine"}', role: 'tool', timestamp: 3, tool_call_id: 'c1', tool_name: 'second_pass' },
      { content: 'Final', role: 'assistant', timestamp: 4 }
    ] as never)

    expect(answer.parts).toMatchObject([{ args: { draft: 'Draft' }, type: 'tool-call' }, { text: 'Final', type: 'text' }])
  })
})
