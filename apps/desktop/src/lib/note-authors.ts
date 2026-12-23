/** Who else than the user wrote in a note. Keys come from the file: '&model', '@person', '*source'. */

export const modelAuthor = (model: string): null | string => (model.trim() ? `&${model.trim()}` : null)

export const quotedFrom = (source: string): null | string => (source.trim() ? `*${source.trim()}` : null)

export const authorName = (key: string): string => key.slice(1).replace(/\\(.)/g, '$1').trim()

/** Names of everybody in these lines, each once. */
export const authorNames = (keys: readonly string[]): string => [...new Set(keys.map(authorName))].join(', ')
