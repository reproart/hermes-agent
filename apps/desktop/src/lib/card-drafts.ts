/** What a new card starts with when it is made from something else: an answer, a feed item, a note. */

import type { FeedItem } from '@/lib/feeds'
import { plainTitle } from '@/lib/note-slug'

export interface CardDraft {
  body: string
  /** 'YYYY-MM-DD' */
  due?: string
  title: string
}

/** Longest text copied into a card; the `cards` tool shows the agent the same amount. */
export const MAX_CARD_BODY = 8000
/** A feed item or a note stays where it is: the card holds its address and the beginning. */
const MAX_EXCERPT = 1500

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}\n…` : text)

const MAX_CAPTURED_TITLE = 160

const clipTitle = (title: string) => `${title.slice(0, MAX_CAPTURED_TITLE).trimEnd()}…`

const joinParts = (...parts: string[]) => parts.filter(Boolean).join('\n\n')

export function answerCardDraft(markdown: string): CardDraft {
  const text = markdown.trim()
  const title = plainTitle(text)

  // A one-line answer is the title; repeating it as the description says nothing.
  return { body: text.includes('\n') || title.endsWith('…') ? clip(text, MAX_CARD_BODY) : '', title }
}

/** A thought typed by hand: the first line is the title as written, the rest is the description. */
export function captureCardDraft(text: string): CardDraft {
  const [first = '', ...rest] = text.trim().split('\n')
  const title = first.trim()

  return title.length > MAX_CAPTURED_TITLE
    ? { body: clip(text.trim(), MAX_CARD_BODY), title: clipTitle(title) }
    : { body: clip(rest.join('\n').trim(), MAX_CARD_BODY), title }
}

export function feedCardDraft(item: FeedItem): CardDraft {
  return {
    body: joinParts(item.url, item.feed_title, clip((item.summary || item.content || '').trim(), MAX_EXCERPT)),
    title: item.title.trim()
  }
}

/** `path` lets the agent open the whole note with its file tools. */
export function noteCardDraft(file: { name: string; path: string }, text: string): CardDraft {
  return {
    body: joinParts(file.path, clip(text.trim(), MAX_EXCERPT)),
    title: plainTitle(text) || file.name.replace(/\.[^.]+$/, '')
  }
}
