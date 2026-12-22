import type { FeedItem } from '@/lib/feeds'
import { itemMarkdown } from '@/lib/feeds'
import { $pendingCardChat } from '@/store/direction'

import { type ChatNavigation, startChatWith } from './start-chat'

/** Longest feed text put into the composer; the agent can fetch the link for the rest. */
export const MAX_ASK_CHARS = 6000

/** The first message of a chat about a feed item: the question, then the item (title, link, text). */
export function feedItemPrompt(item: FeedItem, question: string): string {
  const body = itemMarkdown(item)

  return `${question}\n\n${body.length > MAX_ASK_CHARS ? `${body.slice(0, MAX_ASK_CHARS).trimEnd()}\n…` : body}`
}

/**
 * Start a new chat in the direction's profile with the composer prefilled with a question about the
 * item. Not auto-sent, so the question can be changed first (like a card's chat).
 */
export function askAboutFeedItem(item: FeedItem, profile: string, question: string, navigation: ChatNavigation) {
  // A card chat that was prepared but never sent must not get bound to this one.
  $pendingCardChat.set(null)
  startChatWith(feedItemPrompt(item, question), profile, navigation)
}
