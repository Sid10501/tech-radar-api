# Try-soon burndown bot

The GitHub Actions workflow in `.github/workflows/try-soon-burndown.yml` is scheduled for Sundays at 14:00 UTC. By default it looks for one runnable finding.

1. **Plan.** Select the oldest eligible published #try-soon finding with a concrete, unchanged public Kickstarter guide. Skip applied findings, bookmarks, dismissals and linked Lab experiments, including planned ones. Claude proposes steps and a check. Planning errors leave the finding queued.
2. **Execute.** A separate job runs commands in a fresh Git directory without application secrets, token permissions or an npm cache. Each step gets up to 10 minutes and each finding gets up to 40 minutes.
3. **Record.** Recheck the guide, signed plan and owner review before saving a private Lab result. Stale results are skipped. The bot leaves applied.json and public findings alone. Only the owner can mark a tool as tried.

Manual runs in Actions default to dry run. **A dry run still pays for planning and executes commands.** It skips Lab writes. Set batch from 1 to 10 for catch-up. `BURNDOWN_MAX_PLANS` limits candidate plans to three times the batch by default, capped at 30.

## Setup

Deploy the matching API before recording results. Regenerate plans created before the change to signed plans.

| Name | Kind | Value |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | secret | Used by the plan job |
| `RADAR_AUTH_TOKEN` | secret | Same value as the service's `AUTH_TOKEN` |
| `AI_MEMORY_TOKEN` | secret | Fine-grained token with Contents read on ai-memory |
| `RADAR_URL` | variable | Public base URL of the Radar service |
| `BURNDOWN_MODEL` | optional environment variable | Defaults to the research model |

## Interpreting a result

Actions logs and transcripts in this public repository are **public**. Use only material suitable for public execution. The guard binds the plan and review snapshot. It cannot prove the output of untrusted code. Treat a pass as a signal to investigate. Test the tool against a real task before claiming a benefit.
