/**
 * Compact Turn-1 Export & Route Map.
 *
 * Scans a bounded slice of workspace source files once on Turn 1 and emits a
 * tight, cache-stable `file:line symbol` outline (<= maxChars). This eliminates
 * discovery round-trips (`list_files` / `search_files` / preview reads) while
 * paying almost nothing per turn thanks to KV prefix caching.
 */
import path from "path"
import fs from "fs/promises"

const SOURCE_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs)$/i
const SKIP_DIR_RE =
	/(?:^|\/)(?:node_modules|dist|build|out|\.git|coverage|__tests__|__mocks__|vendor|target|skills|predefined-skills|fixtures)(?:\/|$)/i
const SKIP_FILE_RE = /\.(?:test|spec|min|d)\.[A-Za-z0-9]+$/i

const SYMBOL_LINE_RE =
	/^\s*(?:export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|interface|type|enum)\s+([A-Za-z_$][\w$]*)|(?:async\s+)?def\s+([A-Za-z_][\w]*)|class\s+([A-Za-z_][\w]*)|func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)|pub\s+(?:async\s+)?(?:fn|struct|enum|trait)\s+([A-Za-z_][\w]*)|(?:router|app)\.(?:get|post|put|patch|delete|use)\s*\(\s*['"]([^'"]+)['"])/

export interface RepoMapOptions {
	maxChars?: number
	maxFiles?: number
	maxSymbolsPerFile?: number
}

/**
 * Builds a compact, deterministic `relPath:line symbol` map for Turn-1 context.
 */
export async function buildCompactRepoMap(
	cwd: string,
	relFiles: string[],
	options: RepoMapOptions = {},
): Promise<string> {
	const maxChars = options.maxChars ?? 1500
	const maxFiles = options.maxFiles ?? 60
	const maxSymbolsPerFile = options.maxSymbolsPerFile ?? 4

	const candidates = relFiles
		.map((f) => f.replace(/\\/g, "/"))
		.filter((f) => SOURCE_EXT_RE.test(f) && !SKIP_DIR_RE.test(f) && !SKIP_FILE_RE.test(f))
		.sort()
		.slice(0, maxFiles)

	if (candidates.length === 0) return ""

	const lines: string[] = []
	let usedChars = 0

	for (const rel of candidates) {
		if (usedChars >= maxChars) break
		let raw: string
		try {
			const fullPath = path.join(cwd, rel)
			const stat = await fs.stat(fullPath)
			if (!stat.isFile() || stat.size > 200_000) continue
			raw = await fs.readFile(fullPath, "utf8")
		} catch {
			continue
		}

		const fileLines = raw.split(/\r?\n/)
		const entries: string[] = []
		for (let i = 0; i < fileLines.length && entries.length < maxSymbolsPerFile; i++) {
			const m = fileLines[i].match(SYMBOL_LINE_RE)
			if (!m) continue
			const sym = m[1] || m[2] || m[3] || m[4] || m[5] || (m[6] ? `route:${m[6]}` : "")
			if (sym) {
				entries.push(`L${i + 1}:${sym}`)
			}
		}
		if (entries.length === 0) continue

		const line = `- ${rel} (${entries.join(", ")})`
		if (usedChars + line.length + 1 > maxChars) break
		lines.push(line)
		usedChars += line.length + 1
	}

	return lines.join("\n")
}
