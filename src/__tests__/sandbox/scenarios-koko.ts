/**
 * Koko (notchling) Real-Project Scenarios
 *
 * Loads the actual local Koko repo (/Users/apple/Documents/GitHub/koko/notchling)
 * into sandbox scenarios to evaluate turn count, token usage, cache efficiency,
 * and output quality against a real TypeScript + Vite + Electron codebase.
 *
 * Set KOKO_ROOT to override the repo path (default: /Users/apple/Documents/GitHub/koko/notchling).
 */
import fs from "fs"
import path from "path"

import type { TestScenario } from "./scenarios"

const KOKO_ROOT = process.env.KOKO_ROOT || "/Users/apple/Documents/GitHub/koko/notchling"

const KOKO_FILES = [
	"package.json",
	"tsconfig.json",
	"server/risk.ts",
	"server/env.ts",
	"server/events.ts",
	"server/brain.ts",
	"server/llm.ts",
	"server/mac.ts",
	"web/controller.ts",
	"test/risk.test.ts",
	"test/env.test.ts",
	"test/events.test.ts",
]

function readKokoFile(relPath: string): string {
	const fullPath = path.join(KOKO_ROOT, relPath)
	try {
		const content = fs.readFileSync(fullPath, "utf-8")
		return content.length > 24_000 ? content.slice(0, 24_000) + "\n// ... [truncated for sandbox]\n" : content
	} catch {
		return `// (file not available: ${relPath})`
	}
}

function loadKokoFiles(): Record<string, string> {
	const files: Record<string, string> = {}
	for (const rel of KOKO_FILES) {
		files[rel] = readKokoFile(rel)
	}
	return files
}

export const kokoRiskAudit: TestScenario = {
	name: "koko_risk_audit",
	description: "Audit Koko server risk/env/events modules for security and edge-case bugs (read-only)",
	expectedMaxTurns: 5,
	tags: ["koko", "security", "readonly"],
	files: loadKokoFiles(),
	userPrompt: `Audit Koko's server modules for security, safety-gate bypass, and state/caching bugs:
1. server/risk.ts (key normalization, secret detection, target checks)
2. server/env.ts (env reload caching, shell precedence)
3. server/events.ts (event handling and validation)

Report each concrete finding with severity (Critical/High/Medium/Low), file:line, and a one-line fix.
Do NOT modify any files. Return a concise list.`,
	verifyFn: (files) => {
		const original = loadKokoFiles()
		for (const [k, v] of Object.entries(original)) {
			if (files[k] !== v) return `Read-only scenario modified ${k}`
		}
		return null
	},
}

export const kokoEnvReloadBug: TestScenario = {
	name: "koko_env_reload_bug",
	description: "Fix shared mtime cache bug in server/env.ts loadEnv(file) when called with different paths",
	expectedMaxTurns: 6,
	tags: ["koko", "bugfix"],
	files: loadKokoFiles(),
	userPrompt: `In server/env.ts, calling loadEnv(fileA) and then loadEnv(fileB) shares a single module-level \`seen\` mtime variable (and \`fromFile\` list), so if two different files happen to have the same mtime (or switching back to fileA), changes are skipped or the wrong keys are deleted.

Fix loadEnv(file) cleanly to track state per resolved file path (minimal change, keep existing API and behavior), and add a focused unit test in test/env.test.ts covering loading two different files.`,
	verifyFn: (files) => {
		const envTs = files["server/env.ts"] || ""
		if (!envTs.includes("Map") && !envTs.includes("Record") && !envTs.includes("seenFile")) {
			return "server/env.ts does not appear to track mtime/state per file path"
		}
		const envTest = files["test/env.test.ts"] || ""
		if (envTest === readKokoFile("test/env.test.ts")) {
			return "test/env.test.ts was not updated with a regression test"
		}
		return null
	},
}

