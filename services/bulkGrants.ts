/**
 * Bulk Give Reward planning — pure functions, no imports, unit-testable
 * (see ~/workspace/quiz-side-bugs/harness/quiz-side-bugs.test.js).
 *
 * BUG (live test 2026-12-06): the only participant was the host himself.
 * The modal silently filtered self rows out of the grant list, so the
 * submit ended with zero grants and only a generic "Pick at least one
 * participant" line — no toast, no reason, no queue entry. Self-reward
 * stays BLOCKED (server enforces it too — POST /reward-approvals/bulk
 * skips self with "You cannot reward yourself."), but the planner now
 * reports the self rows explicitly so the UI can name the real reason.
 */

export interface BulkGrantRow {
  userId: string;
  position: number;
  reason: string;
}

export interface BulkGrant {
  target_user_id: string;
  position: number;
  reason: string;
}

export interface BulkGrantPlan {
  /** Grants that may actually be filed (self rows removed). */
  grants: BulkGrant[];
  /** Picked rows that are the current user — blocked, never granted. */
  selfRows: BulkGrantRow[];
  /** Rows with a user picked at all (including self rows). */
  pickedCount: number;
}

export function planBulkGrants(
  rows: BulkGrantRow[],
  currentUserId?: string | null,
): BulkGrantPlan {
  const picked = (rows || []).filter((r) => r && r.userId);
  const selfRows = currentUserId
    ? picked.filter((r) => r.userId === currentUserId)
    : [];
  const grants = picked
    .filter((r) => !(currentUserId && r.userId === currentUserId))
    .map((r) => ({
      target_user_id: r.userId,
      position: r.position,
      reason: r.reason,
    }));
  return { grants, selfRows, pickedCount: picked.length };
}
