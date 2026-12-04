import stringify from "safe-stable-stringify"
import { ToolUse } from "../../shared/tools"
import { t } from "../../i18n"

const POLLING_AND_WAIT_COMMANDS = new Set([
	"sleep",
	"echo",
	"printf",
	"cat",
	"ps",
	"wait",
	"true",
	"false",
	"clear",
	"test",
	"[",
	"tail",
	"head",
	"grep",
	"which",
	"where",
	"pwd",
	"date",
	"read_command_output",
])

/**
 * Class for detecting consecutive identical tool calls
 * to prevent the AI from getting stuck in a loop.
 */
export class ToolRepetitionDetector {
	private previousToolCallJson: string | null = null
	private consecutiveIdenticalToolCallCount: number = 0
	private readonly consecutiveIdenticalToolCallLimit: number

	/**
	 * Creates a new ToolRepetitionDetector
	 * @param limit The maximum number of identical consecutive tool calls allowed
	 */
	constructor(limit: number = 3) {
		this.consecutiveIdenticalToolCallLimit = limit
	}

	private previousBaseCommand: string | null = null
	private consecutiveBaseCommandCount: number = 0

	private recentToolCalls: string[] = []
	private lastDevicePointerAction: { action: string; x: number; y: number; count: number } | null = null

	/**
	 * Checks if the current tool call is identical to the previous one
	 * and determines if execution should be allowed
	 *
	 * @param currentToolCallBlock ToolUse object representing the current tool call
	 * @returns Object indicating if execution is allowed and a message to show if not
	 */
	public check(currentToolCallBlock: ToolUse): {
		allowExecution: boolean
		askUser?: {
			messageKey: string
			messageDetail: string
		}
	} {
		// Serialize the block to a canonical JSON string for comparison
		const currentToolCallJson = this.serializeToolUse(currentToolCallBlock)

		// Compare with previous tool call
		if (this.previousToolCallJson === currentToolCallJson) {
			this.consecutiveIdenticalToolCallCount++
		} else {
			this.consecutiveIdenticalToolCallCount = 0 // Reset to 0 for a new tool
			this.previousToolCallJson = currentToolCallJson
		}

		// Track recent tool calls for cycle detection (e.g. A -> B -> A -> B or A -> B -> C -> D -> E -> A -> B -> C -> D -> E)
		this.recentToolCalls.push(currentToolCallJson)
		if (this.recentToolCalls.length > 64) {
			this.recentToolCalls.shift()
		}

		let isPollingOrWaitCommand = false

		// Also check repeated CLI command execution (e.g., repeating firebase/npm/docker commands)
		if (currentToolCallBlock.name === "execute_command") {
			const rawCommand =
				(currentToolCallBlock.params as any)?.command || (currentToolCallBlock.nativeArgs as any)?.command || ""
			const baseCommand = typeof rawCommand === "string" ? rawCommand.trim().split(/\s+/)[0]?.toLowerCase() : ""

			isPollingOrWaitCommand = baseCommand ? POLLING_AND_WAIT_COMMANDS.has(baseCommand) : false

			// Ignore benign polling, waiting, or status output utilities
			if (baseCommand && !isPollingOrWaitCommand) {
				if (baseCommand === this.previousBaseCommand) {
					this.consecutiveBaseCommandCount++
				} else {
					this.consecutiveBaseCommandCount = 0
					this.previousBaseCommand = baseCommand
				}
			} else {
				this.consecutiveBaseCommandCount = 0
				this.previousBaseCommand = null
			}
		} else {
			this.consecutiveBaseCommandCount = 0
			this.previousBaseCommand = null
		}

		// Check if limit is reached (0 means unlimited)
		// For polling/wait commands (e.g. sleep 2, echo waiting), use a higher limit (20) to avoid false-positive stuck detection
		const effectiveIdenticalLimit = isPollingOrWaitCommand
			? Math.max(this.consecutiveIdenticalToolCallLimit, 20)
			: this.consecutiveIdenticalToolCallLimit

		const reachedIdenticalLimit =
			effectiveIdenticalLimit > 0 && this.consecutiveIdenticalToolCallCount >= effectiveIdenticalLimit

		const reachedCliLoopLimit =
			this.consecutiveIdenticalToolCallLimit > 0 &&
			this.consecutiveBaseCommandCount >= Math.max(this.consecutiveIdenticalToolCallLimit + 2, 5)

		// Check for repeating cyclic tool loops across periods of 2 to 8 steps
		// (e.g. 5-step cycle: A -> B -> C -> D -> E -> A -> B -> C -> D -> E)
		let reachedCycle = false
		let detectedCycleLength = 0
		if (this.consecutiveIdenticalToolCallLimit > 0) {
			const n = this.recentToolCalls.length
			for (const cycleLen of [2, 3, 4, 5, 6, 7, 8]) {
				// For longer cycles (>= 4), 2 full identical repeating periods is sufficient to flag a loop
				// (e.g. 5 tools called identically twice in a row = 10 calls in exact same order).
				// For short cycles (2 or 3), require 3 periods to prevent premature false positives.
				const requiredRepeats = cycleLen >= 4 ? 2 : 3
				const neededCalls = cycleLen * requiredRepeats
				if (n >= neededCalls) {
					// Verify that not all elements in the period are identical (handled separately by reachedIdenticalLimit)
					const uniqueInPeriod = new Set(this.recentToolCalls.slice(n - cycleLen))
					if (uniqueInPeriod.size > 1) {
						let isMatch = true
						for (let rep = 1; rep < requiredRepeats; rep++) {
							for (let i = 0; i < cycleLen; i++) {
								if (
									this.recentToolCalls[n - 1 - i] !== this.recentToolCalls[n - 1 - i - rep * cycleLen]
								) {
									isMatch = false
									break
								}
							}
							if (!isMatch) break
						}
						if (isMatch) {
							reachedCycle = true
							detectedCycleLength = cycleLen
							break
						}
					}
				}
			}
		}

		// Detect spatial proximity GUI loops (e.g. clicking/moving around the exact same stuck coordinate +/- 15px)
		let reachedSpatialGuiLoop = false
		let spatialLoopAction = ""
		if (currentToolCallBlock.name === "device_action") {
			const devArgs = (currentToolCallBlock.nativeArgs as any) ?? (currentToolCallBlock.params as any) ?? {}
			const action = typeof devArgs.action === "string" ? devArgs.action : ""
			const xNum = devArgs.x !== undefined ? Number(devArgs.x) : NaN
			const yNum = devArgs.y !== undefined ? Number(devArgs.y) : NaN
			if (
				(action === "click" || action === "move" || action === "scroll") &&
				Number.isFinite(xNum) &&
				Number.isFinite(yNum)
			) {
				if (
					this.lastDevicePointerAction &&
					this.lastDevicePointerAction.action === action &&
					Math.abs(this.lastDevicePointerAction.x - xNum) <= 15 &&
					Math.abs(this.lastDevicePointerAction.y - yNum) <= 15
				) {
					this.lastDevicePointerAction.count++
					const spatialLimit =
						this.consecutiveIdenticalToolCallLimit > 0 ? this.consecutiveIdenticalToolCallLimit : 0
					if (spatialLimit > 0 && this.lastDevicePointerAction.count >= spatialLimit) {
						reachedSpatialGuiLoop = true
						spatialLoopAction = `${action} near (${Math.round(xNum)}, ${Math.round(yNum)})`
					}
				} else {
					this.lastDevicePointerAction = { action, x: xNum, y: yNum, count: 0 }
				}
			} else if (action !== "screenshot" && action !== "wait") {
				this.lastDevicePointerAction = null
			}
		} else {
			this.lastDevicePointerAction = null
		}

		if (reachedIdenticalLimit || reachedCliLoopLimit || reachedCycle || reachedSpatialGuiLoop) {
			const stuckCommand = this.previousBaseCommand || "command"

			// Reset counters to allow recovery if user guides the AI past this point
			this.consecutiveIdenticalToolCallCount = 0
			this.previousToolCallJson = null
			this.consecutiveBaseCommandCount = 0
			this.previousBaseCommand = null
			this.recentToolCalls = []
			this.lastDevicePointerAction = null

			const loopDetail = reachedSpatialGuiLoop
				? `Repeated spatial GUI loop detected for device_action (${spatialLoopAction}). The UI element may not have responded; take a fresh screenshot or try an alternative interaction.`
				: reachedCliLoopLimit
					? `Repeated CLI execution loop detected for '${stuckCommand}'. If the command requires non-interactive flags (e.g., '--non-interactive' for Firebase), browser authentication, or is stuck waiting for input, please guide the model or provide the required input.`
					: reachedCycle
						? detectedCycleLength === 2
							? `Alternating tool repetition loop detected between tools. Please try a different approach.`
							: `Cyclic tool repetition loop detected across ${detectedCycleLength} tools. Please try a different approach.`
						: t("tools:toolRepetitionLimitReached", { toolName: currentToolCallBlock.name })

			// Return result indicating execution should not be allowed
			return {
				allowExecution: false,
				askUser: {
					messageKey: "mistake_limit_reached",
					messageDetail: loopDetail,
				},
			}
		}

		// Execution is allowed
		return { allowExecution: true }
	}

	/**
	 * Serializes a ToolUse object into a canonical JSON string for comparison
	 *
	 * @param toolUse The ToolUse object to serialize
	 * @returns JSON string representation of the tool use with sorted parameter keys
	 */
	private serializeToolUse(toolUse: ToolUse): string {
		const toolObject: Record<string, any> = {
			name: toolUse.name,
			params: toolUse.params,
		}

		// Only include nativeArgs if it has content
		if (toolUse.nativeArgs && Object.keys(toolUse.nativeArgs).length > 0) {
			toolObject.nativeArgs = toolUse.nativeArgs
		}

		return stringify(toolObject)
	}
}
