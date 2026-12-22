import { sessionRoute } from '@/app/routes'
import type { DirectionCard } from '@/lib/direction-cards'
import { beginCardChat, sessionExists, unlinkCardChat } from '@/store/direction'

import { type ChatNavigation, startChatWith } from './start-chat'

/**
 * A card has exactly one chat. Already started (and still there) → open it.
 * Otherwise (never started, or its chat was deleted) start a new
 * chat in the direction's profile with the composer prefilled from the card
 * (not auto-sent, so it can be adjusted); the session is bound to the card when
 * it is created.
 */
export async function openCardChat(
  card: DirectionCard,
  direction: string,
  navigation: ChatNavigation
) {
  if (card.chat_session_id) {
    if (await sessionExists(direction, card.chat_session_id)) {
      navigation.navigate(sessionRoute(card.chat_session_id))

      return
    }

    // The chat was deleted: drop the dead link and start over from the card
    // instead of landing on "session not found".
    void unlinkCardChat(direction, card)
  }

  startChatWith(beginCardChat(direction, card), direction, navigation)
}
