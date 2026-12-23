import { TRANSLATIONS } from '@/i18n/catalog'
import type { Locale } from '@/i18n/types'

export interface ManualBlock {
  text: string
  title: string
}

export interface ManualSection {
  blocks: ManualBlock[]
  title: string
}

/** Where a button's name is looked up first: the same word may be called differently elsewhere. */
const FIRST = ['commandCenter.nav.', 'settings.nav.', 'settings.sections.', 'sidebar.nav.', 'shell.statusbar.', 'composer.']

function labels(locale: Locale): Map<string, string> {
  const found: { from: string; path: string; to: string }[] = []

  const walk = (from: unknown, to: unknown, path: string) => {
    if (typeof from === 'string' && typeof to === 'string') {
      found.push({ from, path, to })
    } else if (from && to && typeof from === 'object' && typeof to === 'object') {
      for (const [key, value] of Object.entries(from)) {
        walk(value, (to as Record<string, unknown>)[key], path ? `${path}.${key}` : key)
      }
    }
  }

  walk(TRANSLATIONS.ru, TRANSLATIONS[locale], '')

  const rank = (path: string) => {
    const index = FIRST.findIndex(prefix => path.startsWith(prefix))

    return index < 0 ? FIRST.length : index
  }

  const result = new Map<string, string>()

  for (const { from, to } of found.sort((a, b) => rank(a.path) - rank(b.path))) {
    if (!result.has(from)) {
      result.set(from, to)
    }
  }

  return result
}

const BOLD = /\*\*([^*\n]+)\*\*/g

/** The manual is written with the Russian names of buttons; in another interface it shows the names seen there. */
export function withLabelsOf(text: string, locale: Locale): string {
  if (locale === 'ru') {
    return text
  }

  const known = labels(locale)

  return text.replace(BOLD, (whole, name: string) => {
    const steps = name.split(' → ').map(step => known.get(step))

    return steps.every(Boolean) ? `**${steps.join(' → ')}**` : whole
  })
}

/** Paths to a place in the app, written `**A → B**`, whose parts are not names in the app. */
export function unknownPlaces(text: string): string[] {
  const known = labels('ru')

  return [...text.matchAll(BOLD)]
    .map(match => match[1])
    .filter(name => name.includes(' → ') && name.split(' → ').some(step => !known.has(step)))
}

/** `##` are sections, `###` the blocks in them; what stands before the first `###` is a block without a title. */
export function parseManual(text: string): ManualSection[] {
  return text
    .split(/^## /m)
    .slice(1)
    .map(section => {
      const [title, ...rest] = section.split('\n')

      const blocks = rest
        .join('\n')
        .split(/^(?=### )/m)
        .map(block => ({ text: block.trim(), title: /^### (.+)/.exec(block)?.[1] ?? '' }))
        .filter(block => block.text)

      return { blocks, title: title.trim() }
    })
}

/** The blocks that have all the words, or their beginnings. */
export function searchManual(sections: ManualSection[], query: string): ManualSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)

  return sections
    .map(section => ({
      ...section,
      blocks: section.blocks.filter(block => {
        const text = `${section.title}\n${block.text}`.toLowerCase()

        return words.every(word => text.includes(word))
      })
    }))
    .filter(section => section.blocks.length)
}
