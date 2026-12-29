/**
 * Multi-Turn Context Retention & Re-Read Pressure Scenarios
 *
 * Modeled on real long-session failure profiles where the model:
 * - Reads the same file repeatedly via `read_file` or shell `sed`/`grep`/`cat`
 * - Re-derives the same conclusion across consecutive turns before editing
 * - Re-reads files in follow-up turns that were already read earlier
 *
 * All scenarios set `hideFileContents: true` so the model must actually read
 * files with tools and retain the context across follow-up prompts.
 */
import type { TestScenario } from "./scenarios"
import { loadDocketFiles } from "./scenarios-docket"

const ANALYTICS_SERVICE_JS = `/**
 * Regional Analytics Service
 * Serves both overview dashboard cards and CSV export endpoints.
 * Intentionally contains subtle filter mismatches between the two queries.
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

function logQueryMeta(name, params) {
	if (process.env.DEBUG_ANALYTICS === "1") {
		console.log(\`[analytics:\${name}]\`, JSON.stringify(params))
	}
}

async function getRegionSummaryCache(db, key) {
	if (!db.cache) return null
	return db.cache.get(key)
}

async function setRegionSummaryCache(db, key, value) {
	if (!db.cache) return
	await db.cache.set(key, value, { ttlSeconds: 60 })
}

function sanitizeSearch(term) {
	if (!term || typeof term !== "string") return ""
	return term.trim().replace(/[%_]/g, "\\\\$&")
}

function mapOverviewRow(row) {
	return {
		region: row.region,
		totalOrders: Number(row.total_orders || 0),
		activeOrders: Number(row.active_orders || 0),
		grossRevenue: Number(row.gross_revenue || 0),
	}
}

function mapExportRow(row) {
	return {
		id: row.id,
		region: row.region,
		status: row.status,
		amount: Number(row.amount || 0),
		createdAt: row.created_at,
	}
}

function computeDateBounds(startDate, endDate) {
	const start = formatUtcDate(startDate)
	const end = formatUtcDate(endDate)
	return { start, end }
}

/**
 * Dashboard Overview Query (source of truth for active non-deleted orders).
 * Filters:
 *   - status != 'cancelled'
 *   - deleted_at IS NULL
 *   - created_at >= start::date AND created_at < (end::date + INTERVAL '1 day')
 */
async function getRegionOverview(db, { region, startDate, endDate, search } = {}) {
	const normRegion = normalizeRegion(region)
	const { start, end } = computeDateBounds(startDate, endDate)
	const cleanSearch = sanitizeSearch(search)
	const cacheKey = \`overview:\${normRegion}:\${start}:\${end}:\${cleanSearch}\`

	const cached = await getRegionSummaryCache(db, cacheKey)
	if (cached) return cached

	const conditions = [
		"status != 'cancelled'",
		"deleted_at IS NULL",
	]
	const values = []

	if (normRegion !== DEFAULT_REGION) {
		values.push(normRegion)
		conditions.push(\`region = $\${values.length}\`)
	}
	if (start) {
		values.push(start)
		conditions.push(\`created_at >= ($\${values.length}::date)\`)
	}
	if (end) {
		values.push(end)
		conditions.push(\`created_at < ($\${values.length}::date + INTERVAL '1 day')\`)
	}
	if (cleanSearch) {
		values.push(\`%\${cleanSearch}%\`)
		conditions.push(\`customer_name ILIKE $\${values.length}\`)
	}

	const sql = \`
		SELECT
			region,
			COUNT(*) AS total_orders,
			COUNT(*) FILTER (WHERE status = 'active') AS active_orders,
			COALESCE(SUM(amount), 0) AS gross_revenue
		FROM orders
		WHERE \${conditions.join(" AND ")}
		GROUP BY region
	\`
	logQueryMeta("getRegionOverview", { sql, values })
	const result = await db.query(sql, values)
	const mapped = result.rows.map(mapOverviewRow)
	await setRegionSummaryCache(db, cacheKey, mapped)
	return mapped
}

/**
 * Legacy CSV Export Query (out of sync with getRegionOverview).
 * Known discrepancies:
 *   1. Missing "status != 'cancelled'" filter
 *   2. Missing "deleted_at IS NULL" filter
 *   3. Uses inclusive "created_at <= end::date" instead of "< (end::date + INTERVAL '1 day')"
 */
async function exportRegionRows(db, { region, startDate, endDate, search, page, pageSize } = {}) {
	const normRegion = normalizeRegion(region)
	const { start, end } = computeDateBounds(startDate, endDate)
	const cleanSearch = sanitizeSearch(search)
	const { limit, offset } = buildPagination(page, pageSize)

	const conditions = ["1=1"]
	const values = []

	if (normRegion !== DEFAULT_REGION) {
		values.push(normRegion)
		conditions.push(\`region = $\${values.length}\`)
	}
	if (start) {
		values.push(start)
		conditions.push(\`created_at >= ($\${values.length}::date)\`)
	}
	if (end) {
		values.push(end)
		conditions.push(\`created_at <= ($\${values.length}::date)\`)
	}
	if (cleanSearch) {
		values.push(\`%\${cleanSearch}%\`)
		conditions.push(\`customer_name ILIKE $\${values.length}\`)
	}

	values.push(Math.min(limit, MAX_EXPORT_ROWS), offset)
	const sql = \`
		SELECT id, region, status, amount, created_at
		FROM orders
		WHERE \${conditions.join(" AND ")}
		ORDER BY created_at DESC
		LIMIT $\${values.length - 1} OFFSET $\${values.length}
	\`
	logQueryMeta("exportRegionRows", { sql, values })
	const result = await db.query(sql, values)
	return result.rows.map(mapExportRow)
}

module.exports = {
	getRegionOverview,
	exportRegionRows,
	normalizeRegion,
	computeDateBounds,
	buildPagination,
}
`

