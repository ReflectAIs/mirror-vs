import * as fs from "fs/promises"
import * as path from "path"
import * as vscode from "vscode"
import matter from "gray-matter"

import type { MirrorProvider } from "../../core/webview/MirrorProvider"
import {
	getGlobalMirrorDirectory,
	getGlobalAgentsDirectory,
	getProjectAgentsDirectoryForCwd,
	getProjectMirrorDirectoryForCwd,
} from "../mirror-config"
import { directoryExists, fileExists } from "../mirror-config"
import { SkillMetadata, SkillContent } from "../../shared/skills"
import { modes, getAllModes } from "../../shared/modes"
import {
	validateSkillName as validateSkillNameShared,
	SkillNameValidationError,
	SKILL_NAME_MAX_LENGTH,
} from "@mirror-vs/types"
import { t } from "../../i18n"

// Re-export for convenience
export type { SkillMetadata, SkillContent }

interface PredefinedSkillTemplate {
	name: string
	description: string
	instructions: string
	modeSlugs?: string[]
}

const PREDEFINED_SKILLS: PredefinedSkillTemplate[] = [
	{
		name: "qa-browser-tester",
		description:
			"Systematic end-to-end web app QA testing: verifies flows, console/network errors, form validation, responsive layouts, and visual regressions.",
		modeSlugs: ["browser-tester", "code"],
		instructions: `# QA Browser Testing Workflow

1. **Preflight**: Confirm the dev server URL and inspect key routes/components before opening the browser.
2. **Happy-path & Edge Cases**: Navigate to the target page, test primary user flows, empty states, invalid inputs, and boundary values.
3. **Runtime Health**: Check for uncaught console errors, failed network requests (4xx/5xx), and broken assets.
4. **Layout & Responsiveness**: Verify desktop and mobile viewports using \`browser_screenshot\` / \`render_preview\`, checking for overlap, clipping, or horizontal overflow.
5. **Report**: Summarize exact pass/fail checks, reproduction steps for any bugs, and file/line references.`,
	},
	{
		name: "security-audit",
		description:
			"OWASP-aligned security review checking authentication, authorization, input validation, injection risks, secrets handling, and XSS/CSRF boundaries.",
		instructions: `# Security Audit Checklist

1. **Auth & Access Control**: Verify every sensitive route/handler enforces authentication and ownership/role checks.
2. **Injection & Input Validation**: Audit SQL/NoSQL queries, shell commands, path joins, and template rendering for unsanitized user input.
3. **Secrets & Config**: Ensure API keys, tokens, and credentials are never hardcoded, logged, or exposed to client bundles.
4. **Web Security**: Check CSP, CORS, CSRF protections, cookie flags (\`HttpOnly\`, \`Secure\`, \`SameSite\`), and HTML sanitization.
5. **Findings**: Rank issues by severity (Critical / High / Medium / Low) with concrete remediation diffs.`,
	},
	{
		name: "performance-profiler",
		description:
			"Frontend and backend performance audit targeting slow queries, unnecessary re-renders, bundle bloat, memory leaks, and missing caching.",
		instructions: `# Performance Profiling Guide

1. **Backend & Data**: Look for N+1 queries, unindexed lookups, synchronous blocking I/O on hot paths, and unbounded payloads.
2. **Frontend & Rendering**: Identify unnecessary React re-renders, unvirtualized long lists, heavy synchronous computations, and uncleaned listeners/timers.
3. **Bundle & Assets**: Check for oversized dependencies, missing code-splitting, and unoptimized images or source maps in production.
4. **Recommendations**: Prioritize fixes by user-visible latency/memory impact and verify with benchmarks or build stats.`,
	},
	{
		name: "api-contract-review",
		description:
			"Reviews REST, GraphQL, or RPC endpoints for schema validation, consistent error responses, status codes, and backward compatibility.",
		instructions: `# API Contract Review

1. **Request Validation**: Ensure inputs are strictly validated (e.g., Zod/schema) with clear 4xx error messages.
2. **Response Consistency**: Verify response shapes, pagination, and HTTP status codes match existing conventions.
3. **Backward Compatibility**: Flag breaking field renames, removed properties, or tightened constraints for existing clients.
4. **Idempotency & Retries**: Check mutation endpoints for safe retry behavior and proper error handling.`,
	},
	{
		name: "pr-code-review",
		description:
			"Thorough pre-merge code review focusing on correctness, edge cases, race conditions, test coverage, and maintainability.",
		instructions: `# Pre-Merge Code Review

1. **Correctness & Edge Cases**: Trace null/empty inputs, async race conditions, error paths, and cleanup logic.
2. **Duplication & Clarity**: Flag duplicated logic that should share a helper and overly nested functions.
3. **Test Coverage**: Verify new behavior and regression cases have focused, deterministic tests.
4. **Review Summary**: List blocking issues first, then non-blocking suggestions.`,
	},
	{
		name: "repo-content-scan",
		description:
			"Scans a repository's full history for suspicious content using one grep pass plus structural heuristics, without writing ad-hoc scripts.",
		instructions: `# Repository Content Scan

## Golden Rules
- Never write a new scan script per run. Use the commands below, adapted with \`execute_command\`.
- Always scan ALL refs, not just the current branch. Remote-only refs are a blind spot.
- Keep full output in a file; read it with \`read_command_output\` rather than printing it inline.

## Step 1: Enumerate refs
\`\`\`
git for-each-ref --format='%(refname:short)' refs/heads refs/tags
git ls-remote --heads --tags origin
\`\`\`
Compare the two lists. Any ref present remotely but not locally is a blind spot — fetch it before scanning.

## Step 2: One grep pass over all commits
\`\`\`
git grep -I -P -n --full-name '<pattern1>|<pattern2>' $(git rev-list --all) > /tmp/scan.txt 2>&1
\`\`\`
Use \`-P\` for PCRE patterns. If the shell lacks PCRE support, fall back to \`-E\` with POSIX patterns.
Batch the commit list if it is very large to stay under the argument limit.

## Step 3: Structural heuristics
Signatures alone miss novel payloads. Also flag:
- Files whose size is a large outlier versus other files with the same name across history.
- Lines longer than ~2000 characters.
- Long whitespace runs followed by code.
- Obfuscated identifier patterns such as \`_0x[0-9a-f]{4,}\`.

## Step 4: Report
For each hit, report the path, the commit, and which refs contain it. Deduplicate by path — the same file is usually hit in many commits.`,
	},
	{
		name: "history-rewrite",
		description:
			"Guarded workflow for rewriting repository history: bundle, dry-run in a temp clone, compare, apply, re-sweep — in that fixed order.",
		instructions: `# Guarded History Rewrite

## Golden Rules
- Never rewrite history without a verified backup bundle first.
- Never run the rewrite directly in the real repository before a dry-run in a temp clone.
- Callback flags take an INLINE code body, never a file path. A path is evaluated as a string literal and silently drops every file.
- Always compare refs and commit counts before and after. A ref-count drop means stop and restore.

## Step 1: Bundle
\`\`\`
git bundle create /tmp/backup.bundle --all
git bundle verify /tmp/backup.bundle
\`\`\`
Both commands must succeed. If verify fails, stop.

## Step 2: Dry-run in a temp clone
\`\`\`
git clone --mirror . /tmp/dryrun-repo
cd /tmp/dryrun-repo && <the rewrite command>
\`\`\`
Run the exact command you intend to use, in the clone.

## Step 3: Compare
In the clone, check:
\`\`\`
git rev-list --all --count
git for-each-ref --format='%(refname:short)' refs/heads refs/tags
git ls-tree -r --name-only <each-ref> | wc -l
\`\`\`
If any ref disappeared, any ref now has zero files, or the commit count collapsed, the command is wrong. Do not apply it.

## Step 4: Apply
Only after a clean dry-run, run the same command in the real repository.

## Step 5: Re-sweep
Re-run the scan skill and confirm the target content is gone from every ref.

## Restore
If anything went wrong:
\`\`\`
git fetch /tmp/backup.bundle 'refs/*:refs/*'
\`\`\`

## Verified command templates
Remove a path from all history:
\`\`\`
git filter-repo --path <path> --invert-paths
\`\`\`
Rename files (inline callback body — note the quotes):
\`\`\`
git filter-repo --filename-callback 'return filename.replace(b"<old>", b"<new>")'
\`\`\`
Strip content (inline callback body):
\`\`\`
git filter-repo --blob-callback 'if b"<pattern>" in blob.data: blob.data = blob.data.replace(b"<pattern>", b"")'
\`\`\``,
	},
	{
		name: "verified-command-templates",
		description:
			"Fill-in command templates for operations that are easy to improvise incorrectly, with the exact argument shapes that work.",
		instructions: `# Verified Command Templates

## Golden Rules
- Prefer a template over improvising. Improvised argument shapes are the most common source of silent data loss.
- Fill every placeholder. Never run a command that still contains \`<...>\`.
- Flags that expect an inline expression must receive code, not a path.

## History rewrite
Remove a path from all history:
\`\`\`
git filter-repo --path <path> --invert-paths
\`\`\`
Rename files — inline callback body:
\`\`\`
git filter-repo --filename-callback 'return filename.replace(b"<old>", b"<new>")'
\`\`\`
Strip content — inline callback body:
\`\`\`
git filter-repo --blob-callback 'if b"<pattern>" in blob.data: blob.data = blob.data.replace(b"<pattern>", b"")'
\`\`\`

## Backup and restore
\`\`\`
git bundle create <bundle-path> --all
git bundle verify <bundle-path>
git fetch <bundle-path> 'refs/*:refs/*'
\`\`\`

## Repository scan
\`\`\`
git grep -I -P -n --full-name '<pattern>' $(git rev-list --all) > <out-file> 2>&1
\`\`\`

## Long-running command
\`\`\`
<command> > <out-file> 2>&1
\`\`\`
Then read \`<out-file>\` with \`read_command_output\`. Never pipe into \`tail\`/\`head\`.`,
	},
]

