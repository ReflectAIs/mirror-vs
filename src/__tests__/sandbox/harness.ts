/**
 * Sandbox Test Harness
 *
 * Sends real prompts to an OpenAI-compatible API (DeepSeek V4 Flash),
 * processes tool calls in a sandboxed filesystem, and captures full
 * conversation traces for performance analysis.
 */
import OpenAI from "openai"
import { executeTool, type ToolInvocation, type SandboxProject } from "./mock-tools"
import { ToolRepetitionDetector } from "../../core/tools/ToolRepetitionDetector"
import { NativeToolCallParser } from "../../core/assistant-message/NativeToolCallParser"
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
}

// ────────────────────────────────────────────────────────────
//  Tool Definitions (subset for sandbox testing)
// ────────────────────────────────────────────────────────────

const SANDBOX_TOOLS: OpenAI.Chat.ChatCompletionTool[] = [
	{
		type: "function",
		function: {
			name: "read_file",
			description: "Read the contents of a file at the specified path.",
			parameters: {
				type: "object",
				properties: {
					path: { type: "string", description: "File path relative to the project root." },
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
			name: "edit_file",
			description: "Edit an existing file by replacing exact search text with replacement text.",
			parameters: {
				type: "object",
				properties: {
					path: { type: "string", description: "File path relative to the project root." },
					search: { type: "string", description: "Exact string or lines to find in the file." },
					replace: { type: "string", description: "Replacement string." },
				},
				required: ["path", "search", "replace"],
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
]

// ────────────────────────────────────────────────────────────
//  System Prompt (condensed version of the real extension prompt)
// ────────────────────────────────────────────────────────────

function buildSystemPrompt(projectRoot: string, fileList: string[], fileContents: Record<string, string>): string {
	const fileSection = fileList
		.map((f) => "### " + f + "\n```\n" + (fileContents[f] ?? "(content unavailable)") + "\n```")
		.join("\n\n")

	return `You are Mirror, an expert software engineer assistant operating in an agentic coding loop.

## Tool Selection
- Read unknown/new files: \`read_file\` | Search: \`search_files\` | List dir: \`list_files\`
- Edit existing file: \`apply_diff\` or \`edit_file\` | Create new file: \`write_to_file\` | Shell: \`execute_command\`
- Done: \`attempt_completion\`

## Batching
- Batch multiple read_file/search_files calls in ONE turn when you need several files simultaneously.
- Write tools must be sequential (one per turn).
- attempt_completion must never be batched.

## Efficiency Rules — CRITICAL
- ALL workspace file contents are provided in the "Workspace Files" section below. DO NOT call read_file on any file already listed there — the content shown is authoritative and current.
- Only call read_file for files NOT listed below, or files you created/modified mid-task.
- ACTION-FIRST: You MUST invoke a tool on EVERY turn. Never output introductory chat, explanations, or plans without a tool call.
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

export interface ScenarioHooks {
	enableThinking?: boolean
	selfCorrectionNudge?: (files: Record<string, string>, attemptCount: number) => string | null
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
		const systemPrompt = buildSystemPrompt(project.rootDir, fileList, project.files)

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
		}

		const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
			{ role: "system", content: systemPrompt },
			{ role: "user", content: userPrompt },
		]

		const sessionId = `sandbox-${scenarioName}-${Date.now()}`
		const scenarioStart = performance.now()
		const completionTracker = { attempts: 0 }

		try {
			for (let turn = 0; turn < this.config.maxTurns; turn++) {
				const turnResult = await this.executeTurn(turn, messages, project, sessionId, hooks, completionTracker)
				trace.turns.push(turnResult)
				trace.totalInputTokens += turnResult.inputTokens
				trace.totalOutputTokens += turnResult.outputTokens
				trace.totalToolCalls += turnResult.toolCalls.length
				trace.totalCachedTokens += turnResult.cachedTokens
				trace.totalCacheWriteTokens += turnResult.cacheWriteTokens
				trace.totalCost += turnResult.upstreamCost ?? 0

				if (turnResult.isCompletion) {
					trace.completed = true
					break
				}

				// If no tool calls and text only, push an intelligent nudge
				if (turnResult.toolCalls.length === 0 && turnResult.assistantText) {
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
				}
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
	): Promise<TurnTrace> {
		const requestTimestamp = Date.now()
		const requestStart = performance.now()

		let messagesToSend = messages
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
			requestParams.extra_body = {
				reasoning: {
					effort: "high",
				},
			}
		} else if (this.config.model.toLowerCase().includes("v4.1-flash")) {
			// Avoid uncapped T1 reasoning blowouts / max_tokens exhaustion on routine edits
			requestParams.extra_body = {
				reasoning: {
					effort: "low",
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
				} else {
					const toolExec = executeTool(toolName, toolArgs, project)
					result = toolExec.result
					invocation = toolExec.invocation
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
		const maxAttempts = 6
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
