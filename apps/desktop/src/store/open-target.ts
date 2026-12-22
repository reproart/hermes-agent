import { atom } from 'nanostores'

import type { FeedItem } from '@/lib/feeds'

/**
 * What a page should show as soon as it opens (set by the search page, taken once by the page).
 * `direction` is the profile slug the thing belongs to.
 */

export const $cardToOpen = atom<null | { direction: string; id: string }>(null)
export const $noteToOpen = atom<null | { direction: string; file: string; path: string }>(null)
export const $feedItemToOpen = atom<null | { direction: string; item: FeedItem }>(null)
