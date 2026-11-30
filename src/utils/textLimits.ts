// Same limit jira-backend enforces (TextLimits.java), the one Jira uses: checked here too so a huge
// paste is refused at once, before any pasted images are uploaded, rather than by the server.
export const MAX_TEXT_CHARS = 32_767;

/** A message to show when `text` is too long, or null when it fits. */
export function tooLongMessage(label: string, text: string): string | null {
  if (text.length <= MAX_TEXT_CHARS) return null;
  return `${label} is too long: ${text.length.toLocaleString()} characters. The limit is ${MAX_TEXT_CHARS.toLocaleString()}.`;
}
