/**
 * ISO 639 language-code → human-readable name resolution.
 *
 * Matroska/FFmpeg tag streams with ISO 639 codes (usually the 3-letter
 * ISO 639-2 form, e.g. `eng`, `jpn`, `fre`). VLC resolves these to full
 * language names ("English", "Japanese", "French") in its track menus rather
 * than showing the raw code. This utility mirrors that behaviour.
 *
 * The map covers ISO 639-1 (2-letter) and both the bibliographic (639-2/B,
 * e.g. `fre`, `ger`) and terminological (639-2/T, e.g. `fra`, `deu`) 3-letter
 * forms for the common languages found in media files. Unknown-but-present
 * codes fall back to the raw code, exactly like VLC.
 */
const LANGUAGE_CODES: Record<string, string> = {
  English: 'en eng',
  Japanese: 'ja jpn',
  Chinese: 'zh chi zho',
  Korean: 'ko kor',
  French: 'fr fre fra',
  German: 'de ger deu',
  Spanish: 'es spa',
  Italian: 'it ita',
  Portuguese: 'pt por',
  Russian: 'ru rus',
  Dutch: 'nl dut nld',
  Polish: 'pl pol',
  Arabic: 'ar ara',
  Hindi: 'hi hin',
  Bengali: 'bn ben',
  Turkish: 'tr tur',
  Swedish: 'sv swe',
  Norwegian: 'no nor',
  Danish: 'da dan',
  Finnish: 'fi fin',
  Greek: 'el gre ell',
  Hebrew: 'he heb',
  Thai: 'th tha',
  Vietnamese: 'vi vie',
  Indonesian: 'id ind',
  Malay: 'ms may msa',
  Czech: 'cs cze ces',
  Hungarian: 'hu hun',
  Romanian: 'ro rum ron',
  Ukrainian: 'uk ukr',
  Tamil: 'ta tam',
  Telugu: 'te tel',
};

/** Codes FFmpeg/Matroska use to mean "no specific language". */
const UNDETERMINED = new Set(['', 'und', 'unknown', 'mis', 'zxx', 'mul']);

/**
 * Resolve an ISO 639 language code to its English language name, mirroring how
 * VLC labels tracks.
 *
 * @returns The full language name, or the original code if it's unrecognised
 *          (VLC behaviour), or `undefined` if the code is absent/undetermined.
 */
export function getLanguageName(code?: string | null): string | undefined {
  if (!code) return undefined;
  const normalized = code.trim().toLowerCase();
  if (UNDETERMINED.has(normalized)) return undefined;
  const entry = Object.entries(LANGUAGE_CODES).find(([, codes]) => codes.split(' ').includes(normalized));
  return entry ? entry[0] : code.trim();
}

/** Names a subtitle file in the menu the way embedded tracks are named: "Movie.en.srt - [English]". */
export function subtitleFileLabel(fileName: string, lang?: string): string {
  const language = getLanguageName(lang);
  return language ? `${fileName} - [${language}]` : fileName;
}
