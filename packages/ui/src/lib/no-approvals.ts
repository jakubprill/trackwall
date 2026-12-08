import type { SessionView } from "@trackwall/protocol";

/**
 * Why Copilot CLI's footer still says "Manual Approval" under "No approvals", for a session in `view`; `null` in the
 * conversation view, which has no footer. Copilot CLI says "Allow All" only for `--allow-all`, which also stops its
 * questions about files outside the folder and URLs; under `--allow-all-tools` (ADR-105) the footer reads as if the
 * mode did not take. The contract test of ADR-308 pins the footer.
 */
export function copilotFooterNote(view: SessionView): string | null {
  if (view !== "terminal") return null;
  return 'Copilot CLI\'s footer still says "Manual Approval": it asks only before files outside this folder and before URLs.';
}
