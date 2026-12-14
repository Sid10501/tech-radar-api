# Radar visual reading — December 13, 2026

The production implementation adds a separate visual-reading step to technology and auto-routed videos. It sends at most eight existing sampled frames to Claude Sonnet 4.6 and preserves OCR and transcripts. It does not replace the downloader or claim to read every frame.

## Same-file verification

Four frozen benchmark videos were checked by SHA-256 and processed with the final reader prompt and validation. All four real API calls completed with eight frames each. The selected identifiers below come from the independent reference frozen before the earlier parser comparison.

This measurement searches raw transcript plus OCR, then the same evidence plus visual observations. It measures selected-identifier presence, not the quality of generated research notes, overall accuracy, hallucination rate, or speech recognition. It is a different measurement from the earlier published comparison of generated notes.

| Video | Before | With visual reading | New selected identifiers | Reader time | Input/output tokens |
| --- | --- | --- | --- | --- | --- |
| Web motion tools | 4/8 | 5/8 | github.com/tengbao/vanta | 28.890 s | 12,838 / 1,041 |
| Cicada meeting app | 4/7 | 6/7 | github.com/wquguru/cicada; Zoom | 26.488 s | 12,838 / 913 |
| Silent Radar screen recording | 8/8 | 8/8 | None; existing identifiers preserved | 29.405 s | 12,598 / 1,280 |
| Long tutorial | 2/3 | 3/3 | Claude | 34.984 s | 5,958 / 1,199 |
| Total | 18/26 | 22/26 | Four additional selected identifiers | | 44,232 / 4,433 |

The four reader calls cost an estimated $0.199191 at [Anthropic's published standard rates](https://platform.claude.com/docs/en/about-claude/pricing) of $3/M input and $15/M output tokens. This excludes extraction, downstream research, earlier debugging calls, and the deployed smoke check; it is not an invoice measurement. Reader latency excludes extraction and downstream research.

Missing: the selected Lenis, GSAP and React Bits repository URLs, plus ElevenLabs in the Cicada clip. Eight frames can miss brief details. Existing evidence is retained, but this small convenience sample does not establish performance on all videos. There is no independent audio reference and no claimed word-error rate.

## Integration checks

- 598 automated tests across 46 files pass; TypeScript build and infrastructure type check pass.
- A separate branch review identified channel mislabeling, unreadable-frame handling, empty finance handoffs, disabled-reader fallback, sensitive text redaction, and truncated PNG validation. Each was fixed with regression coverage.
- Visual observations have their own dashboard and finding evidence channel; they cannot count as transcript or OCR text.
- Blank/unreadable results cannot independently trigger research. Auto-routed finance with only model visual evidence requires review instead of submitting an empty finance handoff.
- The reader accepts only bounded PNGs inside the managed extraction directory, rejects symlinks and incomplete images, and checks model frame indices. Common credentials, sensitive URL parameters and local paths are redacted from returned observations. Pattern-based redaction is not a guarantee against every possible secret.
- Silent videos skip transcription when the audio probe confirms no audio stream.
- Provider errors preserve existing evidence. `VIDEO_READING_ENABLED=0` disables the new call and restores the previous fallback behavior.

## Evidence and reproducibility

Local run artifacts are under `.radar-visual-reading-20261213/final/`: the four validated results, raw provider responses, and `evaluation.json`. Source files and frozen labels remain in `.radar-comparison-20261213/`. These files are not checked into the service because they contain media, local paths, and diagnostic material. Source hashes:

```
web-motion    3188b7960acea6191aacc2bbfa9fb4e891b2d870656b4182a0c93afe49bd2908
cicada        f908e5e679af2d085b2c599a26c1c9ff00f7151a96cf2ea1080cf025280bec09
radar-capture c2592b3e8aa653c937f8211da79298323c7fd5daa1b2137fcfc7e777eb016d12
long-tutorial 60ef35ec44f6bcb44ecd9aa16b6c3da3023d7620a0029466354ee8807ab7127c
```

An owner can run `node scripts/verify_video_reading.mjs` in the deployed container with stdin JSON containing one to eight public PNG frames (`base64` and `timestamp_ms`). It invokes the actual reader, checks that observations reach the research prompt and OCR is retained, and reports link candidates. It uses the configured Anthropic key, makes a paid request, cleans up its temporary images, and does not publish a finding or send notifications. Release and container verification results are recorded in the public experiment after deployment succeeds.