const PREDEFINED_SKILL_NAMES = new Set(PREDEFINED_SKILLS.map((s) => s.name))

const BUNDLED_SKILLS: Array<{ pack: string; names: string[] }> = [
	{ pack: "ponytail", names: ["ponytail"] },
	{ pack: "unslop", names: ["unslop"] },
	{ pack: "immersive-section", names: ["immersive-section"] },
	{
		pack: "egm",
		names: [
			"egm",
			"egm-bootstrap",
			"egm-brainstorm",
			"egm-draft",
			"egm-drift-report",
			"egm-lite",
			"egm-resolve",
			"egm-review",
			"egm-review-loop",
		],
	},
	{ pack: "agent-reach", names: ["agent-reach"] },
	{ pack: "cloudflare-security-audit", names: ["cloudflare-security-audit"] },
	{ pack: "web-security-audit", names: ["web-security-audit"] },
]

const PREDEFINED_SKILL_NAMES_ALL = new Set([...PREDEFINED_SKILL_NAMES, ...BUNDLED_SKILLS.flatMap((pack) => pack.names)])

const PREDEFINED_SKILLS_ENABLED_BY_DEFAULT = new Set(["agent-reach"])

const LEGACY_PREDEFINED_SKILL_NAMES = [
	"qa-browser-tester",
	"security-audit",
	"performance-profiler",
	"api-contract-review",
	"pr-code-review",
	"repo-content-scan",
	"history-rewrite",
	"verified-command-templates",
]

/** Maximum characters of preamble kept in a skill summary. */
const SKILL_SUMMARY_PREAMBLE_CHARS = 1200

