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
	{
		name: "long_multifile_rbac_audit",
		description:
			"Longer 5-file security & correctness fix: IDOR ownership check, secret fallback, pagination cap, and tests",
		tags: ["diverse", "multi-file", "security", "long"],
		expectedMaxTurns: 10,
		hideFileContents: true,
		userPrompt:
			"Audit and fix this small invoices API (`src/config.js`, `src/auth.js`, `src/store.js`, `src/routes.js`, `test/security.test.js`). Fix all three issues: (1) reject missing `API_SECRET` instead of falling back to a hardcoded default and use constant-time token comparison, (2) prevent IDOR so users can only read/delete their own invoices (return 403 for another user's invoice), and (3) cap `listInvoices` pagination `limit` to a maximum of 100 (default 20, minimum 1). Update `test/security.test.js` to cover all fixes and run `npm test`.",
		files: {
			"package.json": JSON.stringify(
				{ name: "invoices-audit-bench", type: "module", scripts: { test: "node test/security.test.js" } },
				null,
				2,
			),
			"src/config.js": `export function getApiSecret(env = process.env) {\n  return env.API_SECRET || "dev-secret-123";\n}\n`,
			"src/auth.js": `export function verifyToken(provided, expected) {\n  if (!provided || !expected) return false;\n  return provided === expected;\n}\n`,
			"src/store.js": `const invoices = [\n  { id: "inv-1", ownerId: "u1", amount: 100 },\n  { id: "inv-2", ownerId: "u2", amount: 250 },\n];\n\nexport function findInvoice(id) {\n  return invoices.find((inv) => inv.id === id) || null;\n}\n\nexport function deleteInvoice(id) {\n  const idx = invoices.findIndex((inv) => inv.id === id);\n  if (idx === -1) return false;\n  invoices.splice(idx, 1);\n  return true;\n}\n\nexport function listInvoices(ownerId, opts = {}) {\n  const rawLimit = opts.limit ?? 20;\n  const limit = Number(rawLimit);\n  return invoices.filter((inv) => inv.ownerId === ownerId).slice(0, limit);\n}\n`,
			"src/routes.js": `import { findInvoice, deleteInvoice, listInvoices } from "./store.js";\n\nexport function handleGetInvoice(userId, invoiceId) {\n  const inv = findInvoice(invoiceId);\n  if (!inv) return { status: 404, body: { error: "Not found" } };\n  return { status: 200, body: inv };\n}\n\nexport function handleDeleteInvoice(userId, invoiceId) {\n  const inv = findInvoice(invoiceId);\n  if (!inv) return { status: 404, body: { error: "Not found" } };\n  deleteInvoice(invoiceId);\n  return { status: 200, body: { deleted: true } };\n}\n\nexport function handleListInvoices(userId, query = {}) {\n  const items = listInvoices(userId, { limit: query.limit });\n  return { status: 200, body: { items } };\n}\n`,
			"test/security.test.js": `import assert from "node:assert/strict";\nimport { getApiSecret } from "../src/config.js";\nimport { verifyToken } from "../src/auth.js";\nimport { handleGetInvoice, handleDeleteInvoice, handleListInvoices } from "../src/routes.js";\n\nassert.equal(getApiSecret({ API_SECRET: "s3cr3t" }), "s3cr3t");\nassert.equal(verifyToken("abc", "abc"), true);\nassert.equal(handleGetInvoice("u1", "inv-1").status, 200);\nassert.equal(handleListInvoices("u1", { limit: 10 }).status, 200);\nconsole.log("baseline ok");\n`,
		},
		verifyFn: (files) => {
			const cfg = files["src/config.js"] || ""
			const auth = files["src/auth.js"] || ""
			const store = files["src/store.js"] || ""
			const routes = files["src/routes.js"] || ""
			if (/dev-secret-123/.test(cfg)) return "src/config.js still contains hardcoded fallback secret"
			if (!/timingSafeEqual/.test(auth)) return "src/auth.js missing crypto.timingSafeEqual"
			if (!/403/.test(routes)) return "src/routes.js missing 403 ownership check"
			if (!/100/.test(store) && !/100/.test(routes)) return "missing pagination cap of 100"
			return null
		},
	},
	{
		name: "long_feature_csv_export_pipeline",
		description:
			"Longer 5-file feature implementation: CSV formula injection protection, RFC 4180 quoting, date filtering, and unit tests",
		tags: ["diverse", "multi-file", "feature", "long"],
		expectedMaxTurns: 10,
		hideFileContents: true,
		userPrompt:
			"Implement CSV export hardening and date-range filtering across `src/parser.js`, `src/filter.js`, `src/csv.js`, `src/report.js`, and `test/pipeline.test.js`. Requirements: (1) `filterByDateRange(rows, startDate, endDate)` includes rows whose ISO date `YYYY-MM-DD` falls inclusively between `startDate` and `endDate` (ignore bound if null/undefined), (2) `escapeCsvCell(value)` neutralizes CSV formula injection by prefixing values starting with `=`, `+`, `-`, `@`, `\\t`, or `\\r` with a single quote `'`, and quotes cells containing `,`, `\"`, or newlines (doubling internal quotes), (3) `buildCsvReport(rows, opts)` wires both together with header row, and (4) add thorough tests in `test/pipeline.test.js` and run `npm test`.",
		files: {
			"package.json": JSON.stringify(
				{ name: "csv-pipeline-bench", type: "module", scripts: { test: "node test/pipeline.test.js" } },
				null,
				2,
			),
			"src/parser.js": `export function normalizeRow(raw) {\n  return {\n    date: String(raw.date || "").slice(0, 10),\n    name: String(raw.name ?? ""),\n    note: String(raw.note ?? ""),\n    amount: Number(raw.amount ?? 0),\n  };\n}\n`,
			"src/filter.js": `export function filterByDateRange(rows, startDate, endDate) {\n  // TODO: inclusive YYYY-MM-DD filtering\n  return rows;\n}\n`,
			"src/csv.js": `export function escapeCsvCell(value) {\n  return String(value ?? "");\n}\n\nexport function toCsv(headers, rows) {\n  const lines = [headers.map(escapeCsvCell).join(",")];\n  for (const row of rows) {\n    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(","));\n  }\n  return lines.join("\\n");\n}\n`,
			"src/report.js": `import { normalizeRow } from "./parser.js";\nimport { filterByDateRange } from "./filter.js";\nimport { toCsv } from "./csv.js";\n\nexport function buildCsvReport(rawRows, opts = {}) {\n  const rows = rawRows.map(normalizeRow);\n  return toCsv(["date", "name", "note", "amount"], rows);\n}\n`,
			"test/pipeline.test.js": `import assert from "node:assert/strict";\nimport { buildCsvReport } from "../src/report.js";\n\nconst csv = buildCsvReport([{ date: "2026-01-10", name: "Alice", note: "ok", amount: 5 }]);\nassert.ok(csv.includes("Alice"));\nconsole.log("baseline ok");\n`,
		},
		verifyFn: (files) => {
			const csv = files["src/csv.js"] || ""
			const filter = files["src/filter.js"] || ""
			const report = files["src/report.js"] || ""
			if (!/filterByDateRange\s*\(/.test(report)) return "src/report.js does not call filterByDateRange"
			if (!/startDate/.test(filter) || !/endDate/.test(filter)) return "src/filter.js missing date bounds logic"
			if (!/['"]/.test(csv) || !/=/.test(csv)) return "src/csv.js missing formula injection escaping"
			if (!/replaceAll|replace\(/.test(csv)) return "src/csv.js missing RFC 4180 quote escaping"
			return null
		},
	},
]
