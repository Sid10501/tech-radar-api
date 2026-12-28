# Research inbox

Open **Research inbox** at `/lab#inbox` after deploying the API. Use one writer with `AUTH_TOKEN`, persistent `LAB_STATE_DIR` storage outside the archive and HTTPS. Every integration starts off. You can enable any one independently.

Select a story to read its takeaway and suggested test. Search by headline or filter by source. **Open original in Gmail** is optional and goes to the specific issue in the connected account when the sender supplied a message ID and the server knows the mailbox. X links go to the source post. Treat reports as claims until verified.

**Plan this test** fills in a private experiment. Edit the test, set a measurable goal and save it. The inbox can then reopen the saved experiment. Inbox items expire after 14 days. Saved experiments retain the selected text until edited, stay private and have no publish action. This flow makes no paid requests. The separate [idea planner](idea-automation.md) uses eligible archive findings.

## Optional project research

Set `PROJECT_RESEARCH_MODE=local` and restart. Open **Research inbox** and expand the suggested tests above the reader. Select a story to read it in place, or the linked finding to check the archive. **Plan private test** fills in the project, finding, proposed comparison and measurable goal. Review the assumptions and save if useful. To disable this pass, remove the setting or set it to `off`.

On opening or refreshing the inbox, the owner browser separately requests `GET /api/lab/inbox/research`. This uses the existing memory checkout and its usual sync policy. Matching runs locally, without sending inbox text to a model, external search, Telegram or the archive. No background service or additional tokens are needed. The ordinary reader stays usable if the checkout fails.

The matcher requires a Markdown table under `## Active Projects` in `GLOBAL_MEMORY.md`. Use columns `Project`, `Stack` and optionally `Status`. When the status column exists, only rows beginning with “Active” qualify. The name must match the finding’s target project, ignoring case. Stack details and status prose stay on disk and never appear in a suggestion.

A match needs a current story and a published, non-retryable finding about the same topic. The six local checks cover coding agents, speech and video extraction, product demos, writing and design, model costs and invoicing. Each suggestion cites the matched words on both sides. An X query or suggested next step cannot create a match. Already applied findings, dismissed or bookmarked findings and stories already linked to saved experiments are excluded. Radar shows up to three tests, prioritizing topics from more distinct newsletter domains or X handles. A repeated headline or multiple stories from the same source count once within a topic. These are topic overlaps, not independent confirmations. The proposed thresholds are editable starting points.

## 1. Read selected newsletters

Use a standalone Google Apps Script owned by the mailbox owner. Radar never needs a Google access token. The Gmail read-only permission covers the whole mailbox. The script limits what it reads by query and exact mailbox checks. Review its source and keep the project private.

