/** Paint the played portion of a range input as an accent-coloured fill. */
export function paintRange(range: HTMLInputElement, accent = 'var(--lb-accent)'): void {
  const min = Number(range.min) || 0;
  const max = Number(range.max) || 1;
  const pct = max > min ? ((Number(range.value) - min) / (max - min)) * 100 : 0;
  range.style.background =
    `linear-gradient(to right, ${accent} 0%, ${accent} ${pct}%,` +
    ` rgba(255,255,255,.25) ${pct}%, rgba(255,255,255,.25) 100%)`;
}
