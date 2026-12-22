import type { NavigateFunction } from 'react-router-dom'

import { requestComposerFocus, requestComposerInsert } from '@/app/chat/composer/focus'
import { isNewChatRoute, NEW_CHAT_ROUTE } from '@/app/routes'
import { $newChatProfile } from '@/store/profile'

// Leaving a session for the new-chat route resets the composer draft in a
// follow-up effect; inserting before that would be wiped, so wait it out.
const ROUTE_SETTLE_MS = 250

export interface ChatNavigation {
  navigate: NavigateFunction
  pathname: string
}

/** Open a new chat in the direction's profile with the composer prefilled. Not auto-sent, so the text can be adjusted. */
export function startChatWith(text: string, profile: string, { navigate, pathname }: ChatNavigation) {
  $newChatProfile.set(profile)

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
