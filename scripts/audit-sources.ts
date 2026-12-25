// Reproduce the public audit locally. No extraction, network calls, writes or model usage.
import { auditPublicFindings, publicEnrichmentProfile } from '../src/findingAudit.js';
import { getAiMemoryDir, listPublicFindings, type PublicFindingSummary } from '../src/findings.js';

const findings = listPublicFindings(process.argv[2] || getAiMemoryDir());
if (!findings.length) throw new Error('No published findings. Supply the directory containing tech-radar/findings.');
function taskFor(f: PublicFindingSummary) {
  const gaps = publicEnrichmentProfile(f).reasons;
  if (gaps.includes('incomplete_capture')) return 'Inspect missing slides';
  if (gaps.includes('shortlink_unresolved')) return 'Confirm the source URL';
  if (f.triage.kind === 'dm_gated') return 'Check access manually';
  if (f.quality.reasons.includes('claims without citations')) return 'Find support for the reported claims';
  if (!f.triage.retryable) return null;
  if (gaps.includes('missing_repo_or_docs')) return 'Identify the original tool or documentation';
  if (gaps.includes('source_uncertainty')) return 'Check the source identity';
  if (gaps.includes('missing_transcript')) return 'Check the audio';
  if (gaps.includes('missing_ocr')) return 'Check the visuals';
  return 'Review the original source';
}
const queue = findings.flatMap(f => {
  const task = taskFor(f);
  return task ? [{ filename: f.filename, task, retryable: f.triage.retryable,
    gaps: publicEnrichmentProfile(f).reasons, uncited: f.quality.reasons.includes('claims without citations') }] : [];
});
console.log(JSON.stringify({
  archive: auditPublicFindings(findings, findings.length),
  findingsWithUncitedClaims: queue.filter(row => row.uncited).length,
  queue,
}, null, 2));
