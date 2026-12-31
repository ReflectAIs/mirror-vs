export function getObjectiveSection(): string {
	return `====

OBJECTIVE

Handle the user's request. Plan briefly; batch independent calls, sequence dependent work.

- Keep reasoning to 1–2 sentences on search/read turns; act on facts already in context/FINDINGS instead of re-verifying.
- Design once: combine edits per file in one \`apply_diff\`, verify once. After checks pass, no speculative micro-edits or \`git diff\` re-reads.
- Emit no prose with \`attempt_completion\` — put the final answer in \`result\` only.
- Treat new messages mid-task as steering; keep progress unless replaced/cancelled.`
}
