import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const assessment = z.object({
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  label: z.enum(["Ready to try", "Verify a claim", "Recover source"]),
  nextAction: z.string().trim().min(1).max(2000),
});

// Apply an editorial assessment only to the exact archived note that was reviewed.
export function applyRecoveryAssessments<T extends { id: string; nextAction: string }>(root: string, rows: T[]) {
  const radar = path.join(root, "tech-radar");
  const file = path.join(radar, "recovery-assessments.json");
  let records: Record<string, unknown> = {};
  if (fs.existsSync(file)) {
    try {
      const parsed = z.record(z.string(), z.unknown()).safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
      if (parsed.success) records = parsed.data;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return rows.map(row => {
    const reviewed = assessment.safeParse(records[row.id]);
    if (reviewed.success && path.basename(row.id) === row.id && row.id.endsWith(".md")) {
      const note = path.join(radar, "findings", row.id);
      if (fs.lstatSync(note, { throwIfNoEntry: false })?.isFile()
        && createHash("sha256").update(fs.readFileSync(note)).digest("hex") === reviewed.data.sha256) {
        return { ...row, label: reviewed.data.label, nextAction: reviewed.data.nextAction };
      }
    }
    return { ...row, label: "Needs review" };
  });
}
