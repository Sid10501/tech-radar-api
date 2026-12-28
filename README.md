# tech-radar-api

Stop saving posts you'll never read. Send a URL to a bot and get back a structured research finding committed to your knowledge base — what the tool actually is, whether it's worth your time, and a concrete implementation idea for your specific projects.

Built by [Sidharth Grover](https://github.com/Sid10501). Self-host it and point it at your own knowledge base.

---

## What it does

You send a TikTok, Instagram, YouTube, or public Google Drive PDF URL. Within a few minutes:

1. **Extracts** the caption, hashtags, transcript, or document text from the source (yt-dlp + faster-whisper + pypdf)
2. **Researches** the technology — GitHub stars, license, last activity, alternatives (Claude + GitHub API)
3. **Reads your personal knowledge base** and writes an implementation idea grounded in your actual projects and stack (second Claude agent)
4. **Commits** a structured markdown finding to your `ai-memory` repo

The finding tells you what to think about a tool, not just what the tool is.

---

## How to submit URLs

Four ways, pick whichever fits your workflow:

- **iOS Shortcut** — one tap from the share sheet while you're scrolling. See [shortcuts/README.md](shortcuts/README.md)
- **Telegram bot** — send URLs directly to a bot, get notified when the finding is ready
- **Web UI** — paste and click at your deployed URL
- **REST API** — `POST /runs` with a JSON body

---

## From links to experiments

Open the owner [research inbox](docs/ops/source-inbox.md) to group selected Gmail newsletters and public X posts into questions worth testing. All integrations are off until configured.

Preview up to five links in Telegram with `/batch`, then send `/batch run` with the same links to start research. In the owner workspace at `/lab`, open **Idea planner** to see which findings could become experiments. The shortlist is free to preview. Automatic follow-up and paid idea drafting are opt-in. See [intake and idea automation](docs/ops/idea-automation.md) for limits and setup.

## How it works

```
URL
 │
 ▼
[extract]    yt-dlp + faster-whisper + pypdf → title, caption, hashtags, transcript/document text
 │
 ▼
[research]   Claude + GitHub API → what it is, stars, license, comparisons
 │
 ▼
[implement]  Claude reads your ai-memory → personalized implementation idea
 │
 ▼
[compose]    Markdown finding assembled
 │
 ▼
[git push]   Finding committed to your ai-memory repo
```

One run at a time — the pipeline serializes through a single queue so git pushes don't race.

---

## Example output

```markdown
# Udeler — Cross-Platform Udemy Course Downloader

**Source:** Instagram · @harry · 2026-05-04
**Tags:** instagram, #tools, #dev

## TL;DR
Udeler is an open-source desktop app for downloading Udemy courses for offline use...

## What it actually is
- Stars: 6,847 · License: GPL-3.0 · Archived: no
- Compares to: youtube-dl, yt-dlp (web), Motrix

## Fit for you
- Target project: Finance Assistant
- Could replace the manual export step in your lesson pipeline...
- Verdict: `#try-soon`

## Implementation Idea
...
```

---

## Setup

### 1. Fork this repo

```bash
git clone https://github.com/Sid10501/tech-radar-api
cd tech-radar-api
npm install
```

### 2. Set up your ai-memory repo

The pipeline commits findings to a git repo you control. Use [Sid10501/ai-memory](https://github.com/Sid10501/ai-memory) as a template, or create your own with this structure:

```
ai-memory/
  GLOBAL_MEMORY.md       ← the agent reads this: your stack, projects, preferences
  domains/
    webdev.md            ← optional tech stack detail
  tech-radar/
    INBOX.md             ← pipeline writes run status here
    INDEX.md             ← pipeline writes a finding index here
    findings/            ← markdown findings land here
    applied.json         ← optional: marks findings you actually adopted
```

`INBOX.md` and `INDEX.md` each need this sentinel line for row insertion:

```markdown
<!-- new rows inserted above this line -->
```

`applied.json` is an optional JSON object keyed by finding filename. Each entry needs `appliedAt` and `link`, plus an optional `note`; the public feed exposes it as `applied` on matching findings (`null` otherwise). A missing or corrupt file degrades to `applied: null` for all findings:

```json
{
  "20260615-video-by-shawnchee.md": {
    "appliedAt": "2026-07-06",
    "link": "https://github.com/you/your-project",
    "note": "adopted the rubric"
  }
}
```

### 3. Create a deploy key

```bash
ssh-keygen -t ed25519 -f ~/.ssh/tech-radar-deploy -C "tech-radar-api"
# Add the .pub file as a deploy key with write access to your ai-memory repo
# Then base64-encode the private key:
base64 -i ~/.ssh/tech-radar-deploy | tr -d '\n'
```

### 4. Set environment variables

Copy `.env.example` to `.env`:

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | Yes | Your Anthropic API key |
| `AI_MEMORY_REPO` | Yes | SSH URL of your ai-memory repo |
| `GIT_DEPLOY_KEY_B64` | Yes | Base64-encoded SSH private key with write access |
| `AUTH_TOKEN` | Required in production | Owner browser/admin credential; accepted by `POST /runs` as a cookie or bearer for the dashboard and iOS Shortcut |
| `STOCKBOT_DISPATCH_TOKEN` | For StockBot dispatch | Dedicated service bearer protecting `POST /runs` and service uploads; do not expose it to browsers or Shortcuts |
| `OWNER_NAME` | No | Your name — used in agent prompts (default: `the developer`) |
| `TARGET_PROJECTS` | No | Comma-separated list of your projects for the implementation agent |
| `AI_MEMORY_REPO_URL` | No | Public HTTPS URL of your ai-memory repo (for finding links in the UI) |
| `AI_MEMORY_LOCAL_DIR` | No | Where to clone ai-memory (default: `/tmp/ai-memory`) |
| `GITHUB_TOKEN` | No | Raises GitHub API rate limit from 60 to 5000 req/hr |
| `YOUTUBE_API_KEY` | No | Uses the official YouTube comments API before scraper fallback |
| `YOUTUBE_MAX_COMMENTS` | No | Bounded YouTube comment capture, 0-50 (default: 0) |
| `GOOGLE_DRIVE_MAX_BYTES` | No | Public Drive download cap in bytes (default: 25 MB) |
| `PDF_MAX_PAGES` | No | PDF text extraction page cap (default: 20) |
| `PDF_MAX_CHARS` | No | PDF text extraction character cap (default: 20000) |
| `TELEGRAM_BOT_TOKEN` | No | From [@BotFather](https://t.me/BotFather) |
| `TELEGRAM_CHAT_ID` | No | Your chat ID — enables notifications and two-way control |
| `TELEGRAM_USER_ID` | Recommended | Owner user ID; both chat and user must match when configured |
| `TELEGRAM_WEBHOOK_SECRET` | No | Random string to verify Telegram webhook requests |
| `MEDIA_UPLOAD_DIR` | For Telegram files | Private media directory (default `/tmp/tech-radar-media`) |
| `EXTRACTION_WORK_ROOT` | No | Dedicated managed root for temporary extraction artifacts (default: `$TMPDIR/tech-radar-extraction`) |
| `RUN_STATE_DIR` | Required in production | Durable accepted-run/callback records; production rejects missing, default, or temporary paths |
| `STOCKBOT_API_URL` | For finance | StockBot base URL |
| `STOCKBOT_SERVICE_TOKEN` | For finance | Dedicated Radar → StockBot bearer service token |
| `STOCKBOT_CALLBACK_SECRET` | For finance | Shared HMAC-SHA256 callback secret |
| `STOCKBOT_DETAIL_BASE_URL` | No | StockBot result deep-link base |
| `STOCKBOT_TIMEOUT_MS` | No | Handoff timeout (default 10000 ms; maximum 30000 ms) |
| `STOCKBOT_UPLOAD_SECRET` | For direct browser upload | HMAC secret for StockBot-issued upload tickets |
| `STOCKBOT_UPLOAD_ALLOWED_ORIGINS` | For direct browser upload | Exact comma-separated StockBot dashboard origins; wildcard and credentials are not allowed |
| `ROUTER_MODEL` | No | Model used only when deterministic routing is inconclusive |
| `RADAR_MODEL` | No | Research and implementation agent model (default `claude-sonnet-4-6`) |
| `RADAR_FALLBACK_MODEL` | No | Model tried once when the primary is overloaded, rate limited, failing or retired (default `claude-haiku-4-5`; `none` disables) |
| `PUBLIC_FEED_ALLOWED_ORIGINS` | No | Comma-separated exact origins granted CORS access to `/api/public/*` (no wildcard; empty = no CORS) |
| `PUBLIC_SITE_RADAR_BASE` | No | Base URL for RSS item links, e.g. `https://your-site.dev/radar` (default: the request origin) |
| `PORT` | No | HTTP port (default: `3000`) |

### Retrying failed runs

`POST /api/admin/retry-failed` (owner auth) lists URLs whose latest INBOX row is still `failed`, grouped by reason (`provider_credits`, `provider_unavailable`, `agent_budget`, `tiktok_photo`, `extract`, `unrecorded`, `other`). It is a dry run unless the body sets `"dryRun": false`. Optional `limit` (1-50, default 10) and `reasons` filter, e.g. `{"dryRun": false, "reasons": ["provider_credits"]}` after topping up credits.

### 5. Run locally

```bash
npm run dev
# Open http://localhost:3000
```

### 6. Deploy to Railway

[![Deploy on Railway](https://railway.app/button.svg)](https://railway.app)

```bash
railway login
railway link
npm ci
npm run check:infra
railway config plan
railway config apply
railway up
```

Set all env vars under **Variables** in the Railway dashboard. `Dockerfile` and `.railway/railway.ts` are preconfigured for the existing production service. Use Railway CLI 5.77.2 or newer. The named IaC partial preserves the existing 5 GB data volume at `/data` and leaves environment variables managed in the dashboard. Review every plan before applying; it must not detach or delete the volume. For a new Railway project, adapt the service, volume, and region declarations first.

Infrastructure changes require `railway config apply` before `railway up`; uploading source alone does not apply the TypeScript configuration. The legacy `railway.json` configuration has been retired. The published `railway` 3.20.3 SDK is missing the CLI's `variables.managed` type, so the declaration contains a targeted, documented type exception checked by CI.

For legacy environments with a stored Config File path, run `railway config migrate cutover --service tech-radar-api` before deploying the deletion of `railway.json`. No cutover is needed when `railway config migrate status` confirms that no service reads Config as Code, as verified for production during this migration.

YouTube extraction uses the container's Node runtime and the EJS helper bundled by
`yt-dlp[default]==2026.11.23`. The Python downloader and CLI metadata/subtitle
fallbacks explicitly enable Node when it is on `PATH`. Local bootstrap checks for
the matching yt-dlp version and helper package before reusing installed dependencies.
See [yt-dlp's runtime documentation](https://github.com/yt-dlp/yt-dlp/wiki/EJS).

OCR samples remain bounded by `OCR_MAX_FRAMES` and cover the video's duration.
For clips up to 120 seconds, Radar scans small thumbnails for scene changes and
sustained fine detail above the lower captions. Within each time segment it can
favor an opening screen, avoid a transition or select a clearer shot of text.
The scan takes at most 15 seconds or half of `OCR_FFMPEG_TIMEOUT_SEC`,
whichever is smaller. Longer clips and failed scans use uniform sampling.
Timestamps come from decoded frames.

On December 26 the updated sampler and structured reader together recovered
26 of 26 selected names and links across the same four [comparison videos](https://www.sidharthgrover.com/research/video-comparison-20261213/sampler-results.json),
up from 22. These clips informed the changes. This checks presence in the
combined evidence, and does not measure accuracy on new videos.

Preview-image OCR is explicitly labeled when no video was acquired. These
limitations are passed to research and retained in the finding's extraction
warnings, which the dashboard displays. An `ok` extraction status means useful
evidence was recovered, not necessarily a complete video.

Key variables to set (see `.env.example` for full list):

| Variable | Required | Purpose |
|----------|----------|---------|
| `ANTHROPIC_API_KEY` | Yes | Claude API |
| `AI_MEMORY_REPO` | Yes | SSH URL of your ai-memory repo |
| `GIT_DEPLOY_KEY_B64` | Yes | SSH deploy key (base64) |
| `AUTH_TOKEN` | Required in production | Protects browser/admin APIs; production startup fails when it is empty or unset |
| `STOCKBOT_DISPATCH_TOKEN` | For StockBot dispatch | Protects `POST /runs` and service uploads |
| `RUN_STATE_DIR` | Yes in production | Non-temporary persistent volume for run and callback state |
| `GITHUB_TOKEN` | Recommended | GitHub API (5000 req/hr vs 60) |
| `YOUTUBE_API_KEY` | Optional | Official YouTube comments fetch before yt-dlp fallback |
| `YOUTUBE_MAX_COMMENTS` | Optional | Bounded YouTube comments captured per video |
| `GOOGLE_DRIVE_MAX_BYTES` | Optional | Public Drive download cap in bytes |
| `PDF_MAX_PAGES` | Optional | PDF text extraction page cap |
| `PDF_MAX_CHARS` | Optional | PDF text extraction character cap |
| `WHISPER_MODEL` | Optional | Transcription quality: `tiny`/`base`/`small` |
| `AI_MEMORY_REPO_URL` | Optional | Makes finding links in Telegram clickable |
| `OWNER_NAME` | Optional | Your name in agent prompts |
| `TARGET_PROJECTS` | Optional | Comma-separated list of your projects |
| `TELEGRAM_BOT_TOKEN` | Optional | Telegram notifications |
| `TELEGRAM_CHAT_ID` | Optional | Your Telegram chat ID |
| `PUBLIC_FEED_ALLOWED_ORIGINS` | Optional | Exact origins allowed CORS on `/api/public/*` |
| `PUBLIC_SITE_RADAR_BASE` | Optional | Base URL for RSS item links |

> **Note:** After pushing new code, use `railway up` to deploy — not `railway deployment redeploy`, which redeploys the previous image.

---

## Telegram bot setup

1. Message [@BotFather](https://t.me/BotFather) → `/newbot` → copy the token
2. Set `TELEGRAM_BOT_TOKEN` in your env
3. Send any message to your bot, then fetch `https://api.telegram.org/bot<TOKEN>/getUpdates` to get your `chat.id`
4. Set `TELEGRAM_CHAT_ID` to that value
5. Register the webhook after deploying:

```bash
curl -X POST "https://api.telegram.org/bot<TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://YOUR-RAILWAY-URL/telegram/webhook","secret_token":"YOUR_WEBHOOK_SECRET"}'
```

Bot commands: send or caption any public URL, `/stock <url>` for finance, `/tech <url>` for technology, `/status`, `/list`, `/help`. Owner-supplied videos are limited to 20 MB. Public URL media is limited to 30 minutes, and finance evidence contains at most ten securities.

Uploaded media is owner-authorized, saved under a generated filename with mode `0600`, and processed locally by Whisper/OCR without a network or `file://` bypass. For technology/auto intake, up to eight sampled frames are also sent to the existing Anthropic provider for visual reading. Video files are never forwarded to StockBot. Media, frames, OCR outputs, and sidecars are deleted after enrichment and handoff on success or failure. The StockBot owner dashboard is the upload UI; Tech Radar intentionally does not add a second dashboard upload surface.

---

## iOS Shortcut

See [shortcuts/README.md](shortcuts/README.md) for step-by-step instructions. Takes about 2 minutes. Once set up, you can trigger a research run directly from Instagram, TikTok, YouTube, or a public Drive PDF share sheet without leaving the app.

---

## API reference

### `GET /healthz`
Returns `{ ok: true }`.

### `GET /`
Web UI — submit URLs, view run history.

### `POST /runs`
Accepts either `Authorization: Bearer <STOCKBOT_DISPATCH_TOKEN>` for StockBot service dispatch, or the owner `AUTH_TOKEN` as an HttpOnly `auth_token` cookie / bearer for the dashboard and iOS Shortcut. Query-string tokens are never accepted. Keep `STOCKBOT_DISPATCH_TOKEN` server-side. Callers should send a stable `Idempotency-Key` header.

```json
{ "url": "https://www.instagram.com/reel/...", "intent": "auto" }
```

Returns `202 { "runId": "...", "deduplicated": false }`. Repeating the same canonical source and exact intent returns the active or successful run as `202` with `deduplicated: true`. A strict JSON boolean `force: true` creates a new run only after a failed, canceled/skipped, or needs-review terminal result. Technology and finance remain distinct explicit passes.

`intent` is optional and must be `auto`, `technology`, or `finance`. The URL is canonicalized and deduplicated before queueing. Finance and mixed runs send the bounded, raw-text `SocialVideoEvidenceV1` contract to StockBot at `POST /api/internal/video-evidence`; untrusted-content wrappers are added only at LLM prompt boundaries. Tech Radar does not calculate finance verdicts.

### `POST /runs/upload`

Streams one multipart file field named `file` (maximum 20 MB) plus `intent`, `origin`, `idempotencyKey`, and `analysisId`. Server-to-server callers use `Authorization: Bearer <STOCKBOT_DISPATCH_TOKEN>` and may omit `Origin`. Direct StockBot dashboard uploads use `X-StockBot-Upload-Token`: base64url compact sorted JSON claims plus a hex HMAC-SHA256 over the encoded segment. Signed browser requests must include an exact `STOCKBOT_UPLOAD_ALLOWED_ORIGINS` match, and successful responses include the matching CORS origin. Tickets expire within ten minutes, bind every multipart field and the exact streamed byte count, and are consumed only after durable run registration succeeds.

### `POST /api/internal/stockbot/completion`

StockBot completion callback. It requires `X-StockBot-Timestamp` and `X-StockBot-Signature`; the signature is lowercase hex HMAC-SHA256 over `timestamp + "." + rawBody`. The body must identify both `runId` and `analysisId`, and terminal status may include `needs_review`. The route uses an atomic `pending`/`applied` event reservation under persistent `RUN_STATE_DIR`, returns retryable HTTP 425 for an overlapping pending delivery, rolls the reservation back when application fails, updates the exact correlated run through the durable INBOX repository, and sends the Telegram result/deep link before marking the event applied.

### `GET /runs`
Returns last 50 runs.

### `GET /runs/:id`
Returns a single run by ID.

### `POST /mcp`
Read-only MCP endpoint for agents. Bearer `MCP_TOKEN` or `AUTH_TOKEN`. See [Ask my radar](#ask-my-radar-mcp-server).

### `GET /api/public/findings`
Public, sanitized finding summaries — no auth. Each item includes `applied: null | { appliedAt, link, note? }` sourced from `tech-radar/applied.json`.

### `GET /api/public/findings/rss`
RSS 2.0 feed of the 20 newest public findings (`application/rss+xml`). Descriptions include measured carousel coverage when available. Item links use `PUBLIC_SITE_RADAR_BASE` when configured and open the finding in the radar dashboard otherwise. Corrections keep the original finding GUID.

### `GET /api/public/findings/:id`
Public, sanitized markdown detail for one finding — private sections are removed.

---

## Ask my radar (MCP server)

A read-only [MCP](https://modelcontextprotocol.io) server so Claude Code, Codex or any MCP client can query your findings and ai-memory notes mid-task ("have I saved anything about Postgres MCP servers?", "what's on my try-soon list for StockBot?").

| Tool | What it does |
|---|---|
| `search_radar` | Keyword search over findings and notes (`GLOBAL_MEMORY.md`, `domains/`, `sessions/`). Filters: `scope`, `project`, `verdict`, `limit`. |
| `list_findings` | Newest-first browse with `project`, `verdict`, `tag`, `since` filters. |
| `get_finding` | Full finding by id (filename): metadata, TL;DR, links, kickstarter, fit, implementation idea; `includeMarkdown` for the raw file. |
| `read_note` | Read an allow-listed ai-memory note, or list them when called without a path. |

`search_radar` and `list_findings` also take `hideWeak` (drop failed or verdict-less captures, which otherwise rank lower), `appliedOnly` (only what `applied.json` says you used; any `verdict`/`take` there is returned too) and `includeDuplicates` (by default each duplicate group shows once, with a `duplicates` count).

Nothing writes to ai-memory, and note reads reuse the same allow-list and symlink guards as the research agent. Finding results are wrapped as untrusted content with known injection phrases redacted, because their text comes from third-party posts. Parsed findings are cached and rebuilt when a finding file or `applied.json` changes.

### Local (stdio)

Reads `AI_MEMORY_LOCAL_DIR`, else `~/.ai-memory` (the symlink `ai-memory/setup.sh` creates).

```bash
# Claude Code
npm run build   # once, in tech-radar-api
claude mcp add ask-my-radar -- node /path/to/tech-radar-api/dist/src/mcp/stdio.js
```

```toml
# Codex: ~/.codex/config.toml
[mcp_servers.ask-my-radar]
command = "node"
args = ["/path/to/tech-radar-api/dist/src/mcp/stdio.js"]
```

To run from source without building, use `/path/to/tech-radar-api/node_modules/.bin/tsx /path/to/tech-radar-api/src/mcp/stdio.ts` as the command. Add `AI_MEMORY_LOCAL_DIR` to the server env if your checkout is not at `~/.ai-memory`.

### Remote (Railway)

The deployed service exposes the same tools at `POST /mcp` (Streamable HTTP, stateless, JSON responses). It pulls the latest ai-memory before each request using the existing sync TTL. Set `MCP_TOKEN` on Railway; requests need `Authorization: Bearer <MCP_TOKEN>` (the owner `AUTH_TOKEN` also works). With neither set the endpoint returns 401.

```bash
claude mcp add --transport http ask-my-radar https://<your-railway-domain>/mcp --header "Authorization: Bearer $RADAR_MCP_TOKEN"
```

```toml
# Codex
[mcp_servers.ask-my-radar]
url = "https://<your-railway-domain>/mcp"
bearer_token_env_var = "RADAR_MCP_TOKEN"
```

## Tech stack

| Layer | Choice |
|-------|--------|
| Runtime | Node.js 24 LTS + TypeScript |
| HTTP | Fastify |
| Agents | Anthropic SDK (`claude-sonnet-4-6`) with tool use |
| Extraction | Python + yt-dlp + faster-whisper + pypdf |
| Git | simple-git |
| Validation | Zod |
| Tests | Vitest |
| Deploy | Railway (Dockerfile) |

---

## Development

Use Node.js 24 LTS to match the Docker runtime. `npm run dev` loads `.env` when present; existing environment variables take precedence. Set `HOST` and `PORT` to override the local address. Docker defaults to `0.0.0.0` so Railway can reach it.

The extractor uses `python3` from `PATH`. If using the local virtual environment, activate it first with `source tmp/venv/bin/activate`. Keep local memory and Git remotes isolated from production when testing pipeline writes.

```bash
npm run dev                                          # loads .env; hot reload on 127.0.0.1:3000
npm test                                             # run tests
npm run build                                        # compile

bash scripts/run_pipeline.sh "https://..."          # test extractor directly
```

---

## Forking

Copy `CLAUDE.example.md` → `CLAUDE.md` and `MEMORY.example.md` → `MEMORY.md`, then fill in your details. These files are gitignored — they're personal context for AI agents working on your instance.

---

## License

MIT

## Community Lab and Project Universe

Open `/lab` to capture a public GitHub issue, GitHub Discussion, or Hacker News item, review its bounded source snapshot, write a project brief, and record a measurable experiment. The editor is manual: it never treats a comment as a reproduced bug or invents a result. Select captured evidence, optionally add a real portfolio project slug and radar finding filenames, then save. New briefs start private. The publication checkbox explicitly publishes the full reviewed brief and only referenced source metadata; raw source bodies and comments stay private. Unchecking it removes the brief from subsequent public feed requests.

- `GET /api/lab`: owner-only captured evidence and briefs.
- `POST /api/lab/capture`: `{ "url": "https://github.com/owner/repo/issues/123" }`; GitHub Discussions additionally requires `GITHUB_TOKEN`.
- `POST /api/lab/briefs`: create a schema-validated brief. A completed experiment needs both a result and HTTP(S) evidence links.
- `PATCH /api/lab/briefs/:id`: full brief input plus `expectedUpdatedAt`; stale writes return 409.
- `GET /api/public/lab`: version 1 public projection, with `Cache-Control: no-store` and existing public-feed CORS policy.

Every private Lab endpoint requires `AUTH_TOKEN`, even in development. Capture only requests the fixed GitHub/HN APIs, caps response size and comments, labels partial coverage, and never renders source HTML. GitHub REST capture is unauthenticated to enforce public-only access; authenticated Discussions capture rejects private repositories. GitHub issue capture is bounded to 20 comments; Discussions to 10 parent comments/5 replies each with 20 total; HN to 12 reply requests. Only one capture runs at a time per server. Storage is limited to 500 sources, 500 briefs, and 16 MiB.

Set `LAB_STATE_DIR` to persistent private storage, or it defaults to `$RUN_STATE_DIR/lab` (temporary storage only for local development when no run directory is configured). Back up `community-lab.json`. Writes use schema validation, private permissions, atomic rename, and optimistic edit versions. Run **one API writer process** per Lab directory; file storage does not coordinate multiple replicas. Atomic rename and directory fsync support are required (macOS/Linux); unsupported filesystems fail visibly. If a save acknowledgement fails, reload before retrying because the rename may already have completed. A corrupt store fails closed and is not silently replaced. These records are separate from AI Memory git history so private drafts are not pushed into a public archive.

The portfolio `/universe` consumes `/api/public/lab` from its existing radar API setting. Connections derive from recorded project/finding/evidence IDs and saved application links. Missing or unreachable Lab data is explicitly unavailable; no sample experiments are substituted. A project/finding reference is an owner assertion and must match a real slug/filename; the API validates syntax and the portfolio omits dangling connections.

## Research and video evidence controls

### Check the public research archive

Run `npm run --silent audit:sources -- /path/to/ai-memory` to count source gaps and list a first review task for each affected public note. This local report reads the existing archive. It never starts a job, contacts a creator, calls a model or changes a finding. For deployed counts, `GET /api/public/audit` keeps the latest 15 under `audit` and adds the full public set under `archive`.

- Check incomplete slides and unresolved links first. Some posts require manual access. Repeating an extraction cannot supply a gated resource.
- The public score measures the source material. A missing transcript matters for a video. A known slide capture is assessed against its slide counts. Project fit, private verdicts and repository popularity do not affect public coverage.
- A reported tool role can cite an explicit matching caption link, including in older public notes. A linked project does not verify a capability. A claim about the whole workflow still needs its own evidence. Read-time attribution leaves archived files unchanged.
- The preview of a proposed trial is generated from public research. Keep hands-on observations in the separate application record.

Set `RESEARCH_DEEP_REVIEW=1` to add bounded primary README, release, and issue review. Collector-owned source receipts and retrieval limitations accompany each finding. Unknown metadata remains null; `source_verified` verifies an exact quotation, not upstream functionality. The research model cannot mark work locally tested, and generated implementation code stays labeled pseudocode. Checked-in dated project manifests under AI Memory `projects/` supply stack context; refresh them when dependencies or architecture change.

Set `YOUTUBE_VISUAL_ENABLED=1` to enable bounded YouTube visual acquisition; caption-first remains the default. Frame selection spans the full known duration and preserves decoded timestamps through OCR, vision evidence, and the research prompt. The synthetic benchmark in `docs/benchmarks/` measures late-frame coverage and sampling latency. Its separate twelve-source protocol must be run with labels before claiming better semantic quality or switching scrapers.

### From a finding to a deployed project

Open a finding and choose **Copy build prompt**. Paste it into your coding assistant to start an interview about the intended user, outcome and constraints. The brief supports adding to an existing repository and exploring a standalone idea. It carries the finding link, bounded source excerpts and any recorded slide coverage. Copying from the unlocked dashboard includes private fit and implementation notes. The assistant should select tools available in its environment, agree on scope, verify the result and obtain deployment approval. After publication approval, link the outcome through the applied record or public Lab brief and check the portfolio and RSS consumers.

Use the unlocked **Recovery queue** filter to review incomplete captures across the archive. The review shows the recorded evidence channels and slide measurements when available. New reports retain up to 16,000 characters per long transcript and aggregate OCR channel in the owner view. Public finding detail continues to use excerpts. A listed slide with text can still contain OCR errors; use its source link to verify exact tool names.

When a failed intake has a matching note in `tech-radar/private-recoveries/`, the owner queue shows the failure alongside its saved caption and numbered slide readings, even when the run produced no finding. **Retry research only** sends the saved evidence to the configured research model and records the result privately on the Lab volume. The retry uses the monthly automation budget. It leaves the intake status, public findings and feeds unchanged.


### Video visual reading

Technology and auto video intake now reads the existing time-distributed frames even when OCR returns nonempty text. The reader uses the existing `ANTHROPIC_API_KEY` and `claude-sonnet-4-6`; it does not depend on the optional OpenAI OCR account. Pure finance intake keeps its existing OCR repair path.

The limits are fixed: eight sampled PNG images, 2 MiB per image and 16 MiB total, 2400 output tokens, a 45-second request timeout and no retries. Files must belong to the managed extraction directory. Set `VIDEO_READING_ENABLED=0` and redeploy to disable the extra request. No additional runtime dependency is required.

Original transcript and OCR are preserved. Separate model observations carry source frame timestamps and are passed as untrusted evidence into link enrichment, routing, research and the saved finding. They can identify a repository or describe a demonstrated interface; they do not verify advertised capabilities. Runs retain `videoReading` with status, frame counts, timestamps, model, token usage when returned, and elapsed time. Missing credentials, invalid output, timeouts and unreadable frames produce explicit warnings and retain the available text evidence. Frames with no extracted text can reach the reader; confirmed silent files skip Whisper.

The feature adds one paid Anthropic request per eligible video. Actual usage is recorded when available. The reader uses structured output and retains valid observations when other frame identifiers are invalid or duplicated. Check the recorded failure reason before retrying. The eight-frame budget can miss short screens. The earlier 82-image claude-video reader comparison used a different frame budget.