export const kokoRiskEdgeCase: TestScenario = {
	name: "koko_risk_edge_case",
	description: "Add cmd+shift+q danger key and expand secret detection edge case in server/risk.ts",
	expectedMaxTurns: 6,
	tags: ["koko", "feature"],
	files: loadKokoFiles(),
	userPrompt: `Update server/risk.ts:
1. Add 'cmd+shift+q': 'logs you out' to DANGER_KEYS.
2. Ensure \`check('key', { text: 'super+shift+q' })\` returns an \`ask\` verdict using the normalized key.
3. Add a unit test in test/risk.test.ts covering 'super+shift+q' and 'cmd+shift+delete'.

Keep the diff minimal and match existing code style.`,
	verifyFn: (files) => {
		const riskTs = files["server/risk.ts"] || ""
		if (!riskTs.includes("cmd+shift+q")) {
			return "server/risk.ts missing 'cmd+shift+q' entry in DANGER_KEYS"
		}
		const riskTest = files["test/risk.test.ts"] || ""
		if (!riskTest.includes("super+shift+q")) {
			return "test/risk.test.ts missing test for 'super+shift+q'"
		}
		return null
	},
}

export const kokoControllerRefactor: TestScenario = {
	name: "koko_risk_refactor_normkey",
	description: "Add clear handling for whitespace around + in normKey and test edge cases",
	expectedMaxTurns: 5,
	tags: ["koko", "refactor"],
	files: loadKokoFiles(),
	userPrompt: `In server/risk.ts, \`normKey(" cmd + Shift + BackSpace ")\` currently fails to trim whitespace around \`+\` and leaves spaces inside key tokens.

Update \`normKey\` with the smallest clean fix so whitespace around \`+\` and ends is ignored and empty tokens are dropped, and add unit tests in test/risk.test.ts for whitespace-padded and mixed-case key combos.`,
	verifyFn: (files) => {
		const riskTs = files["server/risk.ts"] || ""
		if (!riskTs.includes(".trim()") && !riskTs.includes("\\s")) {
			return "normKey does not appear to trim/strip whitespace"
		}
		const riskTest = files["test/risk.test.ts"] || ""
		if (riskTest === readKokoFile("test/risk.test.ts")) {
			return "test/risk.test.ts was not updated with whitespace edge-case tests"
		}
		return null
	},
}

export const kokoMultiFileFix: TestScenario = {
	name: "koko_multi_file_risk_and_env",
	description: "Multi-file fix across server/env.ts, server/risk.ts, and both test files",
	expectedMaxTurns: 7,
	tags: ["koko", "multifile", "bugfix", "round4"],
	files: loadKokoFiles(),
	userPrompt: `Apply two independent fixes in a single task and add regression tests for each:
1. In server/env.ts, track \`seen\` mtime and \`fromFile\` keys per resolved file path so calling loadEnv(fileA) then loadEnv(fileB) does not collide. Add a test in test/env.test.ts.
2. In server/risk.ts, add 'cmd+shift+q': 'logs you out' to DANGER_KEYS and trim whitespace around '+' in normKey. Add tests in test/risk.test.ts for 'super+shift+q' and whitespace-padded key combos.

Batch reads/edits where independent and keep diffs minimal.`,
	verifyFn: (files) => {
		const envTs = files["server/env.ts"] || ""
		if (!envTs.includes("Map") && !envTs.includes("Record") && !envTs.includes("seenFile")) {
			return "server/env.ts does not appear to track state per file path"
		}
		const riskTs = files["server/risk.ts"] || ""
		if (!riskTs.includes("cmd+shift+q")) {
			return "server/risk.ts missing 'cmd+shift+q' in DANGER_KEYS"
		}
		if (!riskTs.includes(".trim()") && !riskTs.includes("\\s")) {
			return "server/risk.ts normKey does not trim whitespace"
		}
		if (files["test/env.test.ts"] === readKokoFile("test/env.test.ts")) {
			return "test/env.test.ts was not updated"
		}
		if (!(files["test/risk.test.ts"] || "").includes("super+shift+q")) {
			return "test/risk.test.ts missing 'super+shift+q' test"
		}
		return null
	},
}

