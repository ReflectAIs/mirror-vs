/**
 * Long-Horizon Multi-Turn Scenarios
 *
 * Modeled on the reference failure profile (temp/mirror_task_dec-28-2026_2-43-21-pm.md):
 * - a large single service file that the model re-inspects many times
 * - comparison questions that get re-derived instead of answered once
 * - multi-turn chains where each follow-up depends on facts from earlier turns
 * - multi-file refactors that tempt repeated discovery passes
 *
 * Every scenario sets `hideFileContents: true` so file bodies are NOT in the
 * system prompt; the model must read them and then retain the facts.
 *
 * Fixtures are generated (not copied from a repo) so the runs are reproducible.
 */
import type { TestScenario } from "./scenarios"

// ────────────────────────────────────────────────────────────
//  Fixture helpers — generate large, realistic filler so files
//  are big enough to create genuine re-read pressure.
// ────────────────────────────────────────────────────────────

function filler(count: number, prefix: string): string {
	let out = ""
	for (let i = 0; i < count; i++) {
		out += `\nfunction ${prefix}${i}(input) {\n\tconst value = Number(input) || 0\n\tif (value < 0) return 0\n\treturn Math.round((value * ${i + 2}) / 100) / 10\n}\n`
	}
	return out
}

function fillerExports(count: number, prefix: string): string {
	const names: string[] = []
	for (let i = 0; i < count; i++) names.push(`${prefix}${i}`)
	return names.join(", ")
}

// ────────────────────────────────────────────────────────────
//  Scenario 1 — four-turn feature chain across an invoice module
// ────────────────────────────────────────────────────────────

const INVOICE_FILES: Record<string, string> = {
	"package.json": JSON.stringify(
		{
			name: "billing-demo",
			version: "1.0.0",
			main: "src/server.js",
			scripts: { test: "node test/invoice.test.js" },
		},
		null,
		2,
	),
	"src/routes/invoiceRoutes.js": `const { Router } = require("express")
const controller = require("../controllers/invoiceController")

const router = Router()

router.get("/", controller.listInvoices)
router.get("/export", controller.exportInvoices)
router.get("/:id", controller.getInvoice)
router.post("/", controller.createInvoice)

module.exports = router
`,
	"src/controllers/invoiceController.js": `const service = require("../services/invoiceService")

async function listInvoices(req, res) {
	const rows = await service.listInvoices(req.db, req.query)
	res.json({ ok: true, rows })
}

async function exportInvoices(req, res) {
	const rows = await service.exportInvoices(req.db, req.query)
	res.json({ ok: true, rows })
}

async function getInvoice(req, res) {
	const row = await service.getInvoice(req.db, req.params.id)
	if (!row) return res.status(404).json({ ok: false, error: "not found" })
	res.json({ ok: true, row })
}

async function createInvoice(req, res) {
	const row = await service.createInvoice(req.db, req.body)
	res.status(201).json({ ok: true, row })
}

module.exports = { listInvoices, exportInvoices, getInvoice, createInvoice }
`,
	"src/services/invoiceService.js": `const { buildPagination, normalizeStatus } = require("../utils/query")

async function listInvoices(db, query) {
	const { limit, offset } = buildPagination(query.page, query.pageSize)
	const conditions = ["deleted_at IS NULL"]
	const values = []

	if (query.status) {
		values.push(normalizeStatus(query.status))
		conditions.push(\`status = $\${values.length}\`)
	}
	if (query.customerId) {
		values.push(query.customerId)
		conditions.push(\`customer_id = $\${values.length}\`)
	}

	values.push(limit, offset)
	const sql = \`
		SELECT id, customer_id, status, total_cents, issued_at
		FROM invoices
		WHERE \${conditions.join(" AND ")}
		ORDER BY issued_at DESC
		LIMIT $\${values.length - 1} OFFSET $\${values.length}
	\`
	const result = await db.query(sql, values)
	return result.rows
}

async function exportInvoices(db, query) {
	const conditions = ["deleted_at IS NULL"]
	const values = []

	if (query.status) {
		values.push(normalizeStatus(query.status))
		conditions.push(\`status = $\${values.length}\`)
	}
	if (query.customerId) {
		values.push(query.customerId)
		conditions.push(\`customer_id = $\${values.length}\`)
	}

	const sql = \`
		SELECT id, customer_id, status, total_cents, issued_at
		FROM invoices
		WHERE \${conditions.join(" AND ")}
		ORDER BY issued_at DESC
	\`
	const result = await db.query(sql, values)
	return result.rows
}

async function getInvoice(db, id) {
	const result = await db.query("SELECT * FROM invoices WHERE id = $1 AND deleted_at IS NULL", [id])
	return result.rows[0] || null
}

async function createInvoice(db, payload) {
	const result = await db.query(
		"INSERT INTO invoices (customer_id, status, total_cents) VALUES ($1, $2, $3) RETURNING *",
		[payload.customerId, normalizeStatus(payload.status || "draft"), payload.totalCents || 0],
	)
	return result.rows[0]
}

module.exports = { listInvoices, exportInvoices, getInvoice, createInvoice }
`,
	"src/utils/query.js": `function buildPagination(page, pageSize) {
	const safePage = Math.max(1, Number(page) || 1)
	const safeSize = Math.min(200, Math.max(1, Number(pageSize) || 50))
	return { limit: safeSize, offset: (safePage - 1) * safeSize }
}

function normalizeStatus(value) {
	if (!value || typeof value !== "string") return "draft"
	return value.trim().toLowerCase()
}

module.exports = { buildPagination, normalizeStatus }
`,
	"test/invoice.test.js": `const assert = require("assert")
const { buildPagination, normalizeStatus } = require("../src/utils/query")

assert.deepStrictEqual(buildPagination(3, 10), { limit: 10, offset: 20 })
assert.strictEqual(normalizeStatus("  PAID "), "paid")
console.log("invoice tests passed")
`,
}

