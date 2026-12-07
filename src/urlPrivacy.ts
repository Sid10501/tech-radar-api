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

const QUERY_PARAMETER = /([?&#](?:amp;|#0*38;|#x0*26;)?)((?:&(?:amp|#x?[0-9a-f]+);|[^\s?&#=<>"`])+)=((?:&#(?!(?:0*38|x0*26);)(?:x[0-9a-f]+|[0-9]+);|&(?:quot|apos|lt|gt);|[^\s&#])*)/gi;

export function redactUrlSecrets(text: string, depth = 0): string {
  // URL userinfo is another credential representation; never publish it.
  return text
    .replace(/(https?:\/\/)[^\s/?#]+@/gi, "$1REDACTED@")
    .replace(QUERY_PARAMETER,
      (match, separator: string, key: string, value: string) => {
        const closing = value.match(/[)\]}"'`>]+$/)?.[0] ?? "";
        if (isCredentialParameter(key)) {
          // Only trailing delimiters can close a surrounding Markdown link.
          // Interior punctuation and HTML entities are part of the secret.
          return `${separator}${key}=REDACTED${closing}`;
        }
        // Redirect/return URLs can carry raw or percent-encoded credentials.
        if (value.includes("?")) {
          const safe = depth < 8 ? redactUrlSecrets(value, depth + 1) : "REDACTED_CREDENTIAL_URL";
          if (safe !== value) return `${separator}${key}=${safe}`;
        }
        if (value.includes("%")) {
          try {
            const decoded = decodeURIComponent(value);
            const safe = depth < 8 ? redactUrlSecrets(decoded, depth + 1) : "REDACTED_CREDENTIAL_URL";
            if (safe !== decoded) return `${separator}${key}=${encodeURIComponent(safe)}`;
          } catch {
            // Invalid escapes must not disable inspection of an encoded URL.
            // Decode readable ASCII escapes only to recognize URL structure,
            // then discard the whole malformed nested URL rather than repair it.
            const readable = value.replace(/%([0-9a-f]{2})/gi, (_escape, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
            if (readable !== value && /[?&#=]|https?:/i.test(readable)) {
              return `${separator}${key}=REDACTED_CREDENTIAL_URL${closing}`;
            }
          }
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

// Findings intentionally do not retain credentials. Ask for a fresh owner
// submission rather than sending the placeholder to an authenticated source.
export function hasRedactedUrlCredentials(text: string, depth = 0): boolean {
  if (/^https?:\/\/REDACTED@/i.test(text)) return true;
  for (const match of text.matchAll(QUERY_PARAMETER)) {
    const key = match[2];
    const value = match[3].replace(/[)\]}]+$/, "");
    if (value === "REDACTED_CREDENTIAL_URL" || (isCredentialParameter(key) && decodeEntities(value) === "REDACTED")) return true;
    if (depth < 8 && /[?%]/.test(value)) {
      let decoded = value;
      try { decoded = decodeURIComponent(value); } catch { /* Inspect readable nested URLs. */ }
      if (hasRedactedUrlCredentials(decoded, depth + 1)) return true;
    }
  }
  return false;
}
