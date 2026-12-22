/** Countries offered under Settings. */
export const REGIONS = 'AR AT AU BD BE BR CA CH CL CO CZ DE DK ES FI FR GB GR HK HU ID IE IL IN IT JP KR LK MX MY NG NL NO NP NZ PE PH PK PL PT RO SA SE SG TH TR TW UA US VN ZA'.split(' ');

type ZonedLocale = Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] };
const zoneName = (timeZone: string) => new Intl.DateTimeFormat('en', { timeZone }).resolvedOptions().timeZone;

/** Where this device seems to be, from its clock and then its language. Nothing is looked up online, and Settings can correct it. */
export function guessRegion(): string | null {
  try {
    const here = zoneName(new Intl.DateTimeFormat().resolvedOptions().timeZone);
    const found = REGIONS.find((code) => {
      const place = new Intl.Locale(`und-${code}`) as ZonedLocale;
      return (place.getTimeZones?.() ?? place.timeZones ?? []).some((z) => zoneName(z) === here);
    });
    return found ?? new Intl.Locale(navigator.language).region ?? null;
  } catch {
    return null;
  }
}
