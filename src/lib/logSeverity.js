// Même règle que `is_error_text` (src-tauri/src/process_manager.rs).
// Les deux sont vérifiées par scripts/fixtures/log-severity.json.
const KEYWORDS = ['error', 'failed', 'uncaught', 'exception', 'panic', 'eaddrinuse', 'fatal'];
const COUNTED = new Set(['error', 'errors', 'failed', 'exception', 'exceptions']);
const PLURAL_COUNTED = new Set(['errors', 'failed', 'exceptions']);
const ZERO = new Set(['0', 'no', 'zero']);

/** Ignore les bilans à zéro (« 0 errors », « failed: 0 ») et les mots contenus dans un chemin ou une URL. */
export function isErrorLine(text) {
  const lower = text.toLowerCase();
  if (!KEYWORDS.some((keyword) => lower.includes(keyword))) return false;

  const words = (lower.match(/[:=]|[^\s:="'`()[\]{}<>,;|]+/g) || [])
    .map((word) => word.replace(/[.!?]+$/, ''));
  return words.some((word, index) => {
    if (/[\\/]/.test(word) || !KEYWORDS.some((keyword) => word.includes(keyword))) return false;
    if (COUNTED.has(word) && ZERO.has(words[index - 1])) return false;
    const separator = words[index + 1];
    return !(PLURAL_COUNTED.has(word) && (separator === ':' || separator === '=') && words[index + 2] === '0');
  });
}
