import { z } from "zod";
import { decodeEntities } from "./displayText.js";
import { INJECTION_PATTERNS } from "./lib/untrustedContent.js";

type Signal = {
  id: string;
  author: string;
  text: string;
  url: string;
  date: string;
};
const HANDLE = /^[a-zA-Z0-9_]{1,15}$/;
const id = z.string().regex(/^[1-9]\d{0,19}$/);
const user = z.object({
  id,
  username: z.string().regex(HANDLE),
  protected: z.boolean().optional(),
});
const post = z.object({
  id,
  author_id: id,
  created_at: z.string().datetime({ offset: true }),
  text: z.string().max(25_000),
  referenced_tweets: z.array(z.object({ type: z.string() })).optional(),
});
const envelope = z.object({
  data: z.array(z.unknown()).optional(),
  includes: z.object({ users: z.array(z.unknown()).optional() }).optional(),
  meta: z.object({ result_count: z.number().optional() }).optional(),
});

// Accept a small set of search words, never raw X query syntax.
export function validTopic(topic: string): boolean {
  return (
    typeof topic === "string" &&
    topic.length >= 2 &&
    topic.length <= 60 &&
    /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+){0,5}$/u.test(topic) &&
    /\p{L}/u.test(topic) &&
    !/(?:^| )(?:OR|AND|NOT)(?: |$)/i.test(topic)
  );
}

function excerpt(raw: string, token: string): string {
  const plain = decodeEntities(raw)
    .normalize("NFKC")
    .replace(/[\p{Cf}]/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  if (
    /^RT\s+@/i.test(plain) ||
    INJECTION_PATTERNS.some((pattern) => pattern.test(plain))
  )
    return "";
  // Do not publish a potentially sensitive post even in truncated form.
  const text = plain
    .replace(/<[^<>]*>|[<>]/g, "")
    .replace(
      /(?:https?:\/\/|www\.|\b[\w-]+(?:\.[\w-]+){0,5}\.[a-z]{2,}\b)\S*/gi,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
  if (
    text.includes(token) ||
    /\b(?:bearer\s+|(?:\w*(?:token|secret|password|passwd)|api[ _-]?key|authorization)\s*[:=]|sk-[\w-]{10,}|gh[pousr]_[\w]+|github_pat_|AKIA[A-Z0-9]{16})/i.test(
      text,
    )
  )
    return "";
  if (text.length <= 350) return text;
  return (
    text
      .slice(0, 349)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd() + "…"
  );
}

const words = (text: string): string[] =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// A discovery filter, never a determination that a claim is true.
const practical =
  /\b(?:announced|benchmark\w*|broke|broken|build|built|bug|compare\w*|costs?|error|fail\w*|fix\w*|guide|how to|improv\w*|issue|launch\w*|latency|missing|need|open source|problem|reduc\w*|releas\w*|ship\w*|slow\w*|struggl\w*|support\w*|test\w*|tutorial|workaround)\b|\?/i;

async function readPage(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 512_000) throw new Error();
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel();
  }
  const page = envelope.parse(
    JSON.parse(Buffer.concat(chunks).toString("utf8")),
  );
  if (!page.data && page.meta?.result_count !== 0) throw new Error();
  return page;
}

export async function searchX(
  topic: string,
  token: string,
  handles: string[] = [],
  fetcher = fetch,
): Promise<Signal[]> {
  if (!validTopic(topic))
    throw new Error(
      "Use one to six plain search words, 2–60 characters total.",
    );
  if (!token || /[^!-~]/.test(token))
    throw new Error("An X app bearer token is required.");
  const allowed = new Set(
    handles.map((handle) => handle.replace(/^@/, "").toLowerCase()),
  );
  if (
    allowed.size > 10 ||
    [...allowed].some((handle) => !HANDLE.test(handle))
  ) {
    throw new Error("Use up to ten X account names.");
  }

  const authors = [...allowed].map((handle) => "from:" + handle).join(" OR ");
  const url = new URL("https://api.x.com/2/tweets/search/recent");
  url.search = new URLSearchParams({
    query:
      topic + (authors ? " (" + authors + ")" : "") + " -is:retweet lang:en",
    max_results: "10",
    expansions: "author_id",
    "tweet.fields": "author_id,created_at,referenced_tweets",
    "user.fields": "username,protected",
  }).toString();

  let response: Response;
  try {
    response = await fetcher(url.href, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
      headers: { Authorization: "Bearer " + token, Accept: "application/json" },
    });
  } catch {
    throw new Error("X search failed or timed out.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error("X search returned HTTP " + response.status);
  }
  const page = await readPage(response).catch(() => {
    throw new Error("X search returned an unreadable response.");
  });

  const byId = new Map<string, string>();
  for (const row of page.includes?.users ?? []) {
    const parsed = user.safeParse(row);
    if (!parsed.success || parsed.data.protected) continue;
    const { id, username } = parsed.data;
    if (!allowed.size || allowed.has(username.toLowerCase()))
      byId.set(id, username);
  }

  const terms = words(topic);
  const ids = new Set<string>(),
    copies = new Set<string>(),
    authorsSeen = new Set<string>();
  const primary: Signal[] = [],
    extra: Signal[] = [];
  for (const row of page.data?.slice(0, 10) ?? []) {
    const parsed = post.safeParse(row);
    if (!parsed.success) continue;
    const {
      id,
      text: raw,
      author_id,
      created_at,
      referenced_tweets,
    } = parsed.data;
    const author = byId.get(author_id);
    if (
      !author ||
      ids.has(id) ||
      referenced_tweets?.some((ref) => ref.type === "retweeted")
    )
      continue;
    const text = excerpt(raw, token);
    const tokens = words(text);
    const key = tokens.join(" ");
    if (
      tokens.length < terms.length + 3 ||
      !terms.every((term) => tokens.includes(term)) ||
      !practical.test(text) ||
      copies.has(key)
    )
      continue;
    const target = authorsSeen.has(author.toLowerCase()) ? extra : primary;
    target.push({
      id,
      author,
      text,
      url: `https://x.com/${author}/status/${id}`,
      date: new Date(created_at).toISOString(),
    });
    authorsSeen.add(author.toLowerCase());
    copies.add(key);
    ids.add(id);
    if (primary.length === 3) break;
  }
  return [...primary, ...extra].slice(0, 3);
}