1. List only the exact newsletter addresses you want to include. Prefer dedicated newsletter senders over addresses that also deliver account or billing notices. Each alias needs its own entry. A single mailbox may send several editions.
2. Set `NEWSLETTER_SENDERS` (comma-separated) and a separate high-entropy `NEWSLETTER_TOKEN` on the API. Generate a random secret of at least 32 printable non-space ASCII characters. Never use the owner password. Restart the API.
3. In [Google Apps Script](https://script.google.com/home/start), create a standalone project. In Project Settings, show the manifest file. Replace the contents of [Code.gs](../../integrations/newsletters/Code.gs) and [appsscript.json](../../integrations/newsletters/appsscript.json) in the project with the versions from this repository. The manifest enables Gmail API v1. If using a standard Google Cloud project, enable Gmail API in that project as well.
4. In Script Properties, add `NEWSLETTER_SENDERS`, `NEWSLETTER_TOKEN` and `RADAR_URL` (your own HTTPS service origin, without a path). Keep secrets out of the code. The server allowlist must include the script's senders. For direct links set the script property `RADAR_MAILBOX` to `personal` or `professional` for the account running it. Set the corresponding address in `RADAR_GMAIL_PERSONAL` or `RADAR_GMAIL_PROFESSIONAL` on the server. Only the authenticated inbox constructs the Gmail URL.
5. Run `previewNewsletters` and authorize the script. Check the match counts in sender order in the execution log. This step reads sender metadata only and sends nothing to Radar.
6. Run `syncNewsletters` once. Check the private inbox, then add a daily time-driven trigger for that function if the results are useful. For a second mailbox, repeat with a separate private project under that account and its own subset of senders. For a single owner, configure the same dedicated ingestion secret on both.
7. To stop, remove the trigger and revoke script access. Unset the API token and restart the service to disable all ingestion. Rotate the token in both places if it leaks.

Each sync checks up to 100 candidates from the last seven days. Gmail may include aliases in search results. The script first asks for only the receipt time and From header. It skips missing or ambiguous senders, unlisted aliases and out-of-range messages before requesting a subject or snippet. It checks the sender again before delivery. Radar independently checks the sender against its own list before saving.

The script selects up to 50 usable previews and submits batches of 20 or fewer. It requests no message bodies, recipients, attachments or raw MIME. The POST contains sender, timestamp, subject and short Gmail snippet. With a mailbox configured it also includes the mailbox label and Gmail message ID. The script only collects previews. A separate authorized importer can optionally supply a headline (132 characters), insight (600) and nextStep (350) distilled from the specific issue. Use one scheduled importer per account. The preview alone may be incomplete. It leaves read status unchanged. A matching From address cannot prove authorship. Snippets may contain personal prose despite filtering. Radar never follows embedded newsletter links.

`POST /api/intake/newsletters` uses the dedicated bearer token. HTTP 202 acknowledges the batch without revealing which issues were accepted. Same sender, normalized subject and UTC date count as one issue. A later import can fill missing notes and message references without duplicating the story. Dismissal applies in Radar only. Repeated syncs skip dismissed items until expiry.

## 2. Search public X posts

Obtain an X developer app token with access to [recent search](https://docs.x.com/x-api/posts/recent-search/introduction). Check current pricing and account limits first. Set `X_BEARER_TOKEN` and choose a mode.

| Mode | What happens |
| --- | --- |
| `X_RESEARCH_MODE=off` | No X requests |
| `manual` | Enter a topic in the owner inbox and press **Search X once** |
| `daily` | Rotate through `X_RESEARCH_TOPICS`, one topic per UTC day, checking at startup and hourly |

Use up to 30 comma-separated topics, for example `AI invoicing,video captions,coding agent`. Each topic is one to six words with a total length of 2–60 characters. Optional `X_RESEARCH_HANDLES` narrows the search to up to ten accounts. Only configured topics or words you enter go to X. Never enter confidential text.

One request per UTC day is shared between manual and scheduled searches. Errors consume the slot. The app checks up to ten recent English posts, skips reposts, filters for practical cues and keeps up to three leads with links back to X. The request limit is independent of X's per-result billing. No posting, liking or direct messages.

## 3. Optional private Telegram digest

Use a private chat with the bot. Set `TELEGRAM_BOT_TOKEN`, matching positive `TELEGRAM_CHAT_ID` and `TELEGRAM_USER_ID`, `RADAR_URL` (HTTPS origin) and `SOURCE_DIGEST_HOUR_UTC` (0–23). Restart the service. Leave the hour unset to disable digests.

The service checks hourly, starting on launch. At or after the chosen hour it can make one attempt per UTC day if there are new matches. A successful digest covers the current batch and sends up to three locally written questions. Repeated questions wait seven days. The button opens the authenticated Lab. The digest omits message text, senders, post text, handles and search terms.

## Private storage

The inbox stores up to 300 entries under `LAB_STATE_DIR/inbox`. Entries expire 14 days after their source date. Expired items are hidden on read, then removed from disk during the next update or hourly sweep while the service runs. The store includes short text, sender domains or public authors, post links, the latest search status, and hashes for deduplication and delivery. Protect the volume and any backups. Clearing it also clears daily reservations and dismissal history.

## Monthly allowance for new automation

The owner inbox shows USD reserves for the current UTC month. Set `AUTOMATION_MONTHLY_CENTS` to a whole number from 0 through 2000. The default and maximum are 2000 ($20). Zero pauses new billable requests. Use a single API writer and preserve the Lab volume. This allowance covers the planner, X and follow-up GitHub research, including manually requested X searches and idea drafts. Existing direct research, hosting and separate weekly GitHub Actions are outside this additional allowance.

Each X request reserves 25 cents for a single page of up to ten posts and ten authors. Each Claude request reserves at least 25 cents, with a larger hold for long requests. The planner and automatic GitHub agents accept Sonnet 4.6 and Haiku 4.5 only. Each fallback requires its own reservation. Failed calls retain the reservation. If a provider changes rates, review the bounds before enabling it. These are conservative estimates rather than invoice data. Keep provider-side limits enabled and disable automatic credit purchases.

Check [X read rates](https://docs.x.com/x-api/getting-started/pricing) and [Claude rates](https://platform.claude.com/docs/en/about-claude/pricing) before changing models or page sizes.

## Scheduled Gmail connector

The private automation runs a copy of `integrations/newsletters/sync.py` with Python 3.11+ in a persistent workspace. Provision only the dedicated intake credential in `/workspace/.private-radar/newsletter` (private directory mode 0700, file mode 0600). Keep this directory outside Git and all served roots. Reprovision it if the workspace is replaced or the credential rotates. No Railway session or owner token is needed at runtime. Supply JSON through stdin. Both the helper and the server enforce sender restrictions. Requests retry transient failures and refuse redirects.

After a complete search and acknowledgment of every batch, submit a separate completion record per account, for example `{"mailbox":"personal","submitted":0}` on an empty day. Never send a completion record after a partial search or a failed write. Each receipt replaces only that mailbox’s last check. The server records its own time. Submitted counts include duplicates and may include items the server filtered. The bridge cannot read the inbox or infer whether an issue already exists.

Open **Research inbox → Sources & budget** to see the latest checks. A check older than 36 hours shows as overdue. If a check is missing, inspect the automation run and retry the same two-day search. Do not widen the sender list.
