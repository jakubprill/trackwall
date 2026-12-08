/** A review of changes the user accepts by its digest: a task's mise config (ADR-59) or its repo's run settings (ADR-181 addendum). */
export interface Review {
  changes: readonly unknown[];
  digest: string;
}

/**
 * Which version of a review the task panel shows. The first version with changes stays on screen while polls bring
 * newer ones, so the digest the user accepts is that of the text they read; a newer version shows only when the user
 * asks for it. A version without changes, or the one the user just accepted while the poll has not caught up yet, ends
 * the warning. A failed poll keeps the version, which shows again once polls succeed.
 */
export function shownReview<T extends Review>(
  shown: T | undefined,
  latest: T | undefined,
  acceptedDigest: string | undefined,
): T | undefined {
  if (!latest) return shown;
  if (latest.changes.length === 0 || latest.digest === acceptedDigest) return undefined;
  return shown ?? latest;
}

/** The reviewed files changed again since the shown version: accepting is held until the user shows the new one. */
export function changedSinceShown(shown: Review, latest: Review | undefined): boolean {
  return latest !== undefined && latest.changes.length > 0 && latest.digest !== shown.digest;
}
