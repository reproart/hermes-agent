/** Pure helpers of the reader (components/reader.tsx). After the reading mode of Rebox (github.com/reproart/rebox). */

export const READER_SIZES = [14, 15, 16, 17, 18, 20, 22, 24, 28] as const

/** One step up or down from `current`, which need not be one of the sizes. */
export function stepSize(current: number, direction: -1 | 1): number {
  const next =
    direction === 1 ? READER_SIZES.find(size => size > current) : READER_SIZES.findLast(size => size < current)

  return next ?? (direction === 1 ? READER_SIZES[READER_SIZES.length - 1] : READER_SIZES[0])
}

/** The text without a YAML header, and how many lines that header took. */
export function withoutHeader(text: string): { body: string; skipped: number } {
  const lines = text.split('\n')
  const end = lines[0]?.trimEnd() === '---' ? lines.findIndex((line, n) => n > 0 && line.trimEnd() === '---') : -1

  // A rule at the very top is not a header: what follows it up to the next rule would be the author's text.
  if (end < 1 || !lines.slice(1, end).every(line => !line.trim() || /^(\s+|- |#|[\w-]+\s*:)/.test(line))) {
    return { body: text, skipped: 0 }
  }

  return { body: lines.slice(end + 1).join('\n'), skipped: end + 1 }
}

/** Where `query` stands in the drawn text; the case of letters does not matter. */
export function findInText(root: Node, query: string): Range[] {
  const needle = query.trim().toLocaleLowerCase()
  const ranges: Range[] = []

  if (!needle) {
    return ranges
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)

  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.nodeValue ?? '').toLocaleLowerCase()

    // A letter that changes its length in lower case would shift the places. KaTeX draws each formula twice.
    if (text.length !== node.nodeValue?.length || node.parentElement?.closest('.katex-mathml')) {
      continue
    }

    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
      const range = document.createRange()

      range.setStart(node, at)
      range.setEnd(node, at + needle.length)
      ranges.push(range)
    }
  }

  return ranges
}

const BLOCKS = 'h1,h2,h3,h4,h5,h6,p,li,pre,table'

/** The first block of the text in sight, by its number: the same text drawn elsewhere has the same blocks. */
export function topBlock(scroller: HTMLElement, root: HTMLElement): number {
  const top = scroller.getBoundingClientRect().top

  if (scroller.scrollTop <= 0) {
    return 0
  }

  return Math.max(
    0,
    [...root.querySelectorAll(BLOCKS)].findIndex(block => block.getBoundingClientRect().bottom > top + 1)
  )
}

export function showBlock(scroller: HTMLElement, root: HTMLElement, block: number) {
  const element = block > 0 ? root.querySelectorAll(BLOCKS)[block] : undefined

  scroller.scrollTop = element
    ? scroller.scrollTop + element.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    : 0
}
