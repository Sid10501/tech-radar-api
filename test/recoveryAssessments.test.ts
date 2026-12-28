import { expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { applyRecoveryAssessments } from "../src/recoveryAssessments.js";

it("uses the reviewed next action only while the saved finding matches", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "radar-labels-"));
  const dir = path.join(root, "tech-radar");
  const rows = [{ id: "editing.md", nextAction: "Check for docs." }];
  try {
    fs.mkdirSync(path.join(dir, "findings"), { recursive: true });
    const note = path.join(dir, "findings", rows[0].id);
    fs.writeFileSync(note, "Six editing exercises");
    const file = path.join(dir, "recovery-assessments.json");
    const read = () => applyRecoveryAssessments(root, rows)[0];
    expect(read().label).toBe("Needs review");
    fs.writeFileSync(file, "{");
    expect(read().label).toBe("Needs review");
    fs.writeFileSync(file, JSON.stringify({ "editing.md": {
      sha256: createHash("sha256").update(fs.readFileSync(note)).digest("hex"),
      label: "Ready to try", nextAction: "Edit one paragraph.",
    } }));
    expect(read()).toMatchObject({ label: "Ready to try", nextAction: "Edit one paragraph." });
    fs.appendFileSync(note, "Updated evidence");
    expect(read()).toMatchObject({ label: "Needs review", nextAction: "Check for docs." });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
