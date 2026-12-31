/**
 * Sandbox Test Harness
 *
 * Sends real prompts to an OpenAI-compatible API (DeepSeek V4 Flash),
 * processes tool calls in a sandboxed filesystem, and captures full
 * conversation traces for performance analysis.
 */
import OpenAI from "openai"
import { executeTool, type ToolInvocation, type SandboxProject } from "./mock-tools"
import { pruneHistoricalToolResults } from "../../core/task/pruneHistoricalToolResults"
import type { ApiMessage } from "../../core/task-persistence/apiMessages"
import { ToolRepetitionDetector } from "../../core/tools/ToolRepetitionDetector"
import { NativeToolCallParser } from "../../core/assistant-message/NativeToolCallParser"
import {
	extractShellReadPaths,
	recordAndBuildReadBudgetNudge,
	recordReadRange,
	shouldShortCircuitReadRange,
	invalidateReadRanges,
	type ReadBudgetTaskState,
} from "../../core/tools/helpers/readBudget"
import { buildCompactRepoMap } from "../../core/environment/repoMap"
import { resolveAutoReasoningEffort } from "../../api/providers/utils/autoReasoningEffort"
import {
	deriveFindingFromToolResult,
	formatFindings,
	recordFinding,
	type Finding,
} from "../../core/environment/findings"
import { buildEscalationReminder, trackToolCall, type ToolCallTracker } from "../../core/environment/escalation"
import {
	buildReasoningLoopReminder,
	trackReasoningTurn,
	type ReasoningLoopState,
} from "../../core/environment/reasoningLoop"
import { isSubstantiveFinalAnswer } from "../../core/task/plainTextCompletion"
import { isOpenRouterPromptCachingModel } from "../../../packages/types/src/providers/openrouter"
import { addCacheBreakpoints as addAnthropicCacheBreakpoints } from "../../api/transform/caching/anthropic"

// ────────────────────────────────────────────────────────────
//  Types
// ────────────────────────────────────────────────────────────

export interface HarnessConfig {
	apiKey: string
	baseUrl: string
	model: string
	maxTurns: number
	temperature?: number
}

export interface TurnTrace {
	turnIndex: number
	requestTimestamp: number
	responseTimestamp: number
	latencyMs: number
	timeToFirstTokenMs: number
	inputTokens: number
	outputTokens: number
	totalTokens: number
	cachedTokens: number
	cacheWriteTokens: number
	upstreamCost?: number
	assistantText: string
	reasoningText: string
	toolCalls: ToolInvocation[]
	isCompletion: boolean
}

export interface PromptSegment {
	/** The user prompt that opened this segment. */
	prompt: string
	/** Index of the first turn in this segment (inclusive). */
	startTurn: number
	/** Index of the last turn in this segment (inclusive). */
	endTurn: number
	/** Whether the model called attempt_completion in this segment. */
	completed: boolean
}

export interface ConversationTrace {
	scenarioName: string
	config: HarnessConfig
	systemPrompt: string
	turns: TurnTrace[]
	totalLatencyMs: number
	totalInputTokens: number
	totalOutputTokens: number
	totalToolCalls: number
	totalCachedTokens: number
	totalCacheWriteTokens: number
	overallCacheHitRate: number
	totalCost: number
	completed: boolean
	error?: string
	/** Every user prompt sent in order (multi-turn conversations have >1). */
	prompts?: string[]
	/** Turn ranges per user prompt, used to measure context retention across turns. */
	segments?: PromptSegment[]
}

// ────────────────────────────────────────────────────────────
//  History projection (pruneHistoricalToolResults parity)
// ────────────────────────────────────────────────────────────

/**
 * The product stores history in Anthropic shape and projects it through
 * `pruneHistoricalToolResults` before every API call (TaskApiRequest.ts:776).
 * The sandbox speaks OpenAI shape, so convert → prune → convert back. This gives
 * the same observation masking the real agent has: a large historical read is
 * folded once it falls outside the active window instead of being re-sent on
 * every later turn.
 */
