# Try-soon burndown bot

A weekly GitHub Actions job (`.github/workflows/try-soon-burndown.yml`, Sundays 14:00 UTC) that works through the `#try-soon` backlog one finding at a time.

1. **plan** picks the next finding: plain `#try-soon` verdict, a Kickstarter guide, not in `applied.json`, not dismissed and without a finished Lab experiment. Kickstarters with concrete commands go first, then the oldest. Claude turns the kickstarter into a smoke-test plan (steps plus one check command). If it needs an account, key, hardware or a GUI, the plan is marked unrunnable and the next candidate is tried (up to `BURNDOWN_MAX_PLANS`, default 3 per runnable finding wanted). A planning error leaves the finding in the queue.
2. **execute** runs the plan in a fresh `git init` directory with a scrubbed environment, 10 minutes per step and 40 minutes in total. This job has no secrets, no token permissions and no npm cache, because the commands come from finding text.
3. **record** saves a `Try` review, creates or reuses the finding's Lab experiment and completes it as `passed`, `failed` or `inconclusive` (unrunnable), with the Actions run URL as evidence. Passes are added to `ai-memory/tech-radar/applied.json` with a `[burndown bot]` note. An existing human entry is never overwritten.

Run it by hand from the Actions tab. Manual runs default to a dry run, which plans and executes but writes nothing. Set **batch** (up to 10) to work through the backlog faster; each finding still gets its own 40 minute budget.

## Setup

| Name | Kind | Value |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | secret | Used only by the plan job |
| `RADAR_AUTH_TOKEN` | secret | Same value as the service's `AUTH_TOKEN` |
| `AI_MEMORY_TOKEN` | secret | Fine-grained PAT with Contents read/write on `ai-memory` |
| `RADAR_URL` | variable | Public base URL of the Radar service |
| `BURNDOWN_MODEL` | env (optional) | Planner model, defaults to the repo's research model |

## Known limits

- This repository is public, so run logs and transcripts (the evidence links) are public. They contain only kickstarter commands and their output.
- The record job trusts the result file from the execute job. Code run during execute could in principle fake a pass, so treat a `[burndown bot]` entry in `applied.json` as "the smoke test passed", not as a human review.
- A pass proves the tool installs and does its core thing on a clean Linux runner. It does not prove it is useful for the target project.
