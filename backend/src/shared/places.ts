/** Countries that film in several languages, so asking for the country says nothing about which one. */
const SEVERAL_LANGUAGES = new Set(['IN', 'BE', 'CH', 'CA', 'LU', 'SG', 'MY', 'LK', 'PK', 'ZA', 'NG', 'ET']);
/** Languages filmed in several countries, so asking for the language says nothing about which one. */
const SEVERAL_COUNTRIES = new Set(['en', 'es', 'fr', 'de', 'pt', 'ar', 'zh', 'nl', 'bn', 'ru', 'sw', 'fa']);

function likely(tag: string): Intl.Locale | null {
  try {
    return new Intl.Locale(tag).maximize();
  } catch {
    return null; // not a well-formed code
  }
}
/** The one language a country films in, or null: KR gives ko, IN gives null. */
export const languageOf = (country: string): string | null => (SEVERAL_LANGUAGES.has(country) ? null : (likely(`und-${country}`)?.language ?? null));
/** The one country a language is filmed in, or null: hi gives IN, es gives null. */
export const countryOf = (language: string): string | null => (SEVERAL_COUNTRIES.has(language) ? null : (likely(language)?.region ?? null));
