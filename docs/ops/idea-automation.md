# From links to experiments

## Collect links

Send the bot up to five space- or newline-separated public URLs, for example:

```
/batch https://github.com/owner/project https://example.org/article
```

Preview validates links and reports duplicates by position. No research starts. Resend the list with `/batch run` to submit valid links. Use a single submission for routing overrides and retries. In groups, set `TELEGRAM_USER_ID` to the owner's ID.

Set `TECH_RADAR_AUTO_GITHUB_CHILDREN=1` to research one linked GitHub project after a successful parent run. Values 1 through 3 are supported. Each service startup can also take up to that many outstanding GitHub links from INBOX. Already claimed, interrupted jobs resume independently. Other links stay queued. A child uses public metadata and cannot start another generation of runs.

These are standard research jobs with their own model costs. Five submissions could mean five additional jobs at a limit of one. Restart recovery adds to this total. Set the limit to 0 to stop picking up new children.

## Plan one small test

1. Use one API writer, persistent Lab storage, and an owner `AUTH_TOKEN`. Unlock `/lab` and expand **Idea planner**. With `IDEA_AGENT_MODE=off` the shortlist is available without a model call.
2. Set `ANTHROPIC_API_KEY` and choose `manual` to request a draft from a finding or type a private idea. The provider receives the selected title and summary or your typed idea. Keep credentials and sensitive data out of prompts.
3. Choose `daily` to plan the first eligible finding at startup or during hourly checks. Owner **Try** reviews come first. Other candidates need both **Create task** and **#try-soon**. Candidates must be published and have repository or documentation evidence. Duplicates, gated or retryable items, previous drafts, applied work, linked experiments, bookmarks and dismissals are skipped.
4. Check the example, baseline, success threshold and reason to stop. For a finding, **Mark Try and save private experiment** checks eligibility again and creates a planned Lab experiment. Free-text drafts can be copied. The planner never executes a command or posts an outcome.

Both enabled modes share **one planner attempt per UTC day**, including timeouts and invalid answers. No automatic same-day retries. Empty queues cost nothing. The reservation and draft live in `LAB_STATE_DIR/ideas` with Lab storage defaulting to `RUN_STATE_DIR/lab`. The panel shows the latest 14 attempts. Preserve the directory across restarts. Set the mode to `off` and restart to pause drafting.

## Owner API

Use the same owner authentication as the Lab dashboard. All examples below are request bodies.

| Request | Purpose |
| --- | --- |
| GET /api/lab/ideas | Preview candidates, usage and recent drafts |
| POST /api/lab/ideas | Send one of `{"next":true}`, `{"findingId":"example.md"}` or `{"idea":"Compare two ways to find missed invoices"}` |
| POST /api/lab/ideas/accept | Send `{"date":"2026-01-15","decision":"Try"}` with the draft's UTC date to save a linked experiment |

The [weekly smoke test](try-soon-burndown.md) has its own schedule and budget. An installation check alone cannot establish whether a proposed experiment saved anyone time.
