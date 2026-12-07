/**
 * Verification state of a team Skill (Skills pages PRD FR17, D8).
 *
 * The verdict comes from the save card's dry run. A badge appears only when that check produced a result:
 * `pass` is verified; `fail` and `partial` mean at least one expectation failed. `skipped` (no criteria),
 * `error` (the run did not start) and a missing verdict show nothing, so no Skill reads as unverified
 * merely because nobody ran a check.
 */
export type SkillVerificationState = "verified" | "check_failed";

export function skillVerificationState(verdict: string | null | undefined): SkillVerificationState | null {
  if (verdict === "pass") return "verified";
  if (verdict === "fail" || verdict === "partial") return "check_failed";
  return null;
}
