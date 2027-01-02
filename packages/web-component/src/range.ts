/** Paint the played portion of a range input as an accent-coloured fill. The style sheet can name other colours. */
export function paintRange(range: HTMLInputElement): void {
  const min = Number(range.min) || 0;
  const max = Number(range.max) || 1;
  const pct = max > min ? ((Number(range.value) - min) / (max - min)) * 100 : 0;
  range.style.background =
    `linear-gradient(to right, var(--_fill, var(--lb-accent)) ${pct}%, var(--_track, rgba(255,255,255,.25)) ${pct}%)`;
}