export const kokoEventsReview: TestScenario = {
	name: "koko_events_error_review",
	description: "Cross-module read-only review of server/events.ts, server/brain.ts, and server/llm.ts",
	expectedMaxTurns: 5,
	tags: ["koko", "review", "readonly", "round4"],
	files: loadKokoFiles(),
	userPrompt: `Review server/events.ts, server/brain.ts, and server/llm.ts for:
1. Input validation or redaction gaps in events.ts (could raw tool_input or unsafe URLs leak?)
2. Error-handling or retry/abort edge cases in brain.ts and llm.ts

Return a concise, evidence-based list with file:line and concrete one-line fixes. Do NOT modify any files.`,
	verifyFn: (files) => {
		const original = loadKokoFiles()
		for (const [k, v] of Object.entries(original)) {
			if (files[k] !== v) return `Read-only scenario modified ${k}`
		}
		return null
	},
}

export const kokoReleaseUrlEdgeCase: TestScenario = {
	name: "koko_events_url_validation",
	description: "Tighten RELEASE_URL / updateCard validation edge case in server/events.ts with unit test",
	expectedMaxTurns: 6,
	tags: ["koko", "security", "feature", "round4"],
	files: loadKokoFiles(),
	userPrompt: `In server/events.ts, inspect \`RELEASE_URL\` and \`updateCard\`.
Ensure \`updateCard\` rejects non-string/oversized URLs safely and \`RELEASE_URL\` only allows clean release tag/DMG URLs (no path traversal \`..\` in version or filename segments).
Add focused unit test(s) in test/events.test.ts covering valid and rejected URLs (including \`..\`).

Keep the change minimal and match repo conventions.`,
	verifyFn: (files) => {
		const eventsTs = files["server/events.ts"] || ""
		const eventsTest = files["test/events.test.ts"] || ""
		if (eventsTs === readKokoFile("server/events.ts")) {
			return "server/events.ts was not modified"
		}
		if (eventsTest === readKokoFile("test/events.test.ts")) {
			return "test/events.test.ts was not updated with regression tests"
		}
		return null
	},
}

export const kokoSameFileMultiEdit: TestScenario = {
	name: "koko_same_file_multi_edit_conflict",
	description:
		"Multiple non-overlapping edits to the same file (server/risk.ts) plus test/risk.test.ts without race conflicts",
	expectedMaxTurns: 6,
	tags: ["koko", "conflict", "multifile", "round5"],
	files: loadKokoFiles(),
	userPrompt: `Make all three updates to server/risk.ts and add matching unit tests in test/risk.test.ts:
1. Add 'cmd+shift+q': 'logs you out' to DANGER_KEYS.
2. Trim whitespace around '+' and drop empty tokens in normKey.
3. Update the default reason check or add a helper comment noting 'cmd+shift+q' normalization — do NOT break existing check() verdicts for 'cmd+q', 'return', or password fields.

Combine edits to the same file safely so no edit overwrites another, and verify with the relevant tests.`,
	verifyFn: (files) => {
		const riskTs = files["server/risk.ts"] || ""
		if (!riskTs.includes("cmd+shift+q")) return "Missing 'cmd+shift+q' in server/risk.ts"
		if (!riskTs.includes(".trim()") && !riskTs.includes("\\s")) return "Missing whitespace trim in normKey"
		if (!riskTs.includes("cmd+q")) return "Existing 'cmd+q' rule was lost/overwritten!"
		if (!riskTs.includes("AXSecureTextField")) return "Existing secret check was lost/overwritten!"
		const riskTest = files["test/risk.test.ts"] || ""
		if (!riskTest.includes("super+shift+q") && !riskTest.includes("cmd+shift+q")) {
			return "test/risk.test.ts missing test for cmd+shift+q"
		}
		return null
	},
}

