// Standalone Apps Script, V8. Set configuration in Script Properties.
// Only the owner should run this script or install its time-driven trigger.
function previewNewsletters() {
  const senders = newsletterSenders_(PropertiesService.getScriptProperties());
  const counts = senders.map(() => 0);
  visitNewsletters_(senders, (sender) => {
    counts[senders.indexOf(sender)]++;
  });
  // The editor's execution log shows counts in configuration order, never addresses.
  console.log("Matches in sender order (up to 100 messages): " + counts.join(", "));
  return senders.map((sender, i) => ({sender, count: counts[i]}));
}

function syncNewsletters() {
  const props = PropertiesService.getScriptProperties();
  const senders = newsletterSenders_(props);
  const base = (props.getProperty("RADAR_URL") || "").trim().replace(/\/$/, "");
  const token = props.getProperty("NEWSLETTER_TOKEN") || "";
  if (!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,63}(?::\d{1,5})?(?:\/[a-z0-9_-]+)*$/i.test(base) ||
      !/^[\x21-\x7e]{32,}$/.test(token)) {
    throw new Error("Check the HTTPS RADAR_URL and NEWSLETTER_TOKEN Script Properties.");
  }
  const mailbox = props.getProperty("RADAR_MAILBOX");
  if (mailbox && !["personal","professional"].includes(mailbox)) throw new Error("Unknown RADAR_MAILBOX");
  const issues = [];
  const seen = new Set();
  visitNewsletters_(senders, (sender, receivedAt, id) => {
    // Only IDs with one exact allowed From address reach this callback.
    const message = Gmail.Users.Messages.get("me", id, {
      format: "metadata", metadataHeaders: ["From", "Subject"],
      fields: "snippet,payload(headers(name,value))",
    });
    if (senderAddress_(message) !== sender) return;
    const subject = cleanNewsletterText_(singleHeader_(message, "subject"), 180);
    // Match Tech Radar's issue identity, even for a resent issue.
    const key = JSON.stringify([sender, subject.toLowerCase(), receivedAt.slice(0, 10)]);
    if (!subject || seen.has(key)) return;
    // Gmail metadata can omit snippets. A partial response selects ONLY the
    // snippet field. Neither request includes a body, attachment or raw MIME.
    const snippet = message.snippet || Gmail.Users.Messages.get("me", id, {fields: "snippet"}).snippet;
    const summary = cleanNewsletterText_(snippet, 500);
    if (!summary || subject === summary) return;
    // Some senders use the same mailbox for sign-in and account messages.
    if (/^(?:re|fw|fwd):|\b(?:password|verification code|security alert|sign[- ]?in|one[- ]time|magic link|reset your|receipt for|payment confirmation|your account|your order|your subscription|bearer\s+|(?:token|secret|api[ _-]?key)\s*[:=])/i.test(subject + " " + summary)) return;
    seen.add(key);
    const reference = mailbox && /^[0-9a-f]{12,20}$/i.test(id) ? {gmailId: id, mailbox} : {};
    issues.push({sender, subject, summary, receivedAt, ...reference});
    return issues.length === 50;
  });
  for (let i = 0; i < issues.length; i += 20) {
    postNewsletterBatch_(base, token, issues.slice(i, i + 20));
  }
  return {submitted: issues.length};
}

function postNewsletterBatch_(base, token, issues) {
  let code;
  try {
    code = UrlFetchApp.fetch(base + "/api/intake/newsletters", {
      method: "post",
      contentType: "application/json",
      headers: {Authorization: "Bearer " + token},
      payload: JSON.stringify({issues}),
      followRedirects: false,
      muteHttpExceptions: true,
    }).getResponseCode();
  } catch (_) {
    throw new Error("Newsletter delivery failed. Check the destination.");
  }
  if (code < 200 || code >= 300) throw new Error("Newsletter delivery returned HTTP " + code + ".");
}

