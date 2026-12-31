/**
 * Optional argument linter hook.
 *
 * A small, data-driven validation layer for tool arguments. Rules are declared as
 * data (per-tool argument validators) rather than hardcoded checks for one tool's
 * flags, so new validators can be added — or supplied by users — without touching
 * the execution path.
 *
 * The built-in validators describe generic mistakes, e.g. "a flag that expects an
 * inline expression was given a filesystem path".
 */

export interface ArgumentLintRule {
	/** Stable id, used for user overrides. */
	id: string
	/** Human-readable message shown when the rule fires. */
	message: string
	/**
	 * Flags that expect an inline expression/code body rather than a path.
	 * When one of these is given a value that looks like an existing file path,
	 * the rule fires.
	 */
	inlineExpressionFlags?: string[]
	/** Optional custom predicate. Return a message to fire, or null. */
	check?: (command: string) => string | null
}

export interface ArgumentLintResult {
	ok: boolean
	violations: Array<{ ruleId: string; message: string }>
}

/** Heuristic: does a value look like a filesystem path rather than inline code? */
export function looksLikePath(value: string): boolean {
	const v = value.trim()
	if (!v) return false
	if (/^\.{0,2}\//.test(v)) return true
	if (/^[A-Za-z]:\\/.test(v)) return true
	if (/^[\w./-]+\.(?:py|js|ts|sh|rb|pl|txt|json|yaml|yml)$/i.test(v)) return true
	return false
}

/** Heuristic: does a value look like an inline expression/code body? */
export function looksLikeInlineCode(value: string): boolean {
	return /\b(?:return|lambda|def|function|=>)\b|[;=()[\]]/.test(value)
}

/**
 * Commands that finish quickly and produce bounded output. Piping one of these
 * into head/tail is harmless, so the exit-code rule must not block it.
 */
const FAST_READ_ONLY_COMMANDS = [
	"ls",
	"cat",
	"head",
	"tail",
	"wc",
	"echo",
	"printf",
	"printenv",
	"ps",
	"lsof",
	"pgrep",
	"whoami",
	"uname",
	"id",
	"stat",
	"du",
	"df",
	"readlink",
	"pwd",
	"find",
	"rg",
	"grep",
	"egrep",
	"fgrep",
	"jq",
	"sed",
	"awk",
	"sort",
	"uniq",
	"cut",
	"tr",
	"env",
	"git status",
	"git diff",
	"git log",
	"git show",
	"git branch",
	"git ls-files",
	"git rev-parse",
	"unzip -l",
	"node -e",
	"python3 -c",
	"tsc",
	"npx tsc",
	"eslint",
	"npx eslint",
	"vitest",
	"npx vitest",
	"jest",
	"pytest",
	"go vet",
	"cargo check",
]

const FAST_SUBCOMMAND_RE = /\b(?:typecheck|check-types|lint)\b/i

/** True when a pipeline stage is a fast, read-only command. */
export function isFastReadOnlyCommand(stage: string): boolean {
	const normalized = stage
		.replace(/^[A-Z_][A-Z0-9_]*=\S+\s+/, "")
		.trim()
		.toLowerCase()
	if (FAST_READ_ONLY_COMMANDS.some((cmd) => normalized === cmd || normalized.startsWith(`${cmd} `))) {
		return true
	}
	return /^(?:pnpm|npm|yarn|npx)\b/.test(normalized) && FAST_SUBCOMMAND_RE.test(normalized)
}

/**
 * Peel leading `cd <dir> &&` / `VAR=value` prefixes so the real producer of a
 * pipeline stage is inspected. Without this, `cd src && grep -n x file | head`
 * looks like a non-fast command and gets blocked.
 */
function producerStage(stage: string): string {
	let s = stage.trim()
	for (let i = 0; i < 4; i++) {
		const next = s.replace(/^cd\s+[^&;]+\s*(?:&&|;)\s*/, "").replace(/^[A-Za-z_][A-Za-z0-9_]*=\S+\s+/, "")
		if (next === s) break
		s = next
	}
	return s
}

/**
 * Default validators. Generic: they describe the shape of the mistake, not a
 * specific product.
 */
export const DEFAULT_ARGUMENT_LINT_RULES: ArgumentLintRule[] = [
	{
		id: "inline-expression-given-path",
		message:
			"A flag that expects an inline expression was given a filesystem path. " +
			"The value is evaluated as an expression, so a bare path becomes a string literal " +
			"and silently does nothing. Pass the expression inline instead.",
		inlineExpressionFlags: [
			"--filename-callback",
			"--blob-callback",
			"--commit-callback",
			"--tag-callback",
			"--refname-callback",
			"--message-callback",
			"--name-callback",
			"--email-callback",
			"--eval",
			"--expression",
		],
	},
	{
		id: "long-command-piped-to-tail",
		message:
			"A long-running command is piped into tail/head, which buffers all output and hides the exit code. " +
			"Redirect to a file and read it instead.",
		check: (command) => {
			const stages = command
				.split("|")
				.map((s) => s.trim())
				.filter(Boolean)
			if (stages.length < 2) return null
			const last = stages[stages.length - 1]
			if (!/^(?:tail|head)\b/.test(last)) return null
			if (/^tail\s+.*-f\b/.test(last)) return null
			// Only block when the producer is a genuinely long-running command.
			// Reading a file or grepping a tree and limiting the preview is a
			// normal inspection idiom and keeps its exit code under pipefail.
			// `cd src && grep ... | head` must be judged on the real producer.
			if (isFastReadOnlyCommand(producerStage(stages[0]))) return null
			if (stages.slice(0, -1).every((stage) => isFastReadOnlyCommand(producerStage(stage)))) return null
			return "long-command-piped-to-tail"
		},
	},
]

/** User-supplied linter overrides. */
export interface ArgumentLintOverrides {
	disabled?: string[]
	extra?: ArgumentLintRule[]
}

/** Build the effective rule set. */
export function buildLintRuleSet(overrides?: ArgumentLintOverrides): ArgumentLintRule[] {
	const disabled = new Set(overrides?.disabled ?? [])
	return [...DEFAULT_ARGUMENT_LINT_RULES.filter((r) => !disabled.has(r.id)), ...(overrides?.extra ?? [])]
}

/** Extract the value given to a flag, supporting `--flag value` and `--flag=value`. */
export function flagValue(command: string, flag: string): string | undefined {
	const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
	const re = new RegExp(`${escaped}(?:\\s*=\\s*|\\s+)(?:"([^"]*)"|'([^']*)'|(\\S+))`)
	const m = command.match(re)
	if (!m) return undefined
	return (m[1] ?? m[2] ?? m[3] ?? "").trim()
}

/** Lint a command against the rule set. */
export function lintCommand(command: string, overrides?: ArgumentLintOverrides): ArgumentLintResult {
	const rules = buildLintRuleSet(overrides)
	const violations: ArgumentLintResult["violations"] = []

	for (const rule of rules) {
		if (rule.inlineExpressionFlags) {
			for (const flag of rule.inlineExpressionFlags) {
				const value = flagValue(command, flag)
				if (value === undefined) continue
				if (looksLikePath(value) && !looksLikeInlineCode(value)) {
					violations.push({ ruleId: rule.id, message: `${rule.message} (flag: ${flag}, value: "${value}")` })
					break
				}
			}
		}

		if (rule.check) {
			const msg = rule.check(command)
			if (msg) {
				violations.push({ ruleId: msg === rule.id ? rule.id : rule.id, message: rule.message })
			}
		}
	}

	return { ok: violations.length === 0, violations }
}
