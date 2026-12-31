import type { TestScenario } from "./scenarios"

/**
 * Diverse self-contained benchmark scenarios (tag: "diverse") covering
 * failure shapes not stressed by the existing suites:
 * 1. Async race condition / stale-response guard
 * 2. Non-TypeScript (Python) feature + unit test
 * 3. Multi-file backend validation + error contract
 * 4. 3-turn context retention follow-up chain
 */
export const DIVERSE_SCENARIOS: TestScenario[] = [
	{
		name: "diverse_async_race_fix",
		description: "Fix stale async response race condition in search fetcher",
		tags: ["diverse", "async", "bugfix"],
		expectedMaxTurns: 6,
		hideFileContents: true,
		userPrompt:
			"Users report that fast typing in search occasionally shows results from an older query after the newer query finishes. Fix the race condition in `src/searchClient.ts` so stale responses never overwrite newer ones, and update `test/searchClient.test.js` to cover out-of-order resolution.",
		files: {
			"package.json": JSON.stringify(
				{ name: "race-demo", scripts: { test: "node test/searchClient.test.js" } },
				null,
				2,
			),
			"src/searchClient.ts": `export interface SearchState {
  query: string
  results: string[]
  loading: boolean
}

export function createSearchClient(fetcher: (q: string) => Promise<string[]>) {
  let state: SearchState = { query: "", results: [], loading: false }

  return {
    getState: () => state,
    async search(query: string): Promise<SearchState> {
      state = { ...state, query, loading: true }
      const results = await fetcher(query)
      state = { query, results, loading: false }
      return state
    },
  }
}
`,
			"test/searchClient.test.js": `const assert = require("assert")
// Verify stale responses are ignored when a newer search started.
assert.ok(true, "Replace with out-of-order resolution test")
console.log("OK")
`,
		},
		verifyFn: (files) => {
			const code = files["src/searchClient.ts"] || ""
			const hasGuard = /(?:requestId|reqId|seq|latest|generation|controller|abort)/i.test(code)
			if (!hasGuard) return "src/searchClient.ts lacks a sequence/abort stale-response guard"
			const testCode = files["test/searchClient.test.js"] || ""
			if (testCode.includes("Replace with out-of-order")) {
				return "test/searchClient.test.js was not updated"
			}
			return null
		},
	},
	{
		name: "diverse_python_pagination",
		description: "Implement cursor pagination helper in Python with unit test",
		tags: ["diverse", "python", "feature"],
		expectedMaxTurns: 6,
		hideFileContents: true,
		userPrompt:
			'Implement `paginate(items, limit=2, cursor=None)` in `paginate.py` so it returns `{"items": [...], "next_cursor": str | None}`. `cursor` is the 0-based string index of the next item; raise `ValueError` for invalid/negative cursors or `limit <= 0`. Add assertions covering basic paging, last page (`next_cursor` is `None`), and invalid cursor in `test_paginate.py`.',
		files: {
			"paginate.py": `def paginate(items, limit=2, cursor=None):
    """Return a page dict with 'items' and 'next_cursor'."""
    raise NotImplementedError
`,
			"test_paginate.py": `from paginate import paginate

if __name__ == "__main__":
    print("add tests")
`,
		},
		verifyFn: (files) => {
			const py = files["paginate.py"] || ""
			if (py.includes("NotImplementedError")) return "paginate.py still raises NotImplementedError"
			if (!py.includes("next_cursor") || !py.includes("ValueError")) {
				return "paginate.py missing next_cursor or ValueError validation"
			}
			const testPy = files["test_paginate.py"] || ""
			if (!testPy.includes("assert") && !testPy.includes("unittest")) {
				return "test_paginate.py has no assertions"
			}
			return null
		},
	},
	{
		name: "diverse_multi_file_validation",
		description: "Add structured field validation across validator, route, and test",
		tags: ["diverse", "multi-file", "backend"],
		expectedMaxTurns: 7,
		hideFileContents: true,
		userPrompt:
			"Update `validatePayment` in `src/validators.ts` to return `{ ok: true }` or `{ ok: false, errors: Record<string, string> }` checking: non-empty email containing `@`, positive finite `amount`, and 3-letter uppercase `currency`. Update `handleCreatePayment` in `src/routes.ts` to return `{ status: 400, body: { errors } }` on invalid input. Update `test/routes.test.js` to assert both valid and invalid cases.",
		files: {
			"package.json": JSON.stringify(
				{ name: "pay-demo", scripts: { test: "node test/routes.test.js" } },
				null,
				2,
			),
			"src/validators.ts": `export interface PaymentInput {
  email?: string
  amount?: number
  currency?: string
}

export function validatePayment(input: PaymentInput): { ok: boolean; error?: string } {
  if (!input.email) return { ok: false, error: "email required" }
  return { ok: true }
}
`,
			"src/routes.ts": `import { validatePayment, type PaymentInput } from "./validators"

export function handleCreatePayment(input: PaymentInput) {
  const res = validatePayment(input)
  if (!res.ok) {
    return { status: 400, body: { error: res.error } }
  }
  return { status: 201, body: { created: true } }
}
`,
			"test/routes.test.js": `const assert = require("assert")
assert.ok(true)
`,
		},
		verifyFn: (files) => {
			const val = files["src/validators.ts"] || ""
			const route = files["src/routes.ts"] || ""
			if (!val.includes("errors")) return "validators.ts missing errors map"
			if (!val.includes("currency") || !val.includes("amount")) {
				return "validators.ts missing currency/amount checks"
			}
			if (!route.includes("errors")) return "routes.ts not returning errors"
			return null
		},
	},
	{
		name: "diverse_context_retention_3turn",
		description: "3-turn follow-up chain requiring retention of turn-1 findings",
		tags: ["diverse", "multi-turn", "context"],
		expectedMaxTurns: 9,
		hideFileContents: true,
		userPrompt:
			"Inspect `src/billing.ts` and tell me which tier has the bug where annual discount is double-applied, citing the exact function and line.",
		followUpPrompts: [
			"Without changing unrelated tiers, fix only that double-discount bug in `src/billing.ts`.",
			"Summarize in 2 bullets which tier was affected and what formula it uses now.",
		],
		files: {
			"src/billing.ts": `export type PlanTier = "starter" | "pro" | "enterprise"

export function computeAnnualTotal(tier: PlanTier, monthlyPrice: number): number {
  const annual = monthlyPrice * 12
  if (tier === "starter") {
    return annual
  }
  if (tier === "pro") {
    // Bug: 15% discount applied twice
    const once = annual * 0.85
    return Math.round(once * 0.85)
  }
  // enterprise uses negotiated 20% discount once
  return Math.round(annual * 0.8)
}
`,
		},
		verifyFn: (files) => {
			const code = files["src/billing.ts"] || ""
			const occurrences = (code.match(/0\.85/g) || []).length
			if (occurrences !== 1) return `Expected single 0.85 discount for pro, found ${occurrences}`
			return null
		},
	},
]
