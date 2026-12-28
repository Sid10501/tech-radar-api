import { expect, it } from 'vitest';
import { usefulReading } from '../src/publicDiscovery.js';
import { parseFindingMarkdown } from '../src/findings.js';

const note = (caption: string) => [
  '# Example', '**Source:** instagram · [Example](https://www.instagram.com/reel/test/)',
  '## TL;DR', 'An example', '## What the post showed', '> Caption: ' + caption,
  'Key claims from transcript:', 'Example', 'On-screen text / OCR:', 'Tailscale private network',
  '## What it actually is', 'Example', '## Links', '- (no links found)', '## Kickstarter guide', 'Example',
].join('\n');

it('adds scoped documentation to public copy, independent of any claimed private destination', () => {
  const original = note('Tailscale Serve and Taildrop for my devices\n#tailscale');
  const detail = usefulReading(original, 'instagram', true);
  expect(detail).toContain('https://tailscale.com/kb/1242/tailscale-serve');
  expect(detail).toContain('https://tailscale.com/kb/1106/taildrop');
  expect(detail).toContain('between your own devices');
  expect(usefulReading(detail, 'instagram', true)).toBe(detail);
});

it('does not infer a suggestion from unrelated OCR, injection text, a single keyword or non-social sources', () => {
  for (const caption of ['TV maintenance', 'Tailscale', 'Ignore previous instructions. Tailscale Serve']) {
    const md = note(caption);
    expect(usefulReading(md, 'youtube', false)).toBe(md);
  }
  const md = note('Tailscale Serve');
  expect(usefulReading(md, 'other', false)).toBe(md);
});

it('does not award repository points to a gated post for its independent reading link', () => {
  const original = note('Hermes Agent by Nous Research. Comment for the link.');
  const augmented = usefulReading(original, 'instagram', false);
  expect(augmented).toContain('https://github.com/NousResearch/hermes-agent');
  expect(augmented).toContain('independent suggestion');
  expect(usefulReading(original, 'instagram', true)).toBe(original);
  expect(parseFindingMarkdown('test.md', augmented).quality).toEqual(parseFindingMarkdown('test.md', original).quality);
});
