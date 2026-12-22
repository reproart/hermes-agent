import { describe, expect, it } from 'vitest'

import { answerCardDraft, feedCardDraft, MAX_CARD_BODY, noteCardDraft } from './card-drafts'

describe('answerCardDraft', () => {
  it('takes the title from the heading, without markup, and keeps the answer as the description', () => {
    const text = 'Вот что получилось:\n\n## **План** запуска:\n\n- шаг'

    expect(answerCardDraft(text)).toEqual({ body: text, title: 'План запуска' })
  })

  it('does not repeat a one-line answer', () => {
    expect(answerCardDraft('Call the bank')).toEqual({ body: '', title: 'Call the bank' })
  })

  it('keeps the whole text when the title had to be cut, and bounds a huge one', () => {
    const draft = answerCardDraft('word '.repeat(60))

    expect(draft.title.length).toBeLessThanOrEqual(121)
    expect(draft.body).toBe('word '.repeat(60).trim())
    expect(answerCardDraft(`a\n${'x'.repeat(20_000)}`).body.length).toBeLessThanOrEqual(MAX_CARD_BODY + 2)
  })
})

it('a feed card carries the link and the source', () => {
  const draft = feedCardDraft({
    author: '',
    feed_id: 1,
    feed_title: 'Blog',
    group_name: '',
    id: 7,
    published: 0,
    read: true,
    summary: 'Short',
    title: ' New release ',
    url: 'https://ex.com/7'
  })

  expect(draft).toEqual({ body: 'https://ex.com/7\n\nBlog\n\nShort', title: 'New release' })
})

it('a note card points at the file and falls back to its name', () => {
  const file = { name: 'plan.v2.md', path: '/notes/plan.v2.md' }

  expect(noteCardDraft(file, '# Launch\n\ntext')).toEqual({
    body: '/notes/plan.v2.md\n\n# Launch\n\ntext',
    title: 'Launch'
  })
  expect(noteCardDraft(file, '')).toEqual({ body: '/notes/plan.v2.md', title: 'plan.v2' })
})