const LONG_INVOICE_CHAIN: TestScenario = {
	name: "long_invoice_four_turn_chain",
	description:
		"Four-turn chain over an invoice module: map → add filter → add test → restate from memory (hideFileContents)",
	expectedMaxTurns: 14,
	tags: ["long", "longsuite", "context", "multi-turn"],
	hideFileContents: true,
	files: INVOICE_FILES,
	userPrompt:
		"Map the invoice module in this repo: for each file under `src/`, state its single role in the request flow and the exported function names. Do not edit anything yet.",
	followUpPrompts: [
		"Add an `issuedMonth` filter (format YYYY-MM) to the invoice list query only, in the service layer, and pass it through from the route query. Keep the existing filters intact.",
		"Add a regression test for the new filter to `test/invoice.test.js` using the same assert style already used there.",
		"Without reading any file again, reply in exactly 3 lines: (1) which files you changed, (2) the exact SQL condition you added, (3) the test assertion you added.",
	],
	verifyFn: (files) => {
		const svc = files["src/services/invoiceService.js"] || ""
		if (!/issuedMonth|issued_month|issued_at/i.test(svc)) return "invoiceService.js missing issuedMonth filter"
		const test = files["test/invoice.test.js"] || ""
		if (test.trim() === INVOICE_FILES["test/invoice.test.js"].trim()) return "test file was not updated"
		return null
	},
}

// ────────────────────────────────────────────────────────────
//  Scenario 2 — one very large service file, comparison then fix
//  (mirrors the reference transcript: EO vs Patient Journey)
// ────────────────────────────────────────────────────────────

