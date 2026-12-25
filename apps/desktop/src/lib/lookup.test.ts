import { describe, expect, it } from 'vitest'

import { domToMarkdown } from './dom-to-markdown'
import { linkTo, quote, quotePage, toQuery } from './lookup'

const back = (html: string) => {
  const root = document.createElement('div')
  root.innerHTML = html

  return domToMarkdown(root)
}

describe('texts of the search beside a chat', () => {
  it('makes one line of a passage, cut at a word', () => {
    expect(toQuery('  NVFP4\n + DFlash ')).toBe('NVFP4 + DFlash')
    const long = toQuery('слово '.repeat(60))
    expect(long.length).toBeLessThanOrEqual(128)
    expect(long.endsWith('слово')).toBe(true)
  })

  it('quotes and links so that Markdown holds', () => {
    expect(quote('a  \r\n\n\n\nb')).toBe('> a\n>\n> b')
    expect(linkTo('A [b]\nc', 'https://x.org/a_(b)')).toBe('[A b c](https://x.org/a_%28b%29)')
    expect(linkTo('', 'https://www.x.org/a')).toBe('[x.org](https://www.x.org/a)')
    expect(quotePage('T', 'https://x.org', 'a', true)).toBe('[T](https://x.org)\n\n> a\n>\n> …')
  })
})

describe('a drawn passage back to Markdown', () => {
  it('keeps marks, links, lists and tables', () => {
    expect(back('<h2>T</h2><p>a <strong>b</strong> <a href="https://x.org">c</a> <code>d`e</code></p>')).toBe(
      '## T\n\na **b** [c](https://x.org) ``d`e``'
    )
    expect(back('<ol start="3"><li>a<ul><li>b</li></ul></li><li><p>c</p></li></ol>')).toBe('3. a\n   - b\n4. c')
    expect(back('<table><tr><th>a</th><th>b|c</th></tr><tr><td>1</td></tr></table>')).toBe(
      '| a | b\\|c |\n| --- | --- |\n| 1 |  |'
    )
    expect(back('<blockquote><p>a</p><p>b</p></blockquote>')).toBe('> a\n>\n> b')
  })

  it('takes code from its card, and a formula from its source', () => {
    expect(
      back(
        '<div data-slot="code-card"><div data-slot="code-card-header">Code<span data-slot="code-card-subtitle"> · bash</span><button>Copy</button></div><pre>a\n  b</pre></div>'
      )
    ).toBe('```bash\na\n  b\n```')
    expect(
      back(
        '<p>x <span class="katex"><annotation encoding="application/x-tex">n^2</annotation><span aria-hidden="true">n2</span></span></p>'
      )
    ).toBe('x $n^2$')
    expect(back('<a href="#media:x">f</a><img alt="A" src="blob:1">')).toBe('fA')
  })
})
