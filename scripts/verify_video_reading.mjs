// Owner-run smoke check: stdin contains sampled public frames, never credentials.
// Uses the deployed reader and prompt/link adapters; does not publish a finding.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withVideoReading, videoReadingText } from '../dist/src/videoReading.js';
import { buildResearchUserMessage } from '../dist/src/lib/extractForLlm.js';
import { extractLinkCandidates } from '../dist/src/linkEnrichment.js';

const chunks = []; let size = 0;
for await (const chunk of process.stdin) {
  size += chunk.length;
  if (size > 24 * 1024 * 1024) throw new Error('Smoke fixture too large');
  chunks.push(chunk);
}
const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
if (!Array.isArray(input.frames) || input.frames.length < 1 || input.frames.length > 8) throw new Error('Supply 1–8 frames');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-visual-smoke-'));
try {
  const assets = input.frames.map((frame, i) => {
    const bytes = Buffer.from(frame.base64, 'base64');
    if (bytes.length > 2 * 1024 * 1024) throw new Error('Frame too large');
    const file = path.join(dir, `frame-${i}.png`);
    fs.writeFileSync(file, bytes, { mode: 0o600 });
    return { type: 'screenshot', source: 'video-frame', path: file, timestamp_ms: frame.timestamp_ms };
  });
  const result = await withVideoReading({ url: 'https://example.com/owner-verification', platform: 'other', status: 'partial',
    title: 'Public benchmark verification', creator: null, caption: null, transcript: null, transcript_source: null,
    visual_text: 'Existing OCR retained for regression check', visual_text_source: 'ocr', hashtags: [], error: null,
    upload_date: null, raw_metadata_keys: [], duration_sec: 60, media_assets: assets,
  }, { workDir: dir });
  const text = videoReadingText(result);
  const verified = text.length > 0 && result.visual_text === 'Existing OCR retained for regression check' && buildResearchUserMessage(result).includes(text);
  console.log(JSON.stringify({ verified, reading: result.video_reading, candidates: extractLinkCandidates(result), warnings: result.extraction_warnings }));
  if (!verified) process.exitCode = 1;
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
