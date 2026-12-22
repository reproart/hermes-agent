import { atom } from 'nanostores'

import type { CardDraft } from '@/lib/card-drafts'

/** The card being made from an answer, a feed item or a note; the dialog is open while it is set. */
export const $newCard = atom<null | (CardDraft & { profile: string })>(null)

export const beginNewCard = (profile: string, draft: CardDraft) => $newCard.set({ ...draft, profile })

export const closeNewCard = () => $newCard.set(null)
