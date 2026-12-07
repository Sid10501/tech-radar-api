import { decodeEntities } from "./displayText.js";

// Shared by persisted finding text and the public projection. Keep ordinary
// query parameters (video IDs, timestamps, pagination) byte-for-byte intact.
function isCredentialParameter(key: string): boolean {
  key = decodeEntities(key);
  try { key = decodeURIComponent(key); } catch { /* Match the readable portion. */ }
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return /(?:token|secret|password|passwd|apikey|signature|credential)$/.test(normalized)
    || /^(?:auth|authorization|key|sig|session|sessionid|code)$/.test(normalized);
}

export function redactUrlSecrets(text: string, depth = 0): string {
  // URL userinfo is another credential representation; never publish it.
  return text
    .replace(/(https?:\/\/)[^\s/?#<>"`]+@/gi, "$1")
    .replace(/([?&#](?:amp;|#0*38;|#x0*26;)?)((?:&(?:amp|#x?[0-9a-f]+);|[^\s?&#=<>"`])+)=([^\s&#<>"`\])}]*)/gi,
      (match, separator: string, key: string, value: string) => {
        if (isCredentialParameter(key)) return `${separator}${key}=REDACTED`;
        // Redirect/return URLs can carry raw or percent-encoded credentials.
        if (value.includes("?")) {
          const safe = depth < 8 ? redactUrlSecrets(value, depth + 1) : "REDACTED";
          if (safe !== value) return `${separator}${key}=${safe}`;
        }
        if (value.includes("%")) {
          try {
            const decoded = decodeURIComponent(value);
            const safe = depth < 8 ? redactUrlSecrets(decoded, depth + 1) : "REDACTED";
            if (safe !== decoded) return `${separator}${key}=${encodeURIComponent(safe)}`;
          } catch { /* A malformed ordinary query value is left unchanged. */ }
        }
        return match;
      });
}

// Public findings contain nested diagnostic/workflow/adoption strings as well
// as source.url. Copy the JSON-shaped projection so private records stay intact.
export function redactPublicUrlSecrets<T>(value: T): T {
  if (typeof value === "string") return redactUrlSecrets(value) as T;
  if (Array.isArray(value)) return value.map(redactPublicUrlSecrets) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redactPublicUrlSecrets(child)])) as T;
  }
  return value;
}
