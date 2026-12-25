import { atom } from 'nanostores'

import { lookUpWeb } from '@/hermes'
import { toQuery } from '@/lib/lookup'
import type { WebHit } from '@/types/hermes'

export interface Lookup {
  busy: boolean
  error?: string
  /** Absent until the first answer */
  hits?: WebHit[]
  query: string
  /** No search provider is set up */
  setup?: boolean
}

/** The search beside the chat; null while it is closed. Kept here: coming back to the chat must not search again. */
export const $lookup = atom<Lookup | null>(null)

let latest = 0

export async function lookUp(words: string) {
  const query = toQuery(words)

  if (!query) {
    return
  }

  // A slow answer to earlier words must not replace a later one.
  const mine = ++latest
  let found: Partial<Lookup>

  $lookup.set({ busy: true, query })

  try {
    found = { hits: (await lookUpWeb(query)).results }
  } catch (err) {
    const text = String(err)

    found = {
      error: text.match(/"message"\s*:\s*"((?:[^"\\]|\\.)*)"/)?.[1] ?? text,
      setup: /"code"\s*:\s*"setup"/.test(text)
    }
  }

  if (mine === latest) {
    $lookup.set({ busy: false, query, ...found })
  }
}

export function closeLookup() {
  latest++
  $lookup.set(null)
}
