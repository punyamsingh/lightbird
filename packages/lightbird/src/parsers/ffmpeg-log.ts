// A transport stream has the ID of the track after its number: `#0:1[0x101](eng)`.
export const streamHeader = /^\s*Stream #\d+:\d+[^(:]*(?:\((\w+)\))?: (Video|Audio|Subtitle): (.+)$/i;

/**
 * Cuts an FFmpeg log down to the input description of its first run.
 *
 * FFmpeg prints the same streams and chapters several times: a header-only run
 * lists the input, a remux lists the input again and then the output. Counting
 * them all invents tracks that do not exist in the file, so everything from the
 * first output or the second listing of input 0 onwards is dropped. A log
 * without either is returned whole.
 */
export function firstInputDescription(log: string): string {
  const afterFirstInput = log.search(/^Input #0,/m) + 1;
  const end = log.slice(afterFirstInput).search(/^(?:Input|Output) #0,/m);
  return end === -1 ? log : log.slice(0, afterFirstInput + end);
}
