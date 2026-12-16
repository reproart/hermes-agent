import type { NavigateFunction } from 'react-router-dom'

import { requestComposerFocus, requestComposerInsert } from '@/app/chat/composer/focus'
import { isNewChatRoute, NEW_CHAT_ROUTE, sessionRoute } from '@/app/routes'
import type { DirectionCard } from '@/lib/direction-cards'
import { beginCardChat } from '@/store/direction'
import { $newChatProfile } from '@/store/profile'

// Leaving a session for the new-chat route resets the composer draft in a
// follow-up effect; inserting before that would be wiped, so wait it out.
const ROUTE_SETTLE_MS = 250

/**
 * A card has exactly one chat. Already started → open it. Otherwise start a new
 * chat in the direction's profile with the composer prefilled from the card
 * (not auto-sent, so it can be adjusted); the session is bound to the card when
 * it is created.
 */
export function openCardChat(
  card: DirectionCard,
  direction: string,
  { navigate, pathname }: { navigate: NavigateFunction; pathname: string }
) {
  if (card.chat_session_id) {
    navigate(sessionRoute(card.chat_session_id))

    return
  }

  const text = beginCardChat(direction, card)

  $newChatProfile.set(direction)

  const insert = () => {
    requestComposerInsert(text, { mode: 'block' })
    requestComposerFocus()
  }

  if (isNewChatRoute(pathname)) {
    insert()
  } else {
    navigate(NEW_CHAT_ROUTE)
    window.setTimeout(insert, ROUTE_SETTLE_MS)
  }
}