const BIG_SERVICE_JS = `/**
 * Regional Analytics Service
 * Serves both the overview dashboard cards and the CSV export endpoint.
 */

const DEFAULT_REGION = "global"
const MAX_EXPORT_ROWS = 50000

function normalizeRegion(region) {
	if (!region || typeof region !== "string") return DEFAULT_REGION
	return region.trim().toLowerCase()
}

function buildPagination(page = 1, pageSize = 50) {
	const safePage = Math.max(1, Number(page) || 1)
	const safeSize = Math.min(200, Math.max(1, Number(pageSize) || 50))
	return { limit: safeSize, offset: (safePage - 1) * safeSize }
}

function formatUtcDate(input) {
	const d = new Date(input)
	if (Number.isNaN(d.getTime())) return null
	return d.toISOString().slice(0, 10)
}

function computeDateBounds(from, to) {
	const start = formatUtcDate(from) || "1970-01-01"
	const end = formatUtcDate(to) || "2999-12-31"
	return { start, end }
}

function mapOverviewRow(row) {
	return {
		id: row.id,
		region: row.region,
		status: row.status,
		amountCents: Number(row.amount_cents) || 0,
		createdAt: row.created_at,
	}
}

function mapExportRow(row) {
	return {
		id: row.id,
		region: row.region,
		status: row.status,
		amountCents: Number(row.amount_cents) || 0,
		createdAt: row.created_at,
	}
}
async function getRegionOverview(db, query) {
	const region = normalizeRegion(query.region)
	const { limit, offset } = buildPagination(query.page, query.pageSize)
	const { start, end } = computeDateBounds(query.from, query.to)

	const conditions = [
		"status != 'cancelled'",
		"deleted_at IS NULL",
		"created_at >= $1",
		"created_at < $2",
		"region = $3",
	]
	const values = [start, end, region, limit, offset]

	const sql = \`
		SELECT id, region, status, amount_cents, created_at
		FROM analytics_events
		WHERE \${conditions.join(" AND ")}
		ORDER BY created_at DESC
		LIMIT $\${values.length - 1} OFFSET $\${values.length}
	\`
	const result = await db.query(sql, values)
	return result.rows.map(mapOverviewRow)
}
${filler(420, "analyticsHelper")}

async function exportRegionRows(db, query) {
	const region = normalizeRegion(query.region)
	const { start, end } = computeDateBounds(query.from, query.to)

	const conditions = ["created_at >= $1", "created_at <= $2", "region = $3"]
	const values = [start, end, region, MAX_EXPORT_ROWS]

	const sql = \`
		SELECT id, region, status, amount_cents, created_at
		FROM analytics_events
		WHERE \${conditions.join(" AND ")}
		ORDER BY created_at DESC
		LIMIT $\${values.length}
	\`
	const result = await db.query(sql, values)
	return result.rows.map(mapExportRow)
}
${filler(120, "analyticsTail")}

module.exports = {
	getRegionOverview,
	exportRegionRows,
	normalizeRegion,
	computeDateBounds,
	buildPagination,
	${fillerExports(260, "analyticsHelper")},
	${fillerExports(120, "analyticsTail")},
}
`

const BIG_SERVICE_FILES: Record<string, string> = {
	"package.json": JSON.stringify(
		{ name: "analytics-demo", version: "1.0.0", main: "server/analyticsService.js" },
		null,
		2,
	),
	"server/analyticsService.js": BIG_SERVICE_JS,
	"server/routes.js": `const { getRegionOverview, exportRegionRows } = require("./analyticsService")

async function overviewHandler(req, res, db) {
	const data = await getRegionOverview(db, req.query)
	res.json({ ok: true, data })
}

async function exportHandler(req, res, db) {
	const rows = await exportRegionRows(db, req.query)
	res.json({ ok: true, rows })
}

module.exports = { overviewHandler, exportHandler }
`,
}

const LONG_BIG_SERVICE: TestScenario = {
	name: "long_big_service_compare_then_fix",
	description:
		"Very large service file (~800 lines): compare two queries, then align them, then restate — mirrors the reference transcript",
	expectedMaxTurns: 12,
	tags: ["long", "longsuite", "context", "reread"],
	hideFileContents: true,
	files: BIG_SERVICE_FILES,
	userPrompt:
		"Confirm whether `getRegionOverview` and `exportRegionRows` in `server/analyticsService.js` return the same rows for the same date range. If they differ, list every exact filter difference.",
	followUpPrompts: [
		"Make `exportRegionRows` return exactly the same rows as `getRegionOverview` for the same date range, keeping the export row cap. Edit only `server/analyticsService.js`.",
		"Without reading the file again, reply in 2 lines: the exact WHERE conditions now shared by both functions, and the one intentional difference that remains.",
	],
	verifyFn: (files) => {
		const svc = files["server/analyticsService.js"] || ""
		const exportIdx = svc.indexOf("async function exportRegionRows")
		if (exportIdx === -1) return "exportRegionRows missing"
		const exportBody = svc.slice(exportIdx)
		if (!exportBody.includes("status != 'cancelled'")) return "exportRegionRows missing status != 'cancelled'"
		if (!exportBody.includes("deleted_at IS NULL")) return "exportRegionRows missing deleted_at IS NULL"
		if (!/created_at < \$/.test(exportBody)) return "exportRegionRows missing exclusive end-date bound"
		if (!/MAX_EXPORT_ROWS/.test(exportBody)) return "exportRegionRows lost its export row cap"
		return null
	},
}

