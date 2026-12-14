# Sid's verdicts and screen-recording clips

## Recording a verdict

After trying a finding, add (or update) its entry in `ai-memory/tech-radar/applied.json`:

```json
"2026-12-13-video-by-agenticjames.md": {
  "appliedAt": "2026-12-20",
  "link": "https://sidharthgrover.com/radar/2026-12-13-video-by-agenticjames",
  "note": "Put Tailscale on the Mac and the Railway box; reached the radar dashboard from my phone without exposing it.",
  "verdict": "recommend",
  "take": "Ten minutes to set up and I stopped thinking about it. Would use again."
}
```

- `verdict`: `recommend` (how I used it, would use again), `mixed`, or `skip` (honest "not for me").
- `take`: first-person thoughts, shown publicly as a quote. Optional.
- `note`: what actually happened. Required for the portfolio to show it.
- `link`: proof — a repo, a post, a clip. Required.

Unknown verdicts are ignored, so older entries keep working. The public feed passes both fields
through on `applied`; the portfolio's "Tried it: Sid's verdicts" section groups them. Public Lab
experiments also show there: passed → recommends, inconclusive → mixed, failed → not for me.

## Turning a screen recording into assets

Record with Cmd+Shift+5 (no need to be tidy: idle stretches are cut), then on the Mac:

```bash
brew install ffmpeg   # once
scripts/radar-clip.sh ~/Desktop/Screen\ Recording.mov tailscale-phone-access
# with voice-over in your ElevenLabs voice:
export ELEVENLABS_VOICE_ID=<your voice id>
security add-generic-password -a "$USER" -s elevenlabs -w   # once; prompts for the key
scripts/radar-clip.sh rec.mov tailscale-phone-access --narrate script.txt
```

Outputs land in `~/Movies/radar-clips/<slug>/`: `clip.mp4` (16:9), `vertical.mp4` (9:16),
`preview.gif`, `poster.jpg`, and `narrated*.mp4` when narrated. Set `ELEVENLABS_MODEL` to change the
voice model (default `eleven_multilingual_v2`).
