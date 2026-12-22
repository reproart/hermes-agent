import type { NavigateFunction } from 'react-router-dom'

import { requestComposerFocus, requestComposerInsert } from '@/app/chat/composer/focus'
import { isNewChatRoute, NEW_CHAT_ROUTE } from '@/app/routes'
import type { FeedItem } from '@/lib/feeds'
import { itemMarkdown } from '@/lib/feeds'
import { $newChatProfile } from '@/store/profile'

// Same wait as openCardChat: leaving a session for the new-chat route resets the composer draft in a
// follow-up effect, so an insert made before it would be wiped.
const ROUTE_SETTLE_MS = 250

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
export function askAboutFeedItem(
  item: FeedItem,
  profile: string,
  question: string,
  { navigate, pathname }: { navigate: NavigateFunction; pathname: string }
) {
  $newChatProfile.set(profile)

  const insert = () => {
    requestComposerInsert(feedItemPrompt(item, question), { mode: 'block' })
    requestComposerFocus()
  }

  if (isNewChatRoute(pathname)) {
    insert()
  } else {
    navigate(NEW_CHAT_ROUTE)
    window.setTimeout(insert, ROUTE_SETTLE_MS)
  }
}
