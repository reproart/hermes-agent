import { getRuntimeI18nLocale } from '@/i18n'

/**
 * Dates and numbers follow the interface language. English keeps the system's own regional format
 * (day/month order, 12 or 24 hours), which a bare 'en' would override.
 */
export function formatLocale(): string | undefined {
  const locale = getRuntimeI18nLocale()

  return locale === 'en' ? undefined : locale
}

/** Resolves the language on use, not at import, and builds each `Intl` object once per language. */
function perLocale<T>(build: (locale: string | undefined) => T): () => T {
  const built = new Map<string | undefined, T>()

  return () => {
    const locale = formatLocale()

    if (!built.has(locale)) {
      built.set(locale, build(locale))
    }

    return built.get(locale)!
  }
}

export const localeDateFormat = (options: Intl.DateTimeFormatOptions) =>
  perLocale(locale => new Intl.DateTimeFormat(locale, options))

export const localeNumberFormat = (options?: Intl.NumberFormatOptions) =>
  perLocale(locale => new Intl.NumberFormat(locale, options))

export const localeRelativeFormat = (options: Intl.RelativeTimeFormatOptions) =>
  perLocale(locale => new Intl.RelativeTimeFormat(locale, options))
