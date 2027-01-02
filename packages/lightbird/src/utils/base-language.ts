/** The language without its region, so that `eng`, `en` and `en-US` match. */
export function baseLanguage(tag: string): string {
  try {
    return new Intl.Locale(tag).language;
  } catch {
    return tag.toLowerCase();
  }
}
