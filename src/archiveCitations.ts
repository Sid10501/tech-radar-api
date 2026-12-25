import { captionLinkForClaim, captionRepoLinks } from './researchGrounding.js';

// Operate on the public projection only. Do not rewrite the stored archive or
// turn reported actions into verified capabilities. Only touch template rows.
export function citeArchivedRoles(markdown: string, platform: string): string {
  if (!['instagram', 'youtube', 'tiktok'].includes(platform) || !markdown.includes('(evidence: none)')) return markdown;
  const rows = markdown.split('\n');
  const uniqueRow = (label: string) => rows.indexOf(label) === rows.lastIndexOf(label) ? rows.indexOf(label) : -1;
  const shown = uniqueRow('## What the post showed');
  const transcript = uniqueRow('Key claims from transcript:');
  const research = uniqueRow('## Research evidence');
  const guide = uniqueRow('## Kickstarter guide');
  if (shown < 0 || transcript <= shown || research <= transcript || guide <= research) return markdown;
  const caption = rows.slice(shown + 1, transcript).join('\n').trim();
  if (!caption.startsWith('> Caption: ') || /^(?:#|\x60\x60\x60|On-screen text|Linked artifacts|Extraction path)/m.test(caption)) return markdown;
  const links = captionRepoLinks(caption.slice('> Caption: '.length));
  if (!links.length) return markdown;
  for (let i = research + 1; i < guide; i++) {
    if (/^(?:#|\x60\x60\x60)/.test(rows[i])) break;
    const claim = rows[i].match(/^- reported: (.{1,240}) \(evidence: none\)$/);
    if (!claim) continue;
    const link = captionLinkForClaim(claim[1], links);
    if (link) {
      rows[i] = '- reported: ' + claim[1] + ' (creator’s caption links [this repository](' + link.url + '))';
    }
  }
  return rows.join('\n');
}