// ────────────────────────────────────────────────────────────
//  Scenario 3 — multi-file refactor (duplicate helper in 5 files)
// ────────────────────────────────────────────────────────────

const DUP_BLOCK = `function normalizeKey(value) {
	if (value === null || value === undefined) return ""
	return String(value).trim().toLowerCase().replace(/\\s+/g, "-")
}
`

function dupModule(name: string, extra: string): string {
	return `const PREFIX = "${name}"

${DUP_BLOCK}
${extra}
module.exports = { normalizeKey, PREFIX }
`
}

const REFACTOR_FILES: Record<string, string> = {
	"package.json": JSON.stringify({ name: "refactor-demo", version: "1.0.0", main: "src/index.js" }, null, 2),
	"src/index.js": `const a = require("./modules/alpha")
const b = require("./modules/beta")
const c = require("./modules/gamma")
const d = require("./modules/delta")
const e = require("./modules/epsilon")

module.exports = { a, b, c, d, e }
`,
	"src/modules/alpha.js": dupModule(
		"alpha",
		`function alphaLookup(rows, key) {
	const target = normalizeKey(key)
	return rows.find((row) => normalizeKey(row.key) === target) || null
}
`,
	),
	"src/modules/beta.js": dupModule(
		"beta",
		`function betaLookup(rows, key) {
	const target = normalizeKey(key)
	return rows.filter((row) => normalizeKey(row.key) === target)
}
`,
	),
	"src/modules/gamma.js": dupModule(
		"gamma",
		`${filler(40, "gammaHelper")}
function gammaCount(rows, key) {
	return betaSafe(rows, key).length
}

function betaSafe(rows, key) {
	const target = normalizeKey(key)
	return rows.filter((row) => normalizeKey(row.key) === target)
}
`,
	),
	"src/modules/delta.js": dupModule(
		"delta",
		`function deltaIndex(rows) {
	const out = {}
	for (const row of rows) {
		out[normalizeKey(row.key)] = row
	}
	return out
}
`,
	),
	"src/modules/epsilon.js": dupModule(
		"epsilon",
		`function epsilonMerge(left, right) {
	const index = deltaIndexSafe(right)
	return left.map((row) => index[normalizeKey(row.key)] || row)
}

function deltaIndexSafe(rows) {
	const out = {}
	for (const row of rows) {
		out[normalizeKey(row.key)] = row
	}
	return out
}
`,
	),
}

const LONG_MULTI_FILE_REFACTOR: TestScenario = {
	name: "long_multi_file_refactor",
	description:
		"Five modules duplicate `normalizeKey`; find the duplication, extract a shared util, update every call site, then verify",
	expectedMaxTurns: 14,
	tags: ["long", "longsuite", "context", "refactor"],
	hideFileContents: true,
	files: REFACTOR_FILES,
	userPrompt:
		"List every module under `src/modules/` that defines its own `normalizeKey`, and say whether the bodies are identical.",
	followUpPrompts: [
		"Create `src/utils/normalizeKey.js` exporting a single `normalizeKey` and make all five modules require it instead of defining their own copy.",
		"Confirm no module under `src/modules/` still defines `normalizeKey` locally, and report which files now import it.",
	],
	verifyFn: (files) => {
		const util = files["src/utils/normalizeKey.js"] || ""
		if (!util.includes("function normalizeKey")) return "shared util src/utils/normalizeKey.js missing"
		for (const m of ["alpha", "beta", "gamma", "delta", "epsilon"]) {
			const body = files[`src/modules/${m}.js`] || ""
			if (!body.includes("require(") || !body.includes("normalizeKey"))
				return `${m}.js does not require the shared util`
			if (/function\s+normalizeKey/.test(body)) return `${m}.js still defines its own normalizeKey`
		}
		return null
	},
}