export function projectHistoryForApi(
	messages: OpenAI.Chat.ChatCompletionMessageParam[],
): OpenAI.Chat.ChatCompletionMessageParam[] {
	const indexToOpenAi: number[] = []
	const apiMessages: ApiMessage[] = []

	messages.forEach((msg, idx) => {
		if (msg.role === "system") return
		const role = msg.role === "assistant" ? "assistant" : "user"
		const content: any[] = []

		if (msg.role === "tool") {
			content.push({
				type: "tool_result",
				tool_use_id: (msg as any).tool_call_id,
				content: String(msg.content ?? ""),
			})
		} else {
			if (typeof msg.content === "string" && msg.content.length > 0) {
				content.push({ type: "text", text: msg.content })
			}
			for (const tc of ((msg as any).tool_calls ?? []) as any[]) {
				let input: any = {}
				try {
					input = JSON.parse(tc.function?.arguments || "{}")
				} catch {
					input = {}
				}
				content.push({ type: "tool_use", id: tc.id, name: tc.function?.name, input })
			}
		}

		if (content.length === 0) return
		indexToOpenAi.push(idx)
		apiMessages.push({ role, content } as ApiMessage)
	})

	const pruned = pruneHistoricalToolResults(apiMessages)

	const out: OpenAI.Chat.ChatCompletionMessageParam[] = []
	messages.forEach((msg) => {
		if (msg.role === "system") out.push(msg)
	})

	for (let i = 0; i < pruned.length; i++) {
		const m = pruned[i]
		const original = messages[indexToOpenAi[i]]
		if (original.role === "tool") {
			const block = (m.content as any[])[0]
			out.push({
				role: "tool",
				tool_call_id: (original as any).tool_call_id,
				content: typeof block?.content === "string" ? block.content : String(block?.content ?? ""),
			} as any)
			continue
		}
		if (original.role === "assistant") {
			out.push({
				role: "assistant",
				content: original.content,
				...((original as any).tool_calls ? { tool_calls: (original as any).tool_calls } : {}),
			} as any)
			continue
		}
		const text = (m.content as any[])
			.filter((b) => b.type === "text")
			.map((b) => b.text)
			.join("\n")
		out.push({ role: "user", content: text || String(original.content ?? "") } as any)
	}

	return out
}

// ────────────────────────────────────────────────────────────
//  Tool Definitions (subset for sandbox testing)
// ────────────────────────────────────────────────────────────

