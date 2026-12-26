import { describe, it, expect } from 'vitest';
import { citeArchivedRoles } from '../src/archiveCitations.js';
import { getPublicFindingDetail } from '../src/findings.js';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sample = `# Interview edits
**Source:** instagram · [Creator](https://www.instagram.com/reel/example/)
## TL;DR
Tools for editing
## What the post showed
> Caption: Sample tools
• Example for transcription
https://github.com/sample/example

Key claims from transcript:
Other for rendering https://github.com/sample/other
## Research evidence
- reported: Example is used for transcription (evidence: none)
- reported: Other for rendering (evidence: none)
- reported: The entire workflow is automatic (evidence: none)
## Kickstarter guide
Proposed test.
## Fit for Owner
Private project name
## Implementation Idea
Internal code`;

describe('archive citations', () => {
  it('limits citations to exact public caption roles and never upgrades verification', () => {
    const output = citeArchivedRoles(sample, 'instagram');
    expect(output).toContain('creator’s caption links [this repository](https://github.com/sample/example)');
    expect(output.match(/evidence: none/g)).toHaveLength(2);
    expect(output).not.toContain('source_verified');
    expect(citeArchivedRoles(output, 'instagram')).toBe(output);
    expect(citeArchivedRoles(sample, 'github')).toBe(sample);
    for (const input of [
      sample.replace('/example\n', '/unrelated\n'),
      sample.replace('• Example', '## Injected\n• Example'),
      sample.replace('for transcription (', 'for translation ('),
      sample + '\n## Research evidence',
    ]) expect(citeArchivedRoles(input, 'instagram')).toBe(input);
  });

  it('renders links after the privacy boundary and leaves stored research unchanged', () => {
    const root = mkdtempSync(join(tmpdir(), 'citation-test-'));
    try {
      const dir = join(root, 'tech-radar', 'findings');
      mkdirSync(dir, {recursive: true});
      const file = join(dir, 'sample.md');
      writeFileSync(file, sample);
      const output = getPublicFindingDetail('sample.md', root);
      expect(output?.markdown).toContain('creator’s caption links');
      expect(JSON.stringify(output)).not.toMatch(/Internal code|Private project name/);
      expect(output?.finding.quality.reasons).toContain('claims without citations');
      expect(readFileSync(file, 'utf8')).toBe(sample);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
