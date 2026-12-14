# Video Reading Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add measured visual evidence to Radar's video research and deploy it.
**Architecture:** A bounded Anthropic image reader produces separate timestamped observations. The runner invokes it before content validation and link enrichment for technology/auto videos; research and finding composition consume the observations as untrusted evidence.
**Tech Stack:** TypeScript, existing Anthropic SDK/Zod, Python FFmpeg probe, Vitest, Railway.
**Spec:** docs/superpowers/specs/2026-12-13-video-reading.md

## Global Constraints
- Preserve transcript and OCR; no downloader replacement or new runtime dependency.
- Eight frames, 2 MiB each, 16 MiB total, 2400 output tokens, 45 seconds, zero retries.
- Existing Anthropic provider; do not retry the depleted OpenAI account.
- No secrets or local paths in observations, logs or public reports.

## Review Focus
- Nonempty OCR must not suppress reading; disabled/provider failures must preserve usable text.
- No-text silent files must reach reading; no audio must not invoke Whisper.
- Duplicate, invalid, oversized or outside-directory images must not be transmitted.
- Model frame indices must map only to images actually sent; fabricated timestamps are rejected.
- Pure finance/photo behavior stays unchanged; stale prewrapped OCR cannot shadow new observations.

### Task 1: Reader and pipeline integration
**Files:** src/videoReading.ts, src/extract.ts, src/runner.ts, src/lib/extractForLlm.ts, src/agents/research.ts, src/linkEnrichment.ts, src/compose.ts, scripts/extract_post.py, related test files.
**Interfaces:** withVideoReading(extract, {workDir, transport?}) returns ExtractResult with video_reading; videoReadingText(extract) formats bounded timestamped observations for downstream consumers.
- [x] Write tests for the five review focus cases and watch failures.
- [x] Implement reader, integration and silent-audio handling.
- [x] Run targeted tests, full npm test, npm run build and npm run check:infra.
- [x] Commit feature and configuration documentation.

### Task 2: Real verification and release
**Files:** docs/benchmarks/video-reading-2026-12-13.md; local evidence artifacts outside repository.
- [x] Run production reader with real sampled frames from the four benchmark files; record raw responses, usage, durations, exact recovered identifiers and failures.
- [x] Obtain fresh branch review and fix important findings with regression tests.
- [ ] Publish and merge PR, verify Railway deployment SHA, and run the reader in the deployed container without publishing duplicate research findings or sending Telegram messages.
- [ ] Update the existing Lab experiment with honest implementation/test results, verify public readback, and report remaining limitations.

## Execution notes
The existing user instruction authorizes implementation and deployment; no additional design/merge approval gate is needed. The existing Claude provider is chosen because research already uses it and the optional OpenAI comparison was blocked by credits.

Final same-file verification recovered 22/26 selected identifiers versus 18/26 in existing transcript/OCR. All four live calls completed. Independent review findings were fixed with regression tests; 598 tests, build and infrastructure checks pass. Deployment and public readback remain the release gates below.