/**
 * Split a skill body into a short preamble (golden rules) plus a heading index.
 * Used to keep initial skill selection cheap while still telling the model what
 * sections exist and how to fetch them.
 */
/**
 * Headings whose content is treated as critical rules and always included in the
 * summary, regardless of where they appear in the body.
 */
const CRITICAL_SECTION_RE = /^(?:golden rules?|critical rules?|safety|must|never|important|warnings?)\b/i

export function summarizeSkillBody(body: string): { summary: string; index: string[] } {
	const lines = body.split("\n")
	const headings: string[] = []
	let firstHeadingLine = lines.length

	for (let i = 0; i < lines.length; i++) {
		const m = lines[i].match(/^(#{1,6})\s+(.*\S)\s*$/)
		if (!m) continue
		// A leading H1 is the skill title — keep it in the preamble rather than
		// treating it as the first section, so the golden rules that follow it are
		// not dropped from the summary.
		if (m[1].length === 1 && headings.length === 0 && firstHeadingLine === lines.length) {
			continue
		}
		if (firstHeadingLine === lines.length) firstHeadingLine = i
		headings.push(m[2])
	}

	const preamble = lines.slice(0, firstHeadingLine).join("\n").trim()
	const trimmedPreamble =
		preamble.length > SKILL_SUMMARY_PREAMBLE_CHARS
			? preamble.slice(0, SKILL_SUMMARY_PREAMBLE_CHARS) + "\n…[preamble truncated]"
			: preamble

	// Always include critical-rule sections, wherever they appear. A summary that
	// drops the safety rules is worse than no summary at all.
	const criticalBlocks: string[] = []
	for (const heading of headings) {
		if (!CRITICAL_SECTION_RE.test(heading)) continue
		const section = extractSkillSection(body, heading)
		if (section) criticalBlocks.push(section)
	}

	const indexBlock =
		headings.length > 0
			? [
					"",
					'SECTIONS (load on demand with skill(name, section="<heading>")):',
					...headings.map((h) => `- ${h}`),
				].join("\n")
			: ""

	const parts = [trimmedPreamble, ...criticalBlocks, indexBlock].filter(Boolean)
	return { summary: parts.join("\n\n").trim(), index: headings }
}

/**
 * Extract a single section from a skill body by heading name (case-insensitive,
 * prefix match). Returns the heading and everything up to the next heading of
 * the same or higher level.
 */
export function extractSkillSection(body: string, section: string): string | null {
	const lines = body.split("\n")
	const target = section.trim().toLowerCase()

	let start = -1
	let startLevel = 0

	for (let i = 0; i < lines.length; i++) {
		const m = lines[i].match(/^(#{1,6})\s+(.*\S)\s*$/)
		if (!m) continue
		const heading = m[2].trim().toLowerCase()
		if (heading === target || heading.startsWith(target)) {
			start = i
			startLevel = m[1].length
			break
		}
	}

	if (start === -1) return null

	let end = lines.length
	for (let i = start + 1; i < lines.length; i++) {
		const m = lines[i].match(/^(#{1,6})\s+/)
		if (m && m[1].length <= startLevel) {
			end = i
			break
		}
	}

	return lines.slice(start, end).join("\n").trim()
}

export class SkillsManager {
	private skills: Map<string, SkillMetadata> = new Map()
	private providerRef: WeakRef<MirrorProvider>
	private disposables: vscode.Disposable[] = []
	private isDisposed = false

	constructor(provider: MirrorProvider) {
		this.providerRef = new WeakRef(provider)
	}

	async initialize(): Promise<void> {
		await this.ensurePredefinedSkills()
		await this.discoverSkills()
		await this.setupFileWatchers()
	}

	private getDisabledSkillSet(): Set<string> {
		const provider = this.providerRef.deref()
		const list = provider?.contextProxy?.getValue?.("disabledSkills")
		return new Set(Array.isArray(list) ? list : [])
	}

	/**
	 * Seeds helpful predefined skills into global skills once on first run,
	 * marked disabled by default so users can enable only what they need.
	 */
	private async ensurePredefinedSkills(): Promise<void> {
		const provider = this.providerRef.deref()
		const globalState = provider?.context?.globalState
		if (!globalState || typeof globalState.get !== "function") {
			return
		}
		try {
			const globalSkillsDir = path.join(getGlobalMirrorDirectory(), "skills")
			const existingDisabled = provider?.contextProxy?.getValue?.("disabledSkills") ?? []
			const disabledSet = new Set<string>(Array.isArray(existingDisabled) ? existingDisabled : [])
			const previouslySeeded =
				globalState.get<string[]>("predefinedSkillCatalogNames") ??
				(globalState.get<boolean>("predefinedSkillsSeeded") ? LEGACY_PREDEFINED_SKILL_NAMES : [])
			const seededSet = new Set(previouslySeeded)

			// Preserve upstream layouts so relative references and helper scripts keep working.
			const extensionPath = provider?.context?.extensionPath
			if (extensionPath) {
				const packagedSkillsDir = path.join(extensionPath, "dist", "predefined-skills")
				const installedPacksDir = path.join(getGlobalMirrorDirectory(), "predefined-skills")
				for (const { pack } of BUNDLED_SKILLS) {
					const sourceDir = path.join(packagedSkillsDir, pack)
					const targetDir = path.join(installedPacksDir, pack)
					if (await directoryExists(sourceDir)) {
						await fs.mkdir(installedPacksDir, { recursive: true })
						// Merge additions from extension updates into existing packs. With
						// force:false, existing user files are preserved while newly bundled
						// skills and support files become available.
						await fs.cp(sourceDir, targetDir, {
							recursive: true,
							force: false,
							errorOnExist: false,
						})
					}
				}
			}

			for (const tpl of PREDEFINED_SKILLS) {
				const skillDir = path.join(globalSkillsDir, tpl.name)
				const skillMdPath = path.join(skillDir, "SKILL.md")
				if (!(await fileExists(skillMdPath))) {
					await fs.mkdir(skillDir, { recursive: true })
					const frontmatterData: Record<string, unknown> = {
						name: tpl.name,
						description: tpl.description,
					}
					if (tpl.modeSlugs && tpl.modeSlugs.length > 0) {
						frontmatterData.modeSlugs = tpl.modeSlugs
					}
					const content = matter.stringify(tpl.instructions, frontmatterData)
					await fs.writeFile(skillMdPath, content, "utf-8")
				}
				if (!seededSet.has(tpl.name)) disabledSet.add(tpl.name)
			}
			for (const { names } of BUNDLED_SKILLS) {
				for (const name of names) {
					if (!seededSet.has(name) && !PREDEFINED_SKILLS_ENABLED_BY_DEFAULT.has(name)) {
						disabledSet.add(name)
					}
				}
			}

			if (provider?.contextProxy?.setValue) {
				await provider.contextProxy.setValue("disabledSkills", Array.from(disabledSet))
			}
			await globalState.update("predefinedSkillCatalogNames", Array.from(PREDEFINED_SKILL_NAMES_ALL))
			await globalState.update("predefinedSkillsSeeded", true)
		} catch (error) {
			console.error("[SkillsManager] Failed to seed predefined skills:", error)
		}
	}

	async toggleSkill(skillName: string, enabled: boolean): Promise<void> {
		const provider = this.providerRef.deref()
		if (!provider?.contextProxy) return
		const existing = provider.contextProxy.getValue("disabledSkills") ?? []
		const next = new Set<string>(Array.isArray(existing) ? existing : [])
		if (enabled) {
			next.delete(skillName)
		} else {
			next.add(skillName)
		}
		await provider.contextProxy.setValue("disabledSkills", Array.from(next))
	}

	/**
	 * Discover all skills from global and project directories.
	 * Supports both generic skills (skills/) and mode-specific skills (skills-{mode}/).
	 * Also supports symlinks:
	 * - .mirror/skills can be a symlink to a directory containing skill subdirectories
	 * - .mirror/skills/[dirname] can be a symlink to a skill directory
	 */
	async discoverSkills(): Promise<void> {
		this.skills.clear()
		const skillsDirs = await this.getSkillsDirectories()

		for (const { dir, source, mode } of skillsDirs) {
			await this.scanSkillsDirectory(dir, source, mode)
		}
	}

	/**
	 * Scan a skills directory for skill subdirectories.
	 * Handles two symlink cases:
	 * 1. The skills directory itself is a symlink (resolved by directoryExists using realpath)
	 * 2. Individual skill subdirectories are symlinks
	 */
	private async scanSkillsDirectory(dirPath: string, source: "global" | "project", mode?: string): Promise<void> {
		if (!(await directoryExists(dirPath))) {
			return
		}

		try {
			// Get the real path (resolves if dirPath is a symlink)
			const realDirPath = await fs.realpath(dirPath)

			// Read directory entries
			const entries = await fs.readdir(realDirPath)

			for (const entryName of entries) {
				const entryPath = path.join(realDirPath, entryName)

				// Check if this entry is a directory (follows symlinks automatically)
				const stats = await fs.stat(entryPath).catch(() => null)
				if (!stats?.isDirectory()) continue

				// Load skill metadata - the skill name comes from the entry name (symlink name if symlinked)
				await this.loadSkillMetadata(entryPath, source, mode, entryName)
			}
		} catch {
			// Directory doesn't exist or can't be read - this is fine
		}
	}

	/**
	 * Load skill metadata from a skill directory.
	 * @param skillDir - The resolved path to the skill directory (target of symlink if symlinked)
	 * @param source - Whether this is a global or project skill
	 * @param mode - The mode this skill is specific to (undefined for generic skills)
	 * @param skillName - The skill name (from symlink name if symlinked, otherwise from directory name)
	 */
	private async loadSkillMetadata(
		skillDir: string,
		source: "global" | "project",
		mode?: string,
		skillName?: string,
	): Promise<void> {
		const skillMdPath = path.join(skillDir, "SKILL.md")
		if (!(await fileExists(skillMdPath))) return

		try {
			const fileContent = await fs.readFile(skillMdPath, "utf-8")

			// Use gray-matter to parse frontmatter
			const { data: frontmatter, content: body } = matter(fileContent)

			// Validate required fields (only name and description for now)
			if (!frontmatter.name || typeof frontmatter.name !== "string") {
				console.error(`Skill at ${skillDir} is missing required 'name' field`)
				return
			}
			if (!frontmatter.description || typeof frontmatter.description !== "string") {
				console.error(`Skill at ${skillDir} is missing required 'description' field`)
				return
			}

			// Validate that frontmatter name matches the skill name (directory name or symlink name)
			// Per the Agent Skills spec: "name field must match the parent directory name"
			const effectiveSkillName = skillName || path.basename(skillDir)
			if (frontmatter.name !== effectiveSkillName) {
				console.error(`Skill name "${frontmatter.name}" doesn't match directory "${effectiveSkillName}"`)
				return
			}

			// Validate skill name per agentskills.io spec using shared validation
			const nameValidation = validateSkillNameShared(effectiveSkillName)
			if (!nameValidation.valid) {
				const errorMessage = this.getSkillNameErrorMessage(effectiveSkillName, nameValidation.error!)
				console.error(`Skill name "${effectiveSkillName}" is invalid: ${errorMessage}`)
				return
			}

			// Description constraints:
			// - 1-1024 chars
			// - non-empty (after trimming)
			const description = frontmatter.description.trim()
			if (description.length < 1 || description.length > 1024) {
				console.error(
					`Skill "${effectiveSkillName}" has an invalid description length: must be 1-1024 characters (got ${description.length})`,
				)
				return
			}

			// Parse modeSlugs from frontmatter (new format) or fall back to directory-based mode
			// Priority: frontmatter.modeSlugs > frontmatter.mode > directory mode
			let modeSlugs: string[] | undefined
			if (Array.isArray(frontmatter.modeSlugs)) {
				modeSlugs = frontmatter.modeSlugs.filter((s: unknown) => typeof s === "string" && s.length > 0)
				if (modeSlugs.length === 0) {
					modeSlugs = undefined // Empty array means "any mode"
				}
			} else if (typeof frontmatter.mode === "string" && frontmatter.mode.length > 0) {
				// Legacy single mode in frontmatter
				modeSlugs = [frontmatter.mode]
			} else if (mode) {
				// Fall back to directory-based mode (skills-{mode}/)
				modeSlugs = [mode]
			}

			// Create unique key combining name, source, and modeSlugs for override resolution
			// For backward compatibility, use first mode slug or undefined for the key
			const primaryMode = modeSlugs?.[0]
			const skillKey = this.getSkillKey(effectiveSkillName, source, primaryMode)

			this.skills.set(skillKey, {
				name: effectiveSkillName,
				description,
				path: skillMdPath,
				source,
				mode: primaryMode, // Deprecated: kept for backward compatibility
				modeSlugs, // New: array of mode slugs, undefined = any mode
			})
		} catch (error) {
			console.error(`Failed to load skill at ${skillDir}:`, error)
		}
	}

	/**
	 * Get skills available for the current mode.
	 * Resolves overrides: project > global, mode-specific > generic.
	 *
	 * @param currentMode - The current mode slug (e.g., 'code', 'architect')
	 */
	getSkillsForMode(currentMode: string): SkillMetadata[] {
		const resolvedSkills = new Map<string, SkillMetadata>()
		const disabledSet = this.getDisabledSkillSet()

		for (const skill of this.skills.values()) {
			if (disabledSet.has(skill.name)) continue
			// Check if skill is available in current mode:
			// - modeSlugs undefined or empty = available in all modes ("Any mode")
			// - modeSlugs array with values = available only if currentMode is in the array
			const isAvailableInMode = this.isSkillAvailableInMode(skill, currentMode)
			if (!isAvailableInMode) continue

			const existingSkill = resolvedSkills.get(skill.name)

			if (!existingSkill) {
				resolvedSkills.set(skill.name, skill)
				continue
			}

			// Apply override rules
			const shouldOverride = this.shouldOverrideSkill(existingSkill, skill)
			if (shouldOverride) {
				resolvedSkills.set(skill.name, skill)
			}
		}

		return Array.from(resolvedSkills.values())
	}

	/**
	 * Check if a skill is available in the given mode.
	 * - modeSlugs undefined or empty = available in all modes ("Any mode")
	 * - modeSlugs with values = available only if mode is in the array
	 */
	private isSkillAvailableInMode(skill: SkillMetadata, currentMode: string): boolean {
		// No mode restrictions = available in all modes
		if (!skill.modeSlugs || skill.modeSlugs.length === 0) {
			return true
		}
		// Check if current mode is in the allowed modes
		return skill.modeSlugs.includes(currentMode)
	}

	/**
	 * Determine if newSkill should override existingSkill based on priority rules.
	 * Priority: project > global, mode-specific > generic
	 */
	private shouldOverrideSkill(existing: SkillMetadata, newSkill: SkillMetadata): boolean {
		// Define source priority: project > global
		const sourcePriority: Record<string, number> = {
			project: 2,
			global: 1,
		}

		const existingPriority = sourcePriority[existing.source] ?? 0
		const newPriority = sourcePriority[newSkill.source] ?? 0

		// Higher priority source always wins
		if (newPriority > existingPriority) return true
		if (newPriority < existingPriority) return false

		// Same source: mode-specific overrides generic
		// A skill with modeSlugs (restricted) is more specific than one without (any mode)
		const existingHasModes = existing.modeSlugs && existing.modeSlugs.length > 0
		const newHasModes = newSkill.modeSlugs && newSkill.modeSlugs.length > 0
		if (newHasModes && !existingHasModes) return true
		if (!newHasModes && existingHasModes) return false

		// Same source and same mode-specificity: keep existing (first wins)
		return false
	}

	/**
	 * Get all skills (for UI display, debugging, etc.)
	 */
	getAllSkills(): SkillMetadata[] {
		return Array.from(this.skills.values())
	}

	async getSkillContent(name: string, currentMode?: string): Promise<SkillContent | null> {
		// If mode is provided, try to find the best matching skill
		let skill: SkillMetadata | undefined
		const disabledSet = this.getDisabledSkillSet()
		if (disabledSet.has(name)) return null

		if (currentMode) {
			const modeSkills = this.getSkillsForMode(currentMode)
			skill = modeSkills.find((s) => s.name === name)
		} else {
			// Fall back to any skill with this name
			skill = Array.from(this.skills.values()).find((s) => s.name === name)
		}

		if (!skill) return null

		// Read skill content from disk
		const fileContent = await fs.readFile(skill.path, "utf-8")
		const { content: body } = matter(fileContent)

		return {
			...skill,
			instructions: body.trim(),
		}
	}

	/**
	 * Return a lightweight skill summary: the golden rules / preamble plus a
	 * heading index, instead of the whole body. Keeps initial skill selection to
	 * roughly 500-800 tokens; sections can then be fetched on demand with
	 * `getSkillSection`.
	 */
	async getSkillSummary(name: string, currentMode?: string): Promise<SkillContent | null> {
		const full = await this.getSkillContent(name, currentMode)
		if (!full) return null

		const { summary, index } = summarizeSkillBody(full.instructions)
		return {
			...full,
			instructions: summary,
			sectionIndex: index,
		}
	}

	/**
	 * Return a single named section of a skill body (e.g. section="Step 6").
	 * Falls back to the full body when the section cannot be found.
	 */
	async getSkillSection(name: string, section: string, currentMode?: string): Promise<SkillContent | null> {
		const full = await this.getSkillContent(name, currentMode)
		if (!full) return null

		const trimmedSection = section.trim()
		const extracted = extractSkillSection(full.instructions, trimmedSection)
		if (extracted) {
			return {
				...full,
				instructions: extracted,
			}
		}

		// Try resolving a relative reference file inside the skill directory (e.g. "signs.md", "references/signs.md")
		const skillDir = path.dirname(full.path)
		const candidateRelPaths = [trimmedSection, path.join("references", trimmedSection)]
		for (const rel of candidateRelPaths) {
			if (!rel || path.isAbsolute(rel)) continue
			const resolved = path.resolve(skillDir, rel)
			if (!resolved.startsWith(skillDir + path.sep)) continue
			try {
				const stat = await fs.stat(resolved)
				if (stat.isFile()) {
					const refContent = await fs.readFile(resolved, "utf-8")
					return {
						...full,
						instructions: `# ${name} — ${path.relative(skillDir, resolved)}\n\n${refContent}`,
					}
				}
			} catch {
				// Not found; continue checking other candidates
			}
		}

		// Never re-emit the entire 32 KB SKILL.md when a requested section/file does not exist.
		const headings = full.instructions
			.split(/\r?\n/)
			.filter((line) => /^#{1,3}\s+/.test(line.trim()))
			.map((line) => line.trim().replace(/^#+\s+/, ""))
			.slice(0, 20)

		const refFiles: string[] = []
		try {
			const refsDir = path.join(skillDir, "references")
			const entries = await fs.readdir(refsDir)
			for (const entry of entries.slice(0, 20)) {
				refFiles.push(`references/${entry}`)
			}
		} catch {
			// No references directory
		}

		const parts = [`Section or reference '${trimmedSection}' not found in skill '${name}'.`]
		if (headings.length > 0) parts.push(`Available sections: ${headings.join(", ")}`)
		if (refFiles.length > 0) parts.push(`Available references: ${refFiles.join(", ")}`)
		parts.push("Pass one of the names above as `section`, or `full: true` to load the whole skill.")

		return {
			...full,
			instructions: parts.join("\n"),
		}
	}

	/**
	 * Get all skills metadata (for UI display)
	 * Returns skills from all sources without content
	 */
	getSkillsMetadata(): SkillMetadata[] {
		const disabledSet = this.getDisabledSkillSet()
		return this.getAllSkills().map((skill) => ({
			...skill,
			disabled: disabledSet.has(skill.name),
			predefined: PREDEFINED_SKILL_NAMES_ALL.has(skill.name),
		}))
	}

	/**
	 * Get a skill by name, source, and optionally mode
	 */
	getSkill(name: string, source: "global" | "project", mode?: string): SkillMetadata | undefined {
		const skillKey = this.getSkillKey(name, source, mode)
		return this.skills.get(skillKey)
	}

	/**
	 * Find a skill by name and source (regardless of mode).
	 * Useful for opening/editing skills where the exact mode key may vary.
	 */
	findSkillByNameAndSource(name: string, source: "global" | "project"): SkillMetadata | undefined {
		for (const skill of this.skills.values()) {
			if (skill.name === name && skill.source === source) {
				return skill
			}
		}
		return undefined
	}

	/**
	 * Validate skill name per agentskills.io spec using shared validation.
	 * Converts error codes to user-friendly error messages.
	 */
	private validateSkillName(name: string): { valid: boolean; error?: string } {
		const result = validateSkillNameShared(name)
		if (!result.valid) {
			return { valid: false, error: this.getSkillNameErrorMessage(name, result.error!) }
		}
		return { valid: true }
	}

	/**
	 * Convert skill name validation error code to a user-friendly error message.
	 */
	private getSkillNameErrorMessage(name: string, error: SkillNameValidationError): string {
		switch (error) {
			case SkillNameValidationError.Empty:
				return t("skills:errors.name_length", { maxLength: SKILL_NAME_MAX_LENGTH, length: name.length })
			case SkillNameValidationError.TooLong:
				return t("skills:errors.name_length", { maxLength: SKILL_NAME_MAX_LENGTH, length: name.length })
			case SkillNameValidationError.InvalidFormat:
				return t("skills:errors.name_format")
		}
	}

	/**
	 * Create a new skill
	 * @param name - Skill name (must be valid per agentskills.io spec)
	 * @param source - "global" or "project"
	 * @param description - Skill description
	 * @param modeSlugs - Optional mode restrictions (undefined/empty = any mode)
	 * @returns Path to created SKILL.md file
	 */
	async createSkill(
		name: string,
		source: "global" | "project",
		description: string,
		modeSlugs?: string[],
	): Promise<string> {
		// Validate skill name
		const validation = this.validateSkillName(name)
		if (!validation.valid) {
			throw new Error(validation.error)
		}

		// Validate description
		const trimmedDescription = description.trim()
		if (trimmedDescription.length < 1 || trimmedDescription.length > 1024) {
			throw new Error(t("skills:errors.description_length", { length: trimmedDescription.length }))
		}

		// Determine base directory
		let baseDir: string
		if (source === "global") {
			baseDir = getGlobalMirrorDirectory()
		} else {
			const provider = this.providerRef.deref()
			if (!provider?.cwd) {
				throw new Error(t("skills:errors.no_workspace"))
			}
			baseDir = getProjectMirrorDirectoryForCwd(provider.cwd)
		}

		// Always use the generic skills directory (mode info stored in frontmatter now)
		const skillsDir = path.join(baseDir, "skills")
		const skillDir = path.join(skillsDir, name)
		const skillMdPath = path.join(skillDir, "SKILL.md")

		// Check if skill already exists
		if (await fileExists(skillMdPath)) {
			throw new Error(t("skills:errors.already_exists", { name, path: skillMdPath }))
		}

		// Create the skill directory
		await fs.mkdir(skillDir, { recursive: true })

		// Generate SKILL.md content with frontmatter
		const titleName = name
			.split("-")
			.map((word) => word.charAt(0).toUpperCase() + word.slice(1))
			.join(" ")

		// Build frontmatter with optional modeSlugs
		const frontmatterLines = [`name: ${name}`, `description: ${trimmedDescription}`]
		if (modeSlugs && modeSlugs.length > 0) {
			frontmatterLines.push(`modeSlugs:`)
			for (const slug of modeSlugs) {
				frontmatterLines.push(`  - ${slug}`)
			}
		}

		const skillContent = `---
${frontmatterLines.join("\n")}
---

# ${titleName}

## Instructions

Add your skill instructions here.
`

		// Write the SKILL.md file
		await fs.writeFile(skillMdPath, skillContent, "utf-8")

		// Refresh skills list
		await this.discoverSkills()

		return skillMdPath
	}

	/**
	 * Delete a skill
	 * @param name - Skill name to delete
	 * @param source - Where the skill is located
	 * @param mode - Optional mode (to locate in skills-{mode}/ directory)
	 */
	async deleteSkill(name: string, source: "global" | "project", mode?: string): Promise<void> {
		// Find the skill
		const skill = this.getSkill(name, source, mode)
		if (!skill) {
			const modeInfo = mode ? ` (mode: ${mode})` : ""
			throw new Error(t("skills:errors.not_found", { name, source, modeInfo }))
		}

		// Get the skill directory (parent of SKILL.md)
		const skillDir = path.dirname(skill.path)

		// Delete the entire skill directory
		await fs.rm(skillDir, { recursive: true, force: true })

		// Refresh skills list
		await this.discoverSkills()
	}

	/**
	 * Move a skill to a different mode
	 * @param name - Skill name to move
	 * @param source - Where the skill is located ("global" or "project")
	 * @param currentMode - Current mode (undefined for generic skills)
	 * @param newMode - Target mode (undefined for generic skills)
	 */
	async moveSkill(
		name: string,
		source: "global" | "project",
		currentMode: string | undefined,
		newMode: string | undefined,
	): Promise<void> {
		// Don't move if source and destination are the same
		if (currentMode === newMode) {
			return
		}

		// Find the skill at its current location
		const skill = this.getSkill(name, source, currentMode)
		if (!skill) {
			const modeInfo = currentMode ? ` (mode: ${currentMode})` : ""
			throw new Error(t("skills:errors.not_found", { name, source, modeInfo }))
		}

		// Determine base directory
		let baseDir: string
		if (source === "global") {
			baseDir = getGlobalMirrorDirectory()
		} else {
			const provider = this.providerRef.deref()
			if (!provider?.cwd) {
				throw new Error(t("skills:errors.no_workspace"))
			}
			baseDir = getProjectMirrorDirectoryForCwd(provider.cwd)
		}

		// Determine source and destination directories
		const sourceDirName = currentMode ? `skills-${currentMode}` : "skills"
		const destDirName = newMode ? `skills-${newMode}` : "skills"
		const sourceDir = path.join(baseDir, sourceDirName, name)
		const destSkillsDir = path.join(baseDir, destDirName)
		const destDir = path.join(destSkillsDir, name)
		const destSkillMdPath = path.join(destDir, "SKILL.md")

		// Check if skill already exists at destination
		if (await fileExists(destSkillMdPath)) {
			throw new Error(t("skills:errors.already_exists", { name, path: destSkillMdPath }))
		}

		// Ensure destination skills directory exists
		await fs.mkdir(destSkillsDir, { recursive: true })

		// Move the skill directory
		await fs.rename(sourceDir, destDir)

		// Clean up empty source skills directory
		const sourceSkillsDir = path.join(baseDir, sourceDirName)
		try {
			const entries = await fs.readdir(sourceSkillsDir)
			if (entries.length === 0) {
				await fs.rmdir(sourceSkillsDir)
			}
		} catch {
			// Ignore errors - directory might not exist or have permission issues
		}

		// Refresh skills list
		await this.discoverSkills()
	}

	/**
	 * Update the mode associations for a skill by modifying its SKILL.md frontmatter.
	 * @param name - Skill name
	 * @param source - Where the skill is located ("global" or "project")
	 * @param newModeSlugs - New mode slugs (undefined/empty = any mode)
	 */
	async updateSkillModes(name: string, source: "global" | "project", newModeSlugs?: string[]): Promise<void> {
		// Find any skill with this name and source (regardless of current mode)
		let skill: SkillMetadata | undefined
		for (const s of this.skills.values()) {
			if (s.name === name && s.source === source) {
				skill = s
				break
			}
		}

		if (!skill) {
			throw new Error(t("skills:errors.not_found", { name, source, modeInfo: "" }))
		}

		// Read the current SKILL.md file
		const fileContent = await fs.readFile(skill.path, "utf-8")
		const { data: frontmatter, content: body } = matter(fileContent)

		// Update the frontmatter with new modeSlugs
		if (newModeSlugs && newModeSlugs.length > 0) {
			frontmatter.modeSlugs = newModeSlugs
			// Remove legacy mode field if present
			delete frontmatter.mode
		} else {
			// Empty/undefined = any mode, remove mode restrictions
			delete frontmatter.modeSlugs
			delete frontmatter.mode
		}

		// Serialize back to SKILL.md format
		const newContent = matter.stringify(body, frontmatter)
		await fs.writeFile(skill.path, newContent, "utf-8")

		// Refresh skills list
		await this.discoverSkills()
	}

	/**
	 * Get all skills directories to scan, including mode-specific directories.
	 */
	private async getSkillsDirectories(): Promise<
		Array<{
			dir: string
			source: "global" | "project"
			mode?: string
		}>
	> {
		const dirs: Array<{ dir: string; source: "global" | "project"; mode?: string }> = []
		const globalMirrorDir = getGlobalMirrorDirectory()
		const globalAgentsDir = getGlobalAgentsDirectory()
		const provider = this.providerRef.deref()
		const projectMirrorDir = provider?.cwd ? getProjectMirrorDirectoryForCwd(provider.cwd) : null
		const projectAgentsDir = provider?.cwd ? getProjectAgentsDirectoryForCwd(provider.cwd) : null

		// Get list of modes to check for mode-specific skills
		const modesList = await this.getAvailableModes()

		// Bundled packs are the lowest-priority source. User and project copies override them.
		for (const { pack } of BUNDLED_SKILLS) {
			dirs.push({
				dir: path.join(globalMirrorDir, "predefined-skills", pack, "skills"),
				source: "global",
			})
		}

		// Priority rules for skills with the same name:
		// 1. Source level: project > global (handled by shouldOverrideSkill in getSkillsForMode)
		// 2. Within the same source level: later-processed directories override earlier ones
		//    (via Map.set replacement during discovery - same source+mode+name key gets replaced)
		//
		// Processing order (later directories override earlier ones at the same source level):
		// - Global: .agents/skills first, then .mirror/skills (so .mirror wins)
		// - Project: .agents/skills first, then .mirror/skills (so .mirror wins)

		// Global .agents directories (lowest priority - shared across agents)
		dirs.push({ dir: path.join(globalAgentsDir, "skills"), source: "global" })
		for (const mode of modesList) {
			dirs.push({ dir: path.join(globalAgentsDir, `skills-${mode}`), source: "global", mode })
		}

		// Project .agents directories
		if (projectAgentsDir) {
			dirs.push({ dir: path.join(projectAgentsDir, "skills"), source: "project" })
			for (const mode of modesList) {
				dirs.push({ dir: path.join(projectAgentsDir, `skills-${mode}`), source: "project", mode })
			}
		}

		// Global .mirror directories (Mirror VS-specific, higher priority than .agents)
		dirs.push({ dir: path.join(globalMirrorDir, "skills"), source: "global" })
		for (const mode of modesList) {
			dirs.push({ dir: path.join(globalMirrorDir, `skills-${mode}`), source: "global", mode })
		}

		// Project .mirror directories (highest priority)
		if (projectMirrorDir) {
			dirs.push({ dir: path.join(projectMirrorDir, "skills"), source: "project" })
			for (const mode of modesList) {
				dirs.push({ dir: path.join(projectMirrorDir, `skills-${mode}`), source: "project", mode })
			}
		}

		return dirs
	}

	/**
	 * Get list of available modes (built-in + custom)
	 */
	private async getAvailableModes(): Promise<string[]> {
		const provider = this.providerRef.deref()
		const builtInModeSlugs = modes.map((m) => m.slug)

		if (!provider) {
			return builtInModeSlugs
		}

		try {
			const customModes = await provider.customModesManager.getCustomModes()
			const allModes = getAllModes(customModes)
			return allModes.map((m) => m.slug)
		} catch {
			return builtInModeSlugs
		}
	}

	private getSkillKey(name: string, source: string, mode?: string): string {
		return `${source}:${mode || "generic"}:${name}`
	}

	private async setupFileWatchers(): Promise<void> {
		// Skip if test environment is detected or VSCode APIs are not available
		if (process.env.NODE_ENV === "test" || !vscode.workspace.createFileSystemWatcher) {
			return
		}

		const provider = this.providerRef.deref()
		if (!provider?.cwd) return

		// Watch for changes in skills directories
		const globalMirrorDir = getGlobalMirrorDirectory()
		const globalAgentsDir = getGlobalAgentsDirectory()
		const projectMirrorDir = getProjectMirrorDirectoryForCwd(provider.cwd)
		const projectAgentsDir = getProjectAgentsDirectoryForCwd(provider.cwd)

		// Watch global .mirror skills directory
		this.watchDirectory(path.join(globalMirrorDir, "skills"))

		// Watch global .agents skills directory
		this.watchDirectory(path.join(globalAgentsDir, "skills"))

		// Watch project .mirror skills directory
		this.watchDirectory(path.join(projectMirrorDir, "skills"))

		// Watch project .agents skills directory
		this.watchDirectory(path.join(projectAgentsDir, "skills"))

		// Watch mode-specific directories for all available modes
		const modesList = await this.getAvailableModes()
		for (const mode of modesList) {
			// .mirror mode-specific
			this.watchDirectory(path.join(globalMirrorDir, `skills-${mode}`))
			this.watchDirectory(path.join(projectMirrorDir, `skills-${mode}`))
			// .agents mode-specific
			this.watchDirectory(path.join(globalAgentsDir, `skills-${mode}`))
			this.watchDirectory(path.join(projectAgentsDir, `skills-${mode}`))
		}
	}

	private watchDirectory(dirPath: string): void {
		if (process.env.NODE_ENV === "test" || !vscode.workspace.createFileSystemWatcher) {
			return
		}

		const pattern = new vscode.RelativePattern(dirPath, "**/SKILL.md")
		const watcher = vscode.workspace.createFileSystemWatcher(pattern)

		watcher.onDidChange(async (uri) => {
			if (this.isDisposed) return
			await this.discoverSkills()
		})

		watcher.onDidCreate(async (uri) => {
			if (this.isDisposed) return
			await this.discoverSkills()
		})

		watcher.onDidDelete(async (uri) => {
			if (this.isDisposed) return
			await this.discoverSkills()
		})

		this.disposables.push(watcher)
	}

	async dispose(): Promise<void> {
		this.isDisposed = true
		this.disposables.forEach((d) => d.dispose())
		this.disposables = []
		this.skills.clear()
	}
}