const SANDBOX_TOOLS: OpenAI.Chat.ChatCompletionTool[] = [
	{
		type: "function",
		function: {
			name: "read_file",
			description:
				'Read a file with line numbers. Returns at most 2000 lines per call. For a large file (>500 lines) prefer mode: "skeleton" first — it returns the function/class outline with exact line numbers at ~90% fewer tokens — then read only the ranges you need.',
			parameters: {
				type: "object",
				properties: {
					path: { type: "string", description: "File path relative to the project root." },
					mode: {
						type: "string",
						enum: ["slice", "skeleton"],
						description:
							"slice (default) reads lines; skeleton returns the file outline with line numbers.",
					},
					start_line: { type: "number", description: "Start line (1-indexed)." },
					end_line: { type: "number", description: "End line (1-indexed, inclusive)." },
				},
				required: ["path"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "write_to_file",
			description: "Create or overwrite a file with the given content.",
			parameters: {
				type: "object",
				properties: {
					path: { type: "string", description: "File path relative to the project root." },
					content: { type: "string", description: "Complete file contents to write." },
				},
				required: ["path", "content"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "apply_diff",
			description: "Apply a diff to an existing file using SEARCH/REPLACE blocks.",
			parameters: {
				type: "object",
				properties: {
					path: { type: "string", description: "File path relative to the project root." },
					diff: {
						type: "string",
						description: "Diff with <<<<<<< SEARCH / ======= / >>>>>>> REPLACE blocks.",
					},
				},
				required: ["path", "diff"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "search_files",
			description: "Search for a regex pattern across project files.",
			parameters: {
				type: "object",
				properties: {
					path: { type: "string", description: "Directory to search in." },
					regex: { type: "string", description: "Regex pattern to search for." },
					file_pattern: { type: "string", description: "Glob pattern to filter files." },
				},
				required: ["path", "regex"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "list_files",
			description: "List files and directories at the specified path.",
			parameters: {
				type: "object",
				properties: {
					path: { type: "string", description: "Directory path relative to project root." },
					recursive: { type: "boolean", description: "Whether to list recursively." },
				},
				required: ["path"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "execute_command",
			description: "Execute a shell command.",
			parameters: {
				type: "object",
				properties: {
					command: { type: "string", description: "The command to execute." },
				},
				required: ["command"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "attempt_completion",
			description: "Signal that the task is complete. Call this when you have finished the user's request.",
			parameters: {
				type: "object",
				properties: {
					result: { type: "string", description: "Summary of what was accomplished." },
				},
				required: ["result"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "ask_followup_question",
			description: "Ask the user a question for clarification.",
			parameters: {
				type: "object",
				properties: {
					question: { type: "string", description: "The question to ask." },
				},
				required: ["question"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "update_todo_list",
			description: "Replace the todo checklist with the current plan and progress.",
			parameters: {
				type: "object",
				properties: {
					todos: { type: "string", description: "Markdown checklist of remaining steps." },
				},
				required: ["todos"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "record_finding",
			description: "Persist a short established fact so it is not re-derived later in the task.",
			parameters: {
				type: "object",
				properties: {
					key: { type: "string", description: "Stable dedupe key for the fact." },
					text: { type: "string", description: "The fact itself, one or two sentences." },
				},
				required: ["key", "text"],
			},
		},
	},
]

// ────────────────────────────────────────────────────────────
//  System Prompt (condensed version of the real extension prompt)
// ────────────────────────────────────────────────────────────

/**
 * The pre-change prompt, kept verbatim so before/after runs are comparable.
 * It always embeds every file's full contents and never mentions follow-up turns.
 */
function buildLegacySystemPrompt(
	projectRoot: string,
	fileList: string[],
	fileContents: Record<string, string>,
): string {
	const fileSection = fileList
		.map((f) => "### " + f + "\n```\n" + (fileContents[f] ?? "(content unavailable)") + "\n```")
		.join("\n\n")

	return `You are Mirror, an expert software engineer assistant operating in an agentic coding loop.

## Tool Selection
- Read unknown/new files: \`read_file\` | Search: \`search_files\` | List dir: \`list_files\`
- Edit existing file: \`apply_diff\` (supports multiple SEARCH/REPLACE blocks in one call) | Create new file: \`write_to_file\` | Shell: \`execute_command\`
- Done: \`attempt_completion\`

## Batching
- Batch multiple read_file/search_files calls in ONE turn when you need several files simultaneously.
- Write tools must be sequential (one per turn).
- attempt_completion must never be batched.

## Efficiency Rules — CRITICAL
- ALL workspace file contents are provided in the "Workspace Files" section below. DO NOT call read_file on any file already listed there — the content shown is authoritative and current.
- Only call read_file for files NOT listed below, or files you created/modified mid-task.
- ACTION-FIRST: You MUST invoke a tool on EVERY turn. Never output introductory chat, explanations, or plans without a tool call.
- TERSE REASONING: Keep internal reasoning to a few lines. Pick your next concrete tool call or edit immediately; never rehearse, restate, or double-check facts already visible in tool results.
- NO VERIFICATION READS: After a successful write_to_file, apply_diff, or edit_file — do NOT re-read the file to verify. Trust the tool success response and immediately proceed.
- RECOVERY AFTER VERIFICATION FAILURE: If attempt_completion returns [VERIFICATION_FAILED], your previous changes ARE already saved on disk. DO NOT call read_file or list_files to inspect the filesystem. Read the failure feedback, immediately apply the requested fix using edit_file or write_to_file, and re-call attempt_completion.
- IMMEDIATE COMPLETION: Once changes are applied, immediately call attempt_completion. Put your summary in the 'result' parameter — do not output standalone text.
- If a tool fails twice with the same approach, change strategy immediately.
- Be concise. Do not engage in conversation. Never start with "Great", "Sure", "Okay", "Certainly".

## Objective
1. Read the task requirements carefully.
2. Make all required changes using tools.
3. Call attempt_completion when FULLY done.

## Project Root
${projectRoot}
(All file paths are relative to the project root.)

## Workspace Files
${fileSection}`
}

function buildSystemPrompt(
	projectRoot: string,
	fileList: string[],
	fileContents: Record<string, string>,
	hideFileContents = false,
): string {
	const manifestKeys = ["package.json", "backend/package.json", "pyproject.toml", "Cargo.toml", "go.mod"]
	const manifestSection = hideFileContents
		? manifestKeys
				.filter((k) => fileContents[k] !== undefined)
				.map((k) => `### ${k}\n\`\`\`\n${fileContents[k].slice(0, 1000)}\n\`\`\``)
				.join("\n\n")
		: ""

	const fileSection = hideFileContents
		? fileList.map((f) => `- ${f}`).join("\n") +
			(manifestSection ? `\n\n## Project Manifest Snapshot\n${manifestSection}` : "")
		: fileList
				.map((f) => {
					const raw = fileContents[f]
					if (raw === undefined) return "### " + f + "\n```\n(content unavailable)\n```"
					const numbered = raw
						.split("\n")
						.map((line, i) => `${i + 1} | ${line}`)
						.join("\n")
					return "### " + f + "\n```\n" + numbered + "\n```"
				})
				.join("\n\n")

	return `You are Mirror, an expert software engineer assistant operating in an agentic coding loop.

## Tool Selection
- Read unknown/new files: \`read_file\` | Search: \`search_files\` | List dir: \`list_files\`
- Edit existing file: \`apply_diff\` (supports multiple SEARCH/REPLACE blocks in one call) | Create new file: \`write_to_file\` | Shell: \`execute_command\`
- Done: \`attempt_completion\`

## Batching
- Batch multiple read_file/search_files calls in ONE turn when you need several files simultaneously.
- Parallel writes: batch independent edits to distinct files in one turn; combine multiple edits to the same file into one call.
- attempt_completion must never be batched.

## Efficiency Rules — CRITICAL
${
	hideFileContents
		? "- The complete workspace file list (and any root manifest snapshot) is already provided below. Do NOT call list_files on directories already listed there.\n- Read only the specific source files you need (in one parallel batch when possible), retain their facts across follow-up turns, and avoid re-reading files you already inspected."
		: '- ALL workspace file contents are provided in the "Workspace Files" section below. DO NOT call read_file on any file already listed there — the content shown is authoritative and current.\n- Only call read_file for files NOT listed below, or files you created/modified mid-task.'
}
- ACTION-FIRST: You MUST invoke a tool on EVERY turn. Never output introductory chat, explanations, or plans without a tool call.
- TERSE REASONING: Keep internal reasoning to a few lines. Pick your next concrete tool call or edit immediately; never rehearse, restate, or double-check facts already visible in tool results.
- NO VERIFICATION READS: After a successful write_to_file, apply_diff, or edit_file — do NOT re-read the file to verify. Trust the tool success response and immediately proceed.
- RECOVERY AFTER VERIFICATION FAILURE: If attempt_completion returns [VERIFICATION_FAILED], your previous changes ARE already saved on disk. DO NOT call read_file or list_files to inspect the filesystem. Read the failure feedback, immediately apply the requested fix using edit_file or write_to_file, and re-call attempt_completion.
- IMMEDIATE COMPLETION: Once changes are applied, immediately call attempt_completion. Put your summary in the 'result' parameter — do not output standalone text.
- If a tool fails twice with the same approach, change strategy immediately.
- Be concise. Do not engage in conversation. Never start with "Great", "Sure", "Okay", "Certainly".

## Objective
1. Read the task requirements carefully.
2. Make all required changes using tools.
3. Call attempt_completion when FULLY done.

## Project Root
${projectRoot}
(All file paths are relative to the project root.)

## Workspace Files
${fileSection}`
}

// ────────────────────────────────────────────────────────────
//  Harness
// ────────────────────────────────────────────────────────────

/**
 * Per-task state mirroring what the real agent loop keeps in memory, so the
 * sandbox exercises the product's own turn-economics mechanisms (read budget,
 * findings scratchpad, escalation reminders) instead of prompt text alone.
 */
interface TaskEconomicsState {
	readCounts: Map<string, number>
	findings: Finding[]
	tracker: ToolCallTracker | undefined
	hasTodoList: boolean
	planGateAnnounced: boolean
	hasEdited: boolean
	reasoningLoop: ReasoningLoopState | undefined
}

export interface ScenarioHooks {
	enableThinking?: boolean
	selfCorrectionNudge?: (files: Record<string, string>, attemptCount: number) => string | null
	/**
	 * Additional user prompts sent in the SAME conversation after the first task
	 * completes. Used to test whether the model retains prior context instead of
	 * re-reading everything on the next request.
	 */
	followUpPrompts?: string[]
	/** When true, file contents are omitted from the system prompt so the model must read them. */
	hideFileContents?: boolean
	/**
	 * Baseline mode: use the pre-change system prompt (all file contents embedded,
	 * no multi-turn retention guidance). Used for before/after comparisons.
	 */
	legacyPrompt?: boolean
	/**
	 * Exercise the product's turn-economics mechanisms (shared read budget,
	 * findings scratchpad, escalation reminders) inside the sandbox loop.
	 * Disabled automatically in legacyPrompt baseline mode.
	 */
	productHarness?: boolean
}

export class SandboxHarness {
	private client: OpenAI
	private config: HarnessConfig
	private repetitionDetector: ToolRepetitionDetector = new ToolRepetitionDetector(3)

	constructor(config: HarnessConfig) {
		this.config = config
		this.client = new OpenAI({
			apiKey: config.apiKey,
			baseURL: config.baseUrl,
		})
	}

	async runScenario(
		scenarioName: string,
		userPrompt: string,
		project: SandboxProject,
		hooks?: ScenarioHooks,
	): Promise<ConversationTrace> {
		this.repetitionDetector = new ToolRepetitionDetector(3)
		const fileList = Object.keys(project.files)
		const baseSystemPrompt = hooks?.legacyPrompt
			? buildLegacySystemPrompt(project.rootDir, fileList, project.files)
			: buildSystemPrompt(project.rootDir, fileList, project.files, hooks?.hideFileContents)
		let systemPrompt = baseSystemPrompt
		if (!hooks?.legacyPrompt && hooks?.hideFileContents) {
			try {
				const repoMap = await buildCompactRepoMap(project.rootDir, fileList, { maxChars: 1500 })
				if (repoMap) {
					systemPrompt += `\n\n## Export & Route Map\n${repoMap}`
				}
			} catch {
				// Best effort
			}
		}

		const trace: ConversationTrace = {
			scenarioName,
			config: { ...this.config, apiKey: "***" },
			systemPrompt,
			turns: [],
			totalLatencyMs: 0,
			totalInputTokens: 0,
			totalOutputTokens: 0,
			totalToolCalls: 0,
			totalCachedTokens: 0,
			totalCacheWriteTokens: 0,
			overallCacheHitRate: 0,
			totalCost: 0,
			completed: false,
			prompts: [],
			segments: [],
		}

		const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
			{ role: "system", content: systemPrompt },
			{ role: "user", content: userPrompt },
		]

		const sessionId = `sandbox-${scenarioName}-${Date.now()}`
		const scenarioStart = performance.now()
		const completionTracker = { attempts: 0 }

		// Queue of user prompts: the first task plus any follow-ups in the same conversation.
		const pendingPrompts = [userPrompt, ...(hooks?.followUpPrompts ?? [])]
		let promptIndex = 0
		let currentPrompt = pendingPrompts[0]
		trace.prompts!.push(currentPrompt)
		let segmentStartTurn = 0

		// Product-side turn economics, exercised only when requested and never in baseline mode.
		const economics: TaskEconomicsState | undefined =
			hooks?.productHarness === false || hooks?.legacyPrompt
				? undefined
				: {
						readCounts: new Map<string, number>(),
						findings: [],
						tracker: undefined,
						hasTodoList: false,
						planGateAnnounced: false,
						hasEdited: false,
						reasoningLoop: undefined,
					}

		try {
			for (let turn = 0; turn < this.config.maxTurns; turn++) {
				const turnResult = await this.executeTurn(
					turn,
					messages,
					project,
					sessionId,
					hooks,
					completionTracker,
					economics,
				)
				trace.turns.push(turnResult)
				if (process.env.SANDBOX_VERBOSE === "1") {
					const callNames = turnResult.toolCalls
						.map((c) => `${c.name}${c.args.path ? ":" + c.args.path : ""}`)
						.join(", ")
					console.log(
						`    [T${turn}] in=${turnResult.inputTokens} out=${turnResult.outputTokens} c=${turnResult.cachedTokens} r=${turnResult.reasoningText.length}ch ${(turnResult.latencyMs / 1000).toFixed(1)}s | ${callNames || "(text)"}`,
					)
				}
				trace.totalInputTokens += turnResult.inputTokens
				trace.totalOutputTokens += turnResult.outputTokens
				trace.totalToolCalls += turnResult.toolCalls.length
				trace.totalCachedTokens += turnResult.cachedTokens
				trace.totalCacheWriteTokens += turnResult.cacheWriteTokens
				trace.totalCost += turnResult.upstreamCost ?? 0

				if (turnResult.isCompletion) {
					trace.segments!.push({
						prompt: currentPrompt,
						startTurn: segmentStartTurn,
						endTurn: turn,
						completed: true,
					})
					promptIndex++
					if (promptIndex < pendingPrompts.length) {
						// Continue the SAME conversation with the next user request.
						currentPrompt = pendingPrompts[promptIndex]
						trace.prompts!.push(currentPrompt)
						messages.push({ role: "user", content: currentPrompt })
						completionTracker.attempts = 0
						segmentStartTurn = turn + 1
						continue
					}
					trace.completed = true
					break
				}

				// If no tool calls, push an intelligent nudge (covers both text-only and reasoning-exhausted empty turns)
				if (turnResult.toolCalls.length === 0) {
					// A substantive plain-text answer is the task's final answer: the real agent
					// completes from prose instead of nagging for a tool call, which would burn
					// an extra round-trip re-stating the same content.
					if (turnResult.assistantText && isSubstantiveFinalAnswer(turnResult.assistantText)) {
						trace.segments!.push({
							prompt: currentPrompt,
							startTurn: segmentStartTurn,
							endTurn: turn,
							completed: true,
						})
						promptIndex++
						if (promptIndex < pendingPrompts.length) {
							currentPrompt = pendingPrompts[promptIndex]
							trace.prompts!.push(currentPrompt)
							messages.push({ role: "assistant", content: turnResult.assistantText })
							messages.push({ role: "user", content: currentPrompt })
							completionTracker.attempts = 0
							segmentStartTurn = turn + 1
							continue
						}
						trace.completed = true
						break
					}

					if (turnResult.assistantText) {
						const mentionCheck = NativeToolCallParser.recoverToolCallsFromText(turnResult.assistantText)
						const isPseudoCall = /!function_call:|<tool_call>|"call"\s*:/i.test(turnResult.assistantText)
						const nudgeContent = isPseudoCall
							? `ERROR: Your previous message wrote a pseudo tool call as plain text (${mentionCheck.mentionedTools.join(", ") || "tool"}), so NO tool executed and NO file was modified. You MUST invoke tools via native tool calling — never print !function_call: or JSON tool calls as text. Retry using a real tool call now.`
							: mentionCheck.mentionedTools.length > 0
								? `You mentioned using tool(s) "${mentionCheck.mentionedTools.join(", ")}" in your message but did not invoke any tools. In this environment, you must invoke tools directly using the tool call format. Please proceed with the task using the available tools, or call attempt_completion if you're done.`
								: "You haven't used any tools yet. Please proceed with the task using the available tools, or call attempt_completion if you're done."
						messages.push({ role: "assistant", content: turnResult.assistantText })
						messages.push({
							role: "user",
							content: nudgeContent,
						})
					} else {
						// Pure reasoning exhaustion (0 tool calls, 0 visible text): break identical-prompt loop
						messages.push({
							role: "user",
							content:
								"Your previous response produced no visible output or tool calls (it likely exhausted the output token budget inside reasoning). Keep reasoning brief and emit your next tool call or attempt_completion directly.",
						})
					}
				}
			}

			// Close any segment that did not reach completion (e.g. hit the turn cap).
			if (trace.segments!.length < trace.prompts!.length) {
				trace.segments!.push({
					prompt: currentPrompt,
					startTurn: segmentStartTurn,
					endTurn: trace.turns.length - 1,
					completed: false,
				})
			}

			if (trace.totalInputTokens > 0) {
				trace.overallCacheHitRate = Math.round((trace.totalCachedTokens / trace.totalInputTokens) * 1000) / 10
			}

			if (!trace.completed && trace.turns.length >= this.config.maxTurns) {
				trace.error = `Hit max turns limit (${this.config.maxTurns})`
			}
		} catch (e: any) {
			trace.error = e.message
		}

		trace.totalLatencyMs = performance.now() - scenarioStart
		return trace
	}

	private async executeTurn(
		turnIndex: number,
		messages: OpenAI.Chat.ChatCompletionMessageParam[],
		project: SandboxProject,
		sessionId?: string,
		hooks?: ScenarioHooks,
		completionTracker: { attempts: number } = { attempts: 0 },
		economics?: TaskEconomicsState,
	): Promise<TurnTrace> {
		const requestTimestamp = Date.now()
		const requestStart = performance.now()

		// Parity with TaskApiRequest.ts:776 — the real agent projects the stored history
		// through pruneHistoricalToolResults before every request, so a large historical
		// read is folded once it falls outside the active window. The sandbox kept sending
		// every historical tool result verbatim, which is why a 2000-line read cost ~22k
		// tokens on every later turn.
		let messagesToSend = economics ? projectHistoryForApi(messages) : messages
		let toolsToSend: any[] = SANDBOX_TOOLS

		const isAnthropic =
			this.config.model.toLowerCase().includes("anthropic") || this.config.model.toLowerCase().includes("claude")

		if (isAnthropic && messages.length > 0) {
			// Clone messages for prompt cache control annotation
			messagesToSend = messages.map((m) => ({ ...m }))
			const sysContent = typeof messagesToSend[0].content === "string" ? messagesToSend[0].content : ""
			addAnthropicCacheBreakpoints(sysContent, messagesToSend)
			toolsToSend = SANDBOX_TOOLS.map((t, idx) =>
				idx === SANDBOX_TOOLS.length - 1 ? { ...t, cache_control: { type: "ephemeral" } } : t,
			)
		}

		const requestParams: any = {
			model: this.config.model,
			messages: messagesToSend,
			tools: toolsToSend,
			temperature: this.config.temperature ?? 0,
			max_tokens: 8192,
			...(sessionId && { session_id: sessionId, prompt_cache_key: sessionId }),
		}

		if (hooks?.enableThinking) {
			requestParams.reasoning_effort = "high"
			requestParams.extra_body = {
				reasoning: {
					effort: "high",
				},
			}
		} else if (this.config.model.toLowerCase().includes("v4.1-flash")) {
			// Exercise the product's real task-based "auto" reasoning selector
			const autoMessages: any[] = messages
				.filter((m) => m.role === "user" || m.role === "tool")
				.map((m) =>
					m.role === "user"
						? { role: "user", content: typeof m.content === "string" ? m.content : "" }
						: {
								role: "user",
								content: [{ type: "tool_result", content: String((m as any).content ?? "") }],
							},
				)
			const effort = resolveAutoReasoningEffort(autoMessages)
			requestParams.reasoning_effort = effort
			requestParams.extra_body = {
				reasoning: {
					effort,
				},
			}
		}

		// Retry transient 429/5xx (Broadnet limits concurrent sessions per key, so
		// "all sessions busy" is a normal, retryable condition during batch runs).
		const response = await this.createWithRetry(requestParams)

		const responseTimestamp = Date.now()
		const latencyMs = performance.now() - requestStart

		const choice = response.choices[0]
		const message = choice.message
		const usage = response.usage

		const assistantText = message.content || ""
		const reasoningText =
			(message as any).reasoning || (message as any).reasoning_content || (message as any).thought || ""

		// Cross-turn reasoning-loop guard (product mechanism): count repeated conclusions
		// across turns. Read-only calls are part of the loop, not progress — only edits and
		// completions reset the streak.
		let reasoningLoopReminder = ""
		if (economics) {
			const madeProgress = (message.tool_calls ?? []).some((tc: any) =>
				["write_to_file", "apply_diff", "edit_file", "search_replace", "attempt_completion"].includes(
					tc.function?.name,
				),
			)
			economics.reasoningLoop = trackReasoningTurn(economics.reasoningLoop, reasoningText, {
				madeProgress,
			})
			reasoningLoopReminder = buildReasoningLoopReminder(economics.reasoningLoop)
			if (reasoningLoopReminder) {
				economics.reasoningLoop = { ...economics.reasoningLoop, announced: true }
			}
		}

		// Add assistant message to conversation
		messages.push(message as any)

		const toolCalls: ToolInvocation[] = []
		let isCompletion = false

		let rawToolCalls = message.tool_calls as any[] | undefined

		// If model emitted text with no native tool calls, attempt recovery
		if ((!rawToolCalls || rawToolCalls.length === 0) && assistantText) {
			const recovery = NativeToolCallParser.recoverToolCallsFromText(assistantText)
			if (recovery.toolCalls.length > 0) {
				rawToolCalls = recovery.toolCalls.map((tc, idx) => ({
					id: tc.id || `recovered_call_${Date.now()}_${idx}`,
					type: "function",
					function: {
						name: tc.name,
						arguments: JSON.stringify((tc as any).params || (tc as any).nativeArgs || {}),
					},
				}))
			}
		}

		if (rawToolCalls && rawToolCalls.length > 0) {
			for (const tc of rawToolCalls) {
				const toolName = tc.function?.name || ""
				let toolArgs: Record<string, unknown> = {}

				try {
					toolArgs = JSON.parse(tc.function?.arguments || "{}")
				} catch {
					toolArgs = { _raw: tc.function?.arguments }
				}

				// Check repetition detector to prevent runaway loops or alternating tool oscillation
				const repCheck = this.repetitionDetector.check({
					type: "tool_use",
					name: toolName as any,
					params: toolArgs,
					partial: false,
				})

				let result: string
				let invocation: ToolInvocation

				if (!repCheck.allowExecution) {
					const loopMsg = `[LOOP_GUARD] ${repCheck.askUser?.messageDetail || "Repeated tool calls detected."} Please break this loop by changing your strategy or calling attempt_completion.`
					result = loopMsg
					invocation = {
						name: toolName,
						args: toolArgs,
						result: loopMsg,
						durationMs: 0,
						timestamp: Date.now(),
					}
				} else if (economics && toolName === "read_file" && toolArgs.mode !== "skeleton") {
					const p = String(toolArgs.path || "")
					const rawContent = p ? project.files[p] : undefined
					const totalLinesCount = rawContent ? rawContent.split(/\r?\n/).length : 0
					const reqStart = Math.max(1, Number(toolArgs.start_line ?? toolArgs.offset) || 1)
					const reqEndRaw = Number(toolArgs.end_line) || undefined
					const reqLimit = Number(toolArgs.limit) || undefined
					const reqEnd =
						reqEndRaw ??
						(reqLimit
							? Math.min(totalLinesCount || reqStart + reqLimit - 1, reqStart + reqLimit - 1)
							: totalLinesCount)
					const covering =
						p && totalLinesCount > 0
							? shouldShortCircuitReadRange(
									economics as unknown as ReadBudgetTaskState,
									p,
									reqStart,
									reqEnd,
									messages.length,
								)
							: undefined
					if (covering) {
						result = `[Already in context: lines ${reqStart}-${reqEnd} of '${p}' were already returned in lines ${covering.start}-${covering.end} earlier in this task with no intervening edit. Use that content directly (call read_file once more only if those lines are no longer visible in context) and do NOT fall back to shell commands (cat/sed/head/tail/grep) to re-read these lines.]`
						invocation = {
							name: toolName,
							args: toolArgs,
							result,
							durationMs: 0,
							timestamp: Date.now(),
						}
					} else {
						const toolExec = executeTool(toolName, toolArgs, project)
						result = toolExec.result
						invocation = toolExec.invocation
						const showMatch = result.match(/Showing lines (\d+)-(\d+) of \d+/)
						const actualStart = showMatch ? Math.max(1, Number(showMatch[1])) : reqStart
						const actualEnd = showMatch
							? Math.max(actualStart, Number(showMatch[2]))
							: Math.max(reqStart, reqEnd)
						if (p && !result.startsWith("Error:")) {
							recordReadRange(
								economics as unknown as ReadBudgetTaskState,
								p,
								actualStart,
								actualEnd,
								messages.length,
								result.length,
							)
						}
					}
				} else {
					const toolExec = executeTool(toolName, toolArgs, project)
					result = toolExec.result
					invocation = toolExec.invocation
					if (
						economics &&
						(toolName === "apply_diff" ||
							toolName === "write_to_file" ||
							toolName === "edit_file" ||
							toolName === "search_replace")
					) {
						const ep = String(toolArgs.path || toolArgs.file_path || "")
						if (ep) {
							invalidateReadRanges(economics as unknown as ReadBudgetTaskState, ep)
						}
					}
				}

				if (toolName === "attempt_completion") {
					if (hooks?.selfCorrectionNudge) {
						completionTracker.attempts++
						const nudge = hooks.selfCorrectionNudge(project.files, completionTracker.attempts)
						if (nudge) {
							result = `[VERIFICATION_FAILED] ${nudge}`
							invocation.result = result
							isCompletion = false
						} else {
							isCompletion = true
						}
					} else {
						isCompletion = true
					}
				}

				// Exercise the product's turn-economics mechanisms on every tool result:
				// shared read budget (read_file + shell reads), findings scratchpad, and
				// escalation/plan-gate reminders. Appended to the tool result so the model
				// sees them exactly where the real agent would.
				if (economics) {
					const extras: string[] = []

					if (toolName === "read_file") {
						const p = String(toolArgs.path || "")
						if (p) {
							const start = Number(toolArgs.start_line ?? toolArgs.offset) || undefined
							const endRaw = Number(toolArgs.end_line) || undefined
							const limit = Number(toolArgs.limit) || undefined
							const end = endRaw ?? (start && limit ? start + limit - 1 : undefined)
							const ranges =
								toolArgs.mode === "skeleton" || start === undefined
									? undefined
									: [{ path: p, start, end: end ?? start + 1999 }]
							extras.push(
								recordAndBuildReadBudgetNudge(economics as any, [p], "read_file", undefined, ranges),
							)
						}
					} else if (toolName === "execute_command") {
						const cmd = String(toolArgs.command || "")
						const paths = extractShellReadPaths(cmd)
						if (paths.length > 0) {
							extras.push(recordAndBuildReadBudgetNudge(economics as any, paths, "execute_command"))
						}
					}

					if (toolName === "record_finding") {
						const key = String(toolArgs.key || "").trim()
						const text = String(toolArgs.text || "").trim()
						if (key && text) {
							economics.findings = recordFinding(economics.findings, key, text)
						}
					}

					economics.findings = deriveFindingFromToolResult(economics.findings, toolName, toolArgs, result)
					economics.tracker = trackToolCall(economics.tracker, toolName, toolArgs, result)
					if (toolName === "update_todo_list") economics.hasTodoList = true
					if (
						toolName === "write_to_file" ||
						toolName === "apply_diff" ||
						toolName === "edit_file" ||
						toolName === "search_replace"
					) {
						economics.hasEdited = true
					}

					const findingsBlock = formatFindings(economics.findings)
					if (findingsBlock) extras.push(findingsBlock)

					const reminder = buildEscalationReminder(economics.tracker, {
						hasTodoList: economics.hasTodoList,
						planGateAnnounced: economics.planGateAnnounced,
						hasEdited: economics.hasEdited,
					})
					if (reminder) {
						extras.push(reminder.trim())
						if (reminder.includes("PLAN GATE")) economics.planGateAnnounced = true
					}

					if (reasoningLoopReminder) extras.push(reasoningLoopReminder)

					const extraText = extras.filter(Boolean).join("\n\n")
					if (extraText) {
						result = `${result}\n\n${extraText}`
						invocation.result = result
					}
				}

				toolCalls.push(invocation)

				// Add tool result to messages
				messages.push({
					role: "tool",
					tool_call_id: tc.id,
					content: result,
				})
			}
		}

		// Check for stop_reason completion
		if (choice.finish_reason === "stop" && !message.tool_calls?.length) {
			// Model finished without tool calls — might be done or stuck
		}

		const u = usage as any
		const cachedTokens =
			u?.prompt_tokens_details?.cached_tokens ?? u?.cache_read_input_tokens ?? u?.prompt_cache_hit_tokens ?? 0
		const cacheWriteTokens = u?.prompt_tokens_details?.cache_write_tokens ?? u?.cache_creation_input_tokens ?? 0
		const upstreamCost = u?.cost ?? u?.cost_details?.upstream_inference_cost

		return {
			turnIndex,
			requestTimestamp,
			responseTimestamp,
			latencyMs,
			timeToFirstTokenMs: latencyMs, // Non-streaming, so same as total
			inputTokens: usage?.prompt_tokens ?? 0,
			outputTokens: usage?.completion_tokens ?? 0,
			totalTokens: usage?.total_tokens ?? 0,
			cachedTokens,
			cacheWriteTokens,
			upstreamCost,
			assistantText,
			reasoningText,
			toolCalls,
			isCompletion,
		}
	}

	/**
	 * Create a chat completion, retrying transient 429/5xx errors with bounded
	 * exponential backoff. Broadnet rejects concurrent sessions per key, so
	 * "all sessions busy" is normal during batch runs and resolves on retry.
	 */
	private async createWithRetry(requestParams: any): Promise<OpenAI.Chat.ChatCompletion> {
		const maxAttempts = 8
		let lastError: any
		for (let attempt = 0; attempt < maxAttempts; attempt++) {
			try {
				return await this.client.chat.completions.create(requestParams)
			} catch (e: any) {
				lastError = e
				const status = e?.status ?? e?.response?.status
				const retryable = status === 429 || (status >= 500 && status < 600)
				if (!retryable || attempt === maxAttempts - 1) throw e
				const retryAfterHeader = e?.headers?.["retry-after"]
				const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : NaN
				const delayMs = Number.isFinite(retryAfterMs)
					? Math.min(retryAfterMs, 30_000)
					: Math.min(2000 * 2 ** attempt, 30_000)
				await new Promise((resolve) => setTimeout(resolve, delayMs))
			}
		}
		throw lastError
	}
}
