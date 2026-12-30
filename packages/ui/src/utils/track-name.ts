/**
 * Splits the name of an embedded track, such as "Commentary - [English] [Forced]", into what a
 * menu row leads with and what it shows beside it. A track without a title of its own leads with
 * its language. Other names, such as those of subtitle files, stay as they are.
 */
export function trackLabel(name: string, forced?: boolean): { label: string; detail?: string } {
  const [, title, language, marked] = /^(.*?)(?: - \[([^\]]+)\])?( \[Forced\])?$/.exec(name) ?? [undefined, name];
  const numbered = language && /^Track \d+$/.test(title);
  const details = [numbered ? title : language, (forced || marked) && "Forced"].filter(Boolean);
  return { label: numbered ? language : title, detail: details.join(" · ") || undefined };
}
