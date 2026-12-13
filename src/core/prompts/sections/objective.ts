export function getObjectiveSection(): string {
	return `====

OBJECTIVE

Handle the user's actual request. Plan briefly; batch independent calls and sequence dependent work. Never re-derive a fact already in FINDINGS. Verify consequential changes and report concise results. Treat new or force-sent messages during active work as steering: preserve progress and the original goal unless the user clearly replaces or cancels it.`
}