// ────────────────────────────────────────────────────────────
//  Scenario 4 — deep debug chain across four files
// ────────────────────────────────────────────────────────────

const DEBUG_FILES: Record<string, string> = {
	"package.json": JSON.stringify(
		{
			name: "debug-demo",
			version: "1.0.0",
			main: "src/handler.js",
			scripts: { test: "node test/serialize.test.js" },
		},
		null,
		2,
	),
	"src/config.js": `module.exports = {
	PAGE_SIZE: 50,
	MAX_PAGE_SIZE: 200,
	SERIALIZE_KEYS: ["id", "name", "amount_cents"],
}
`,
	"src/client.js": `const config = require("./config")

function fetchPage(cursor) {
	const limit = cursor && cursor.limit ? cursor.limit : config.PAGE_SIZE
	return { limit: Math.min(limit, config.PAGE_SIZE), offset: cursor ? cursor.offset || 0 : 0 }
}

module.exports = { fetchPage }
`,
	"src/handler.js": `const { fetchPage } = require("./client")
const { serialize } = require("./serializer")

async function handleList(db, cursor) {
	const page = fetchPage(cursor)
	const rows = await db.query("SELECT * FROM items LIMIT $1 OFFSET $2", [page.limit, page.offset])
	return rows.map(serialize)
}

module.exports = { handleList }
`,
	"src/serializer.js": `const config = require("./config")

function serialize(row) {
	const out = {}
	for (const key of config.SERIALIZE_KEYS) {
		out[key] = row[key]
	}
	out.amount = Number(row.amount_cents) / 100
	return out
}

module.exports = { serialize }
`,
	"test/serialize.test.js": `const assert = require("assert")
const { serialize } = require("../src/serializer")

assert.deepStrictEqual(serialize({ id: 1, name: "x", amount_cents: 250 }), {
	id: 1,
	name: "x",
	amount_cents: 250,
	amount: 2.5,
})
console.log("serialize tests passed")
`,
}

const LONG_DEBUG_CHAIN: TestScenario = {
	name: "long_debug_chain",
	description:
		"Trace a pagination bug across config → client → handler, fix the root cause, add a regression test, then restate",
	expectedMaxTurns: 13,
	tags: ["long", "longsuite", "context", "debug"],
	hideFileContents: true,
	files: DEBUG_FILES,
	userPrompt:
		"Requests for `MAX_PAGE_SIZE` items are silently capped at 50. Trace which file causes the cap and name the exact line responsible. Do not edit yet.",
	followUpPrompts: [
		"Fix the root cause in `src/client.js` so a caller can request up to `MAX_PAGE_SIZE` items while still defaulting to `PAGE_SIZE`.",
		"Add a regression test to `test/serialize.test.js` that asserts the page limit for a caller requesting 200 items.",
		"Without reading any file again, reply in 2 lines: the file and line you changed, and the new limit behaviour.",
	],
	verifyFn: (files) => {
		const client = files["src/client.js"] || ""
		if (/Math\.min\(limit,\s*config\.PAGE_SIZE\)/.test(client)) return "client.js still caps at PAGE_SIZE"
		if (!/MAX_PAGE_SIZE/.test(client)) return "client.js does not reference MAX_PAGE_SIZE"
		const test = files["test/serialize.test.js"] || ""
		if (test.trim() === DEBUG_FILES["test/serialize.test.js"].trim()) return "regression test was not added"
		return null
	},
}

export const LONG_SCENARIOS: TestScenario[] = [
	LONG_INVOICE_CHAIN,
	LONG_BIG_SERVICE,
	LONG_MULTI_FILE_REFACTOR,
	LONG_DEBUG_CHAIN,
]