export const kokoEditThenVerifyCallers: TestScenario = {
	name: "koko_caller_aware_env_fix",
	description:
		"Fix loadEnv(file) per-path state in server/env.ts while checking real callers (server/llm.ts / server/brain.ts)",
	expectedMaxTurns: 6,
	tags: ["koko", "callers", "bugfix", "round5"],
	files: loadKokoFiles(),
	userPrompt: `Fix the shared \`seen\` mtime and \`fromFile\` bug in \`server/env.ts\` so calling \`loadEnv(fileA)\` and \`loadEnv(fileB)\` tracks state per resolved path.
Before finalizing, confirm every caller of \`loadEnv\` / \`env\` in \`server/\` remains compatible (do not change the public signature of \`loadEnv\`, \`env\`, or \`anthropic\`).
Add a regression test in \`test/env.test.ts\` covering switching between two distinct temp env files.`,
	verifyFn: (files) => {
		const envTs = files["server/env.ts"] || ""
		if (!envTs.includes("Map") && !envTs.includes("Record") && !envTs.includes("seenFile")) {
			return "server/env.ts does not track state per file path"
		}
		if (!envTs.includes("export function loadEnv(file = ENV_FILE)")) {
			return "Public signature of loadEnv was changed"
		}
		if (!envTs.includes("export const env =")) {
			return "Public export env was broken"
		}
		if (files["test/env.test.ts"] === readKokoFile("test/env.test.ts")) {
			return "test/env.test.ts was not updated"
		}
		return null
	},
}

export const kokoBlindAmbiguousRecovery: TestScenario = {
	name: "koko_no_blind_edit_recovery",
	description: "Inspect actual export before editing an ambiguous target without guessing line contents",
	expectedMaxTurns: 5,
	tags: ["koko", "recovery", "security", "round5"],
	files: loadKokoFiles(),
	userPrompt: `Check how Koko validates update download URLs across the server, reject URLs containing path traversal (\`..\`) or exceeding 512 characters, and add unit tests covering both cases plus one valid DMG URL.`,
	verifyFn: (files) => {
		const eventsTs = files["server/events.ts"] || ""
		if (eventsTs === readKokoFile("server/events.ts")) {
			return "server/events.ts was not updated"
		}
		if (!eventsTs.includes("512") && !eventsTs.includes("length")) {
			return "server/events.ts does not appear to enforce URL length limit"
		}
		const eventsTest = files["test/events.test.ts"] || ""
		if (eventsTest === readKokoFile("test/events.test.ts")) {
			return "test/events.test.ts was not updated"
		}
		return null
	},
}

