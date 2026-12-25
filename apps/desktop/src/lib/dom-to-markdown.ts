/**
 * A piece of a drawn answer back to Markdown, so that a passage kept as a note has its links, lists, code, tables and
 * formulas, which the plain text of a selection loses. From Rebox (github.com/reproart/rebox), for what this app draws:
 * formulas come from the TeX that KaTeX keeps, the language of a code block from the header of its card.
 */

const SKIP = new Set(['button', 'canvas', 'input', 'noscript', 'script', 'style', 'svg', 'template', 'textarea'])
const MARKS: Record<string, string> = { b: '**', del: '~~', em: '*', i: '*', s: '~~', strong: '**' }
const BLOCKS = new Set(['article', 'details', 'div', 'figcaption', 'figure', 'p', 'section', 'summary'])

const block = (text: string) => (text ? `\n\n${text}\n\n` : '')
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const trimLines = (text: string) => text.replace(/^\n+|\n+$/g, '').replace(/\n{3,}/g, '\n\n')
const inside = (node: Node): string => [...node.childNodes].map(walk).join('')

const texOf = (node: Element) =>
  node.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() ?? ''

/** More backticks than any run of them in the text. */
const ticks = (text: string, least: number) =>
  '`'.repeat(Math.max(least, ...[...text.matchAll(/`+/g)].map(run => run[0].length + 1)))

function fence(text: string, language: string): string {
  const code = text.replace(/\n$/, '')
  const mark = ticks(code, 3)

  return block(`${mark}${language}\n${code}\n${mark}`)
}

function list(node: Element): string {
  let number = Number.parseInt(node.getAttribute('start') ?? '1', 10) || 1

  const items = [...node.children]
    .filter(item => item.tagName === 'LI')
    .map(item => {
      const marker = node.tagName === 'OL' ? `${number++}. ` : '- '
      // A list inside an item follows its text directly.
      const body = trimLines(inside(item)).replace(/\n\n(?=\s*(?:[-*]|\d+\.) )/g, '\n')

      return marker + body.replace(/\n(?=[^\n])/g, `\n${' '.repeat(marker.length)}`)
    })

  return block(items.join('\n'))
}

function table(node: Element): string {
  const rows = [...node.querySelectorAll('tr')].map(row =>
    [...row.children].map(cell => oneLine(inside(cell)).replace(/\|/g, '\\|'))
  )

  if (!rows.length) {
    return ''
  }

  const width = Math.max(...rows.map(row => row.length))
  const line = (row: string[]) => `| ${Array.from({ length: width }, (_, n) => row[n] ?? '').join(' | ')} |`

  return block([line(rows[0]), line(Array<string>(width).fill('---')), ...rows.slice(1).map(line)].join('\n'))
}

function walk(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/\s+/g, ' ')
  }

  if (!(node instanceof Element)) {
    return node.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? inside(node) : ''
  }

  const tag = node.tagName.toLowerCase()

  if (node.classList.contains('katex-display')) {
    return block(texOf(node) && `$$\n${texOf(node)}\n$$`)
  }

  if (node.classList.contains('katex')) {
    return texOf(node) && `$${texOf(node)}$`
  }

  if (SKIP.has(tag) || node.getAttribute('aria-hidden') === 'true') {
    return ''
  }

  if (node.getAttribute('data-slot') === 'code-card') {
    const language = node.querySelector('[data-slot="code-card-subtitle"]')?.textContent?.replace(/[·\s]/g, '') ?? ''

    return fence(node.querySelector('pre')?.textContent ?? '', language)
  }

  if (tag === 'pre') {
    return fence(node.textContent ?? '', /language-(\S+)/.exec(node.innerHTML)?.[1]?.replace(/["'].*/, '') ?? '')
  }

  if (/^h[1-6]$/.test(tag)) {
    const text = oneLine(inside(node))

    return block(text && `${'#'.repeat(Number(tag[1]))} ${text}`)
  }

  if (tag in MARKS) {
    const text = inside(node)

    return text.trim()
      ? `${/^\s/.test(text) ? ' ' : ''}${MARKS[tag]}${text.trim()}${MARKS[tag]}${/\s$/.test(text) ? ' ' : ''}`
      : text
  }

  if (BLOCKS.has(tag)) {
    return block(inside(node))
  }

  switch (tag) {
    case 'a': {
      const text = inside(node).trim()
      const href = node.getAttribute('href') ?? ''

      return text && /^https?:/i.test(href) ? `[${text}](${href})` : text
    }

    case 'blockquote':
      return block(
        trimLines(inside(node))
          .split('\n')
          .map(line => (line ? `> ${line}` : '>'))
          .join('\n')
      )

    case 'br':
      return '\n'
    case 'code': {
      const text = node.textContent ?? ''
      const mark = ticks(text, 1)
      const pad = /^`|`$/.test(text) ? ' ' : ''

      return text && `${mark}${pad}${text}${pad}${mark}`
    }

    case 'hr':
      return block('---')
    case 'img': {
      const source = node.getAttribute('src') ?? ''
      const name = node.getAttribute('alt') ?? ''

      return /^https?:/i.test(source) ? `![${name}](${source})` : name
    }

    case 'ol':

    case 'ul':
      return list(node)

    case 'table':
      return table(node)

    default:
      return inside(node)
  }
}

/** The Markdown of a selection's `cloneContents()`. */
export const domToMarkdown = (root: Node) =>
  walk(root)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