function newsletterSenders_(props) {
  const raw = props.getProperty("NEWSLETTER_SENDERS") || "";
  const senders = [...new Set(raw.split(/[,\r\n]/).map(s => s.trim().toLowerCase()).filter(Boolean))];
  const mailbox = /^[a-z0-9][a-z0-9._%+-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  if (!senders.length || senders.some(s => !mailbox.test(s) || s.includes("..") || s.includes(".@") || s.length > 254)) {
    throw new Error("Set NEWSLETTER_SENDERS to comma- or newline-separated email addresses.");
  }
  return senders;
}

function singleHeader_(message, name) {
  const headers = ((message.payload || {}).headers || []).filter(h => h.name.toLowerCase() === name);
  return headers.length === 1 ? headers[0].value || "" : "";
}

function senderAddress_(message) {
  const from = singleHeader_(message, "from");
  if (typeof from !== "string" || /[\x00-\x1f\x7f]/.test(from)) return "";
  // Accept a bare mailbox or one display name with a single angle address.
  // Do not remove dots, strip plus tags or infer additional aliases.
  const value = from.trim();
  const named = /^(?:"[^"@<>]*"\s*|[^"@<>,;:]*)<([^<>\s]+)>$/.exec(value);
  const address = named ? named[1] : value;
  return /^[\x21-\x7e]+$/.test(address) ? address.toLowerCase() : "";
}

function visitNewsletters_(senders, visit) {
  const now = Date.now();
  const since = now - 7 * 86400000;
  const query = "after:" + Math.floor(since / 1000) + " before:" + (Math.floor(now / 1000) + 1) +
    " -in:sent -in:drafts {" + senders.map(s => "from:" + s).join(" ") + "}";
  try {
    const result = Gmail.Users.Messages.list("me", {
      q: query, maxResults: 100, includeSpamTrash: false, fields: "messages(id)",
    });
    const ids = new Set((result.messages || []).map(m => m.id));
    for (const id of ids) {
      // Search may include aliases. Check sender and date before requesting
      // any subject or snippet, even during a full sync.
      const metadata = Gmail.Users.Messages.get("me", id, {
        format: "metadata", metadataHeaders: ["From"],
        fields: "internalDate,payload(headers(name,value))",
      });
      const date = Number(metadata.internalDate);
      if (!Number.isFinite(date) || date < since || date > now) continue;
      const sender = senderAddress_(metadata);
      if (!senders.includes(sender)) continue;
      if (visit(sender, new Date(date).toISOString(), id)) break;
    }
  } catch (_) {
    // Advanced service errors can embed message IDs or the search query.
    throw new Error("Could not read newsletter metadata. Check Gmail access and sender configuration.");
  }
}

function cleanNewsletterText_(value, limit) {
  if (!value || typeof value !== "string") return "";
  const text = value.slice(0, 4096).normalize("NFKC")
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, n) => {
      const code = n[0].toLowerCase() === "x" ? parseInt(n.slice(1), 16) : Number(n);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    })
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&[a-z]+;/gi, " ")
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "")
    .replace(/(?:^|[\r\n])\s*(?:from|to|cc|bcc|reply[- ]to|delivered[- ]to):[\s\S]*/i, " ")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<[^>]*>/gi, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)|\[(?:image|pixel|tracking)[^\]]*\]/gi, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\b(?:view|read|open)(?: (?:this|the))?(?: (?:email|newsletter|issue))? (?:online|in (?:your )?browser)\b/gi, " ")
    .replace(/\b(?:unsubscribe|manage (?:your )?(?:subscription|preferences)|update (?:your )?preferences|you(?:'re| are) receiving|sent to|forwarded message|(?:cc|bcc|reply[- ]to|delivered[- ]to):).*$/i, " ")
    .replace(/^\s*(?:hi|dear|hello|hey) [^,!:]{1,60}[,!:]\s*/i, "")
    .split(/\s+/)
    .filter(word => word.length <= 150 && !/(?:@|%40|mailto:|data:image|https?:|https?%3a|www\.|\/\/|(?:^|[?&])(?:utm_\w+|gclid|fbclid|mc_[ce]id)=|[a-z0-9-]+\.[a-z]{2,63}\b)/i.test(word))
    .join(" ")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, " ")
    .replace(/\s+/g, " ").replace(/^[\s|•:–—-]+|[\s|•:–—-]+$/g, "");
  return text.trim().slice(0, limit).replace(/[\ud800-\udbff]$/, "").trim();
}
