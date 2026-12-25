/** Texts of the selection bar and the search beside a chat. After Rebox (github.com/reproart/rebox). */

const MAX_QUERY = 128

/** A selected passage as a search query: one line, cut at a word. */
export function toQuery(selected: string): string {
  const line = selected.replace(/\s+/g, ' ').trim()

  if (line.length <= MAX_QUERY) {
    return line
  }

  const cut = line.slice(0, MAX_QUERY)
  const space = cut.lastIndexOf(' ')

  return space > MAX_QUERY / 2 ? cut.slice(0, space) : cut
}

/** Every line behind `> `, runs of empty lines squeezed to one. */
export const quote = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .split('\n')
    .map(line => (line ? `> ${line}` : '>'))
    .join('\n')

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Brackets in the name, or a closing one in the address, would end the link early. */
export const linkTo = (title: string, url: string) =>
  `[${title.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim() || domainOf(url)}](${url.replace(/\(/g, '%28').replace(/\)/g, '%29')})`

/** What the page says, under where it is from. */
export const quotePage = (title: string, url: string, text: string, more: boolean) =>
  `${linkTo(title, url)}\n\n${quote(text)}${more ? '\n>\n> …' : ''}`

export const browserSearch = (query: string) => `https://duckduckgo.com/?q=${encodeURIComponent(query)}`
