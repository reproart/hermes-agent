const rules = new Intl.PluralRules('ru')

/** Russian count with its noun: `pluralRu(3, 'чат', 'чата', 'чатов')` → "3 чата". */
export function pluralRu(count: number, one: string, few: string, many: string): string {
  const form = rules.select(count)

  // 'other' is what fractions get ("1,5 чата").
  return `${count} ${form === 'one' ? one : form === 'many' ? many : few}`
}
