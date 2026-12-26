import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { digestQuestions } from "./sourceInbox.js";

type Group = { name: string; question: string; items: { id: string }[] };

function labLink(raw?: string) {
  if (!raw) return;
  try {
    const { protocol, origin } = new URL(raw);
    if (protocol === "https:" && (raw === origin || raw === origin + "/"))
      return origin + "/lab#inbox";
  } catch {
    /* Disabled until an origin is configured. */
  }
}

export async function sendSourceDigest(
  dir: string,
  groups: Group[],
  env: NodeJS.ProcessEnv = process.env,
  fetcher = fetch,
  now = new Date(),
) {
  const hour = env.SOURCE_DIGEST_HOUR_UTC;
  const link = labLink(env.RADAR_URL);
  const chat = env.TELEGRAM_CHAT_ID;
  const bot = env.TELEGRAM_BOT_TOKEN;
  if (
    !hour ||
    !/^(?:[01]?\d|2[0-3])$/.test(hour) ||
    !env.AUTH_TOKEN?.trim() ||
    !link ||
    !chat ||
    !/^[1-9]\d*$/.test(chat) ||
    chat !== env.TELEGRAM_USER_ID ||
    !bot ||
    !/^[A-Za-z0-9_:-]+$/.test(bot)
  )
    return "disabled";
  if (now.getUTCHours() < Number(hour)) return "early";

  try {
    const folder = path.join(dir, "source-digest");
    const today = now.toISOString().slice(0, 10);
    const attempt = path.join(folder, today);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    if (fs.existsSync(attempt)) return "reserved";

    // Empty files are durable reservations, including failed or interrupted sends.
    // Successful files hold only hashed IDs, for the inbox's 14-day lifetime.
    const cutoff = new Date(now.getTime() - 14 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const seen = new Set<string>();
    const quietUntil = new Date(now.getTime() - 7 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const recent = new Set<string>();
    const fingerprint = (text: string) =>
      createHash("sha256").update(text).digest("hex");
    for (const day of fs.readdirSync(folder)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const file = path.join(folder, day);
      if (day < cutoff) {
        fs.unlinkSync(file);
        continue;
      }
      const saved = fs.readFileSync(file, "utf8");
      if (saved)
        for (const hash of JSON.parse(saved)) {
          seen.add(hash);
          if (day > quietUntil) recent.add(hash);
        }
    }

    const fresh = new Set<string>();
    const questions = new Set<string>();
    for (const group of groups) {
      // Copy only known, locally authored questions. Never send external text.
      const question = digestQuestions.find(
        (value) => value === group.question,
      );
      if (!question || recent.has(fingerprint(question))) continue;
      for (const item of group.items) {
        if (!item.id) continue;
        const hash = fingerprint(item.id);
        if (seen.has(hash) || fresh.has(hash)) continue;
        fresh.add(hash);
        if (questions.size < 3) questions.add(question);
      }
    }
    if (!questions.size) return "empty";

    try {
      fs.writeFileSync(attempt, "", { flag: "wx", mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return "reserved";
      throw error;
    }
    const response = await fetcher(
      `https://api.telegram.org/bot${bot}/sendMessage`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chat,
          text: ["Tech Radar · Ideas to test", ...questions].join("\n\n"),
          link_preview_options: { is_disabled: true },
          reply_markup: {
            inline_keyboard: [[{ text: "Review in Lab", url: link }]],
          },
        }),
      },
    );
    if (!response.ok || (await response.json())?.ok !== true) return "failed";

    const temp = attempt + "." + randomUUID();
    fs.writeFileSync(
      temp,
      JSON.stringify([...fresh, ...Array.from(questions, fingerprint)]),
      {
        flag: "wx",
        mode: 0o600,
      },
    );
    fs.renameSync(temp, attempt);
    return "sent";
  } catch {
    // A provider exception can contain the token-bearing API URL.
    return "failed";
  }
}
