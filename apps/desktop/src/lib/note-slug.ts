/**
 * A Latin file name for a note made from an answer: the first heading (or first line) of the text,
 * transliterated and slugified. Free, instant and offline; the same text always gives the same name.
 */

export const MAX_STEM_LENGTH = 60

const CYRILLIC: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'e',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
  // Ukrainian / Belarusian / Serbian extras
  і: 'i',
  ї: 'yi',
  є: 'ye',
  ґ: 'g',
  ў: 'u',
  ј: 'j',
  љ: 'lj',
  њ: 'nj',
  ђ: 'dj',
  ћ: 'c',
  џ: 'dz'
}

export function transliterate(text: string): string {
  let out = ''

  for (const char of text.toLowerCase()) {
    out += CYRILLIC[char] ?? char
  }

  // Latin letters with diacritics (é, ü, ñ…) lose the mark; everything else non-ASCII is dropped later.
  return out.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
}

/** The text a title is taken from: the first heading in the opening lines, else the first real line. */
export function titleSource(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  let fenced = false
  let firstLine = ''

  for (const raw of lines.slice(0, 40)) {
    const line = raw.trim()

    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced

      continue
    }

    if (fenced || !line || /^[-*_=]{3,}$/.test(line) || /^\|?[\s:|-]+\|?$/.test(line)) {
      continue
    }

    if (/^#{1,6}\s+\S/.test(line)) {
      return line.replace(/^#{1,6}\s+/, '')
    }

    firstLine ||= line
  }

  return firstLine
}

function stripMarkdown(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // [text](url) -> text
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^(\s*(?:[-*+]|\d+[.)])\s+|>\s*)+/, '') // list marker / quote
    .replace(/[`*_~]/g, '')
}

/** A readable one-line title from Markdown: its first heading or line, without markup, cut at a word. '' if there is none. */
export function plainTitle(markdown: string, max = 120): string {
  const text = stripMarkdown(titleSource(markdown))
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s:]+$/, '')

  if (text.length <= max) {
    return text
  }

  const cut = text.slice(0, max)
  const boundary = cut.lastIndexOf(' ')

  return `${(boundary >= max * 0.5 ? cut.slice(0, boundary) : cut).trimEnd()}…`
}

function pad(n: number) {
  return String(n).padStart(2, '0')
}

/** `note-20261222-1530`, used when the text gives no usable name. */
export const fallbackStem = (now: Date) =>
  `note-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`

/** The file name (without extension) for a note holding `markdown`: lowercase Latin, hyphen-separated. */
export function noteFileStem(markdown: string, now: Date = new Date()): string {
  const slug = transliterate(stripMarkdown(titleSource(markdown)).slice(0, 120))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

  if (!slug) {
    return fallbackStem(now)
  }

  if (slug.length <= MAX_STEM_LENGTH) {
    return slug
  }

  // Cut at a word boundary when there is one near the end, so the name does not end mid-word.
  const cut = slug.slice(0, MAX_STEM_LENGTH)
  const boundary = cut.lastIndexOf('-')

  return (boundary >= MAX_STEM_LENGTH * 0.5 ? cut.slice(0, boundary) : cut).replace(/-+$/g, '')
}