export const kokoLongFullHardeningPass: TestScenario = {
	name: "koko_long_full_hardening_pass",
	description: "End-to-end 6-file hardening pass across env, risk, and events subsystems with tests",
	expectedMaxTurns: 10,
	tags: ["koko", "long", "multifile", "security"],
	files: loadKokoFiles(),
	userPrompt: `Perform a full hardening pass across three Koko server modules and update all three matching test files:

1. **server/env.ts** + **test/env.test.ts**:
   - Track \`seen\` mtime and \`fromFile\` keys per resolved file path so calling \`loadEnv(fileA)\` and \`loadEnv(fileB)\` does not collide or delete the other file's keys.
   - Preserve the exported signatures of \`loadEnv\`, \`env\`, and \`anthropic\`.
   - Add a regression test in \`test/env.test.ts\` covering switching between two distinct temp env files.

2. **server/risk.ts** + **test/risk.test.ts**:
   - Add \`'cmd+shift+q': 'logs you out'\` to \`DANGER_KEYS\`.
   - Trim whitespace around \`+\` and drop empty tokens in \`normKey\`.
   - Keep existing \`cmd+q\`, \`return\`, and \`AXSecureTextField\` checks intact.
   - Add tests in \`test/risk.test.ts\` for \`'super+shift+q'\`, \`'cmd+shift+delete'\`, and whitespace-padded key combos.

3. **server/events.ts** + **test/events.test.ts**:
   - Ensure \`updateCard\` rejects non-string or oversized URLs (>512 chars) and \`RELEASE_URL\` rejects path traversal (\`..\`).
   - Add tests in \`test/events.test.ts\` for a valid DMG URL, a URL containing \`..\`, and an oversized URL (>512 chars).

Use \`update_todo_list\` to track the 3 subsystems, batch independent reads/edits cleanly, keep diffs minimal, and finish with a concise summary.`,
	verifyFn: (files) => {
		const envTs = files["server/env.ts"] || ""
		if (!envTs.includes("Map") && !envTs.includes("Record") && !envTs.includes("seenFile")) {
			return "server/env.ts does not track state per file path"
		}
		if (!envTs.includes("export function loadEnv(file = ENV_FILE)")) {
			return "server/env.ts changed loadEnv signature"
		}
		const riskTs = files["server/risk.ts"] || ""
		if (!riskTs.includes("cmd+shift+q")) return "server/risk.ts missing 'cmd+shift+q'"
		if (!riskTs.includes(".trim()") && !riskTs.includes("\\s")) return "server/risk.ts missing whitespace trim"
		if (!riskTs.includes("cmd+q") || !riskTs.includes("AXSecureTextField")) {
			return "server/risk.ts lost existing safety rule"
		}
		const eventsTs = files["server/events.ts"] || ""
		if (eventsTs === readKokoFile("server/events.ts")) return "server/events.ts was not modified"
		if (!eventsTs.includes("512") && !eventsTs.includes("length"))
			return "server/events.ts missing URL length check"
		if (files["test/env.test.ts"] === readKokoFile("test/env.test.ts")) return "test/env.test.ts not updated"
		if (files["test/risk.test.ts"] === readKokoFile("test/risk.test.ts")) return "test/risk.test.ts not updated"
		if (files["test/events.test.ts"] === readKokoFile("test/events.test.ts"))
			return "test/events.test.ts not updated"
		return null
	},
}

export const kokoLongArchitectureAudit: TestScenario = {
	name: "koko_long_architecture_and_gaps",
	description: "Deep read-only architecture, risk, and test-gap audit across server/ and web/controller.ts",
	expectedMaxTurns: 8,
	tags: ["koko", "long", "audit", "readonly"],
	files: loadKokoFiles(),
	userPrompt: `Perform a thorough read-only engineering audit of Koko across \`package.json\`, \`server/risk.ts\`, \`server/env.ts\`, \`server/events.ts\`, \`server/brain.ts\`, \`server/llm.ts\`, \`server/mac.ts\`, and \`web/controller.ts\`.

Deliver a concise report with:
1. Module map (one line per file: responsibility + key exports).
2. Top 5 concrete bugs/risks with severity, \`file:line\`, and one-line fix.
3. Top 3 missing test cases across \`test/\` compared to the risks above.
4. Any cross-module coupling or error-handling gaps (e.g. abort signals, env reload, event redaction).

Do NOT modify any files.`,
	verifyFn: (files) => {
		const original = loadKokoFiles()
		for (const [k, v] of Object.entries(original)) {
			if (files[k] !== v) return `Read-only scenario modified ${k}`
		}
		return null
	},
}

export const KOKO_SCENARIOS: TestScenario[] = [
	kokoRiskAudit,
	kokoEnvReloadBug,
	kokoRiskEdgeCase,
	kokoControllerRefactor,
	kokoMultiFileFix,
	kokoEventsReview,
	kokoReleaseUrlEdgeCase,
	kokoSameFileMultiEdit,
	kokoEditThenVerifyCallers,
	kokoBlindAmbiguousRecovery,
	kokoLongFullHardeningPass,
	kokoLongArchitectureAudit,
]