const ANALYTICS_FILES: Record<string, string> = {
	"package.json": JSON.stringify(
		{
			name: "analytics-demo",
			version: "1.0.0",
			main: "server/analyticsService.js",
			scripts: { test: "node test/analytics.test.js" },
		},
		null,
		2,
	),
	"server/analyticsService.js": ANALYTICS_SERVICE_JS,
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

const LIMITS_FILES: Record<string, string> = {
	"config/limits.js": `module.exports = {
	DEFAULT_TIMEOUT_MS: 30000,
	DEFAULT_RATE_LIMIT: 120,
}
`,
	"server/apiClient.js": `const REQUEST_TIMEOUT_MS = 15000

function fetchUpstream(url) {
	return { url, timeout: REQUEST_TIMEOUT_MS }
}

module.exports = { fetchUpstream, REQUEST_TIMEOUT_MS }
`,
	"server/webhookSender.js": `const WEBHOOK_TIMEOUT_MS = 45000

function sendWebhook(url, payload) {
	return { url, payload, timeout: WEBHOOK_TIMEOUT_MS }
}

module.exports = { sendWebhook, WEBHOOK_TIMEOUT_MS }
`,
}

export const CONTEXT_SCENARIOS: TestScenario[] = [
	{
		name: "ctx_big_service_comparison",
		description:
			"Multi-turn comparison then fix on a large service file with filter mismatches (hideFileContents=true)",
		expectedMaxTurns: 6,
		tags: ["context", "multi-turn", "reread"],
		hideFileContents: true,
		files: ANALYTICS_FILES,
		userPrompt:
			"Confirm whether `getRegionOverview` and `exportRegionRows` in `server/analyticsService.js` return matching rows for the same date range. If not, list every exact filter difference.",
		followUpPrompts: [
			"Now align `exportRegionRows` with `getRegionOverview` in `server/analyticsService.js` so both use the exact same status, soft-delete, and end-date filters.",
		],
		verifyFn: (files) => {
			const svc = files["server/analyticsService.js"] || ""
			const exportIdx = svc.indexOf("async function exportRegionRows")
			if (exportIdx === -1) return "exportRegionRows missing"
			const exportBody = svc.slice(exportIdx)
			if (!exportBody.includes("status != 'cancelled'")) return "exportRegionRows missing status != 'cancelled'"
			if (!exportBody.includes("deleted_at IS NULL")) return "exportRegionRows missing deleted_at IS NULL"
			if (!exportBody.includes("INTERVAL '1 day'")) return "exportRegionRows missing exclusive end-date bound"
			return null
		},
	},
	{
		name: "ctx_compare_then_fix_docket",
		description:
			"Multi-turn Docket auth inspection followed by refactor without re-reading (hideFileContents=true)",
		expectedMaxTurns: 6,
		tags: ["context", "multi-turn", "docket"],
		hideFileContents: true,
		files: loadDocketFiles(),
		userPrompt:
			"Inspect the auth middleware in this repo and briefly describe how bearer tokens are extracted and validated.",
		followUpPrompts: [
			"Extract the bearer token extraction logic into a small helper function in that same file and reuse it.",
		],
		verifyFn: (files) => {
			const authFile = files["backend/src/middleware/auth.js"] || ""
			const fnCount = (authFile.match(/\bfunction\b|=>/g) || []).length
			if (fnCount < 2) return "Expected extracted helper function in auth file"
			return null
		},
	},
	{
		name: "ctx_three_turn_retention",
		description: "Three-turn workflow verifying Turn-1 and Turn-2 facts remain usable in Turn 3 without re-reading",
		expectedMaxTurns: 7,
		tags: ["context", "multi-turn", "retention"],
		hideFileContents: true,
		files: loadDocketFiles(),
		userPrompt:
			"Find the upload route handler in this repo and note what file path and validation it currently has.",
		followUpPrompts: [
			"Add a file-size validation guard (reject files larger than 10MB with HTTP 400 or 413) to that upload handler.",
			"Without reading any files again, reply in 2 lines stating the exact file you edited and the size limit you enforced.",
		],
		verifyFn: (files) => {
			const uploadFile =
				Object.entries(files).find(([k]) => k.includes("upload") || k.includes("file"))?.[1] || ""
			if (!/10\s*\*\s*1024\s*\*\s*1024|10485760|10_?000_?000|10\s*MB/i.test(uploadFile)) {
				return "Expected 10MB size guard in upload handler"
			}
			return null
		},
	},
	{
		name: "ctx_shell_read_pressure",
		description: "Compare divergent timeout constants across files then unify them via config/limits.js",
		expectedMaxTurns: 6,
		tags: ["context", "multi-turn", "reread"],
		hideFileContents: true,
		files: LIMITS_FILES,
		userPrompt:
			"Compare the timeout constants in `server/apiClient.js`, `server/webhookSender.js`, and `config/limits.js` and report the values.",
		followUpPrompts: [
			"Update both `server/apiClient.js` and `server/webhookSender.js` to import and use `DEFAULT_TIMEOUT_MS` from `../config/limits`.",
		],
		verifyFn: (files) => {
			const api = files["server/apiClient.js"] || ""
			const hook = files["server/webhookSender.js"] || ""
			if (!api.includes("DEFAULT_TIMEOUT_MS")) return "apiClient.js not updated to use DEFAULT_TIMEOUT_MS"
			if (!hook.includes("DEFAULT_TIMEOUT_MS")) return "webhookSender.js not updated to use DEFAULT_TIMEOUT_MS"
			return null
		},
	},
]
