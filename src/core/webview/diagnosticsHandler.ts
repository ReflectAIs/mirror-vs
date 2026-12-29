import * as path from "path"
import * as os from "os"
import * as fs from "fs/promises"
import * as vscode from "vscode"

import { getTaskDirectoryPath } from "../../utils/storage"
import { fileExistsAtPath } from "../../utils/fs"

export interface ErrorDiagnosticsValues {
	timestamp?: string
	version?: string
	provider?: string
	model?: string
	details?: string
}

export interface GenerateDiagnosticsParams {
	taskId: string
	globalStoragePath: string
	values?: ErrorDiagnosticsValues
	log: (message: string) => void
}

export interface GenerateDiagnosticsResult {
	success: boolean
	filePath?: string
	error?: string
}

const MAX_DIAGNOSTICS_BYTES = 10 * 1024 * 1024 // Stay comfortably below VS Code's 50MB openTextDocument limit

/**
 * Redacts embedded base64 image payloads so diagnostics files stay small and readable
 * while preserving message structure and error context.
 */
function redactLargeMediaPayloads(value: unknown): unknown {
	if (typeof value === "string") {
		if (value.length > 256 && /^data:image\/[^;]+;base64,/i.test(value)) {
			return `[REDACTED_IMAGE_DATA_URL (${value.length} chars)]`
		}
		return value
	}

	if (Array.isArray(value)) {
		return value.map(redactLargeMediaPayloads)
	}

	if (value && typeof value === "object") {
		const obj = value as Record<string, unknown>
		const result: Record<string, unknown> = {}
		for (const [key, val] of Object.entries(obj)) {
			if (key === "data" && typeof val === "string" && val.length > 256 && obj.type === "base64") {
				result[key] = `[REDACTED_BASE64_DATA (${val.length} chars)]`
			} else {
				result[key] = redactLargeMediaPayloads(val)
			}
		}
		return result
	}

	return value
}

/**
 * Serializes diagnostics safely under `maxBytes`, keeping the most recent history messages
 * if redacting embedded media is still not enough to stay below VS Code's 50MB editor limit.
 */
function serializeDiagnosticsWithinLimit(
	headerComment: string,
	errorMeta: Record<string, unknown>,
	rawHistory: unknown,
	maxBytes: number = MAX_DIAGNOSTICS_BYTES,
): string {
	const sanitizedHistory = redactLargeMediaPayloads(rawHistory)
	const headerBytes = Buffer.byteLength(headerComment, "utf8")

	const pretty = JSON.stringify({ error: errorMeta, history: sanitizedHistory }, null, 2)
	if (headerBytes + Buffer.byteLength(pretty, "utf8") <= maxBytes) {
		return headerComment + pretty
	}

	const compact = JSON.stringify({ error: errorMeta, history: sanitizedHistory })
	if (headerBytes + Buffer.byteLength(compact, "utf8") <= maxBytes) {
		return headerComment + compact
	}

	if (Array.isArray(sanitizedHistory) && sanitizedHistory.length > 0) {
		const total = sanitizedHistory.length
		let keep = Math.min(total, Math.max(1, Math.floor(total / 2)))
		while (keep >= 1) {
			const tail = sanitizedHistory.slice(total - keep)
			const candidate = JSON.stringify({
				error: errorMeta,
				truncationNote: `History truncated to the last ${keep} of ${total} messages to stay below VS Code's 50MB file limit.`,
				history: tail,
			})
			if (headerBytes + Buffer.byteLength(candidate, "utf8") <= maxBytes) {
				return headerComment + candidate
			}
			if (keep === 1) break
			keep = Math.max(1, Math.floor(keep / 2))
		}
	}

	return (
		headerComment +
		JSON.stringify({
			error: errorMeta,
			truncationNote:
				"Conversation history was omitted because even the most recent message exceeded the diagnostics size limit.",
			history: [],
		})
	)
}

/**
 * Generates an error diagnostics file containing error metadata and API conversation history.
 * The file is created in the system temp directory and opened in VS Code for the user to review
 * before sharing with support.
 */
export async function generateErrorDiagnostics(params: GenerateDiagnosticsParams): Promise<GenerateDiagnosticsResult> {
	const { taskId, globalStoragePath, values, log } = params

	try {
		const taskDirPath = await getTaskDirectoryPath(globalStoragePath, taskId)

		// Load API conversation history from the same file used by openDebugApiHistory
		const apiHistoryPath = path.join(taskDirPath, "api_conversation_history.json")
		let history: unknown = []

		if (await fileExistsAtPath(apiHistoryPath)) {
			const content = await fs.readFile(apiHistoryPath, "utf8")
			try {
				history = JSON.parse(content)
			} catch {
				// If parsing fails, fall back to empty history but still generate diagnostics file
				vscode.window.showErrorMessage("Failed to parse api_conversation_history.json")
			}
		}

		const errorMeta = {
			timestamp: values?.timestamp ?? new Date().toISOString(),
			version: values?.version ?? "",
			provider: values?.provider ?? "",
			model: values?.model ?? "",
			details: values?.details ?? "",
		}

		// Prepend human-readable guidance comments before the JSON payload
		const headerComment =
			"// Please attach this file to a GitHub issue if it helps diagnose the problem faster\n" +
			"// Just make sure you're OK sharing the contents of the conversation below.\n\n"
		const fullContent = serializeDiagnosticsWithinLimit(headerComment, errorMeta, history)

		// Create a temporary diagnostics file
		const tmpDir = os.tmpdir()
		const timestamp = Date.now()
		const tempFileName = `mirror-diagnostics-${taskId.slice(0, 8)}-${timestamp}.json`
		const tempFilePath = path.join(tmpDir, tempFileName)

		await fs.writeFile(tempFilePath, fullContent, "utf8")

		// Open the diagnostics file in VS Code
		const doc = await vscode.workspace.openTextDocument(tempFilePath)
		await vscode.window.showTextDocument(doc, { preview: true })

		return { success: true, filePath: tempFilePath }
	} catch (error) {
		const errorMessage = error instanceof Error ? error.message : String(error)
		log(`Error generating diagnostics: ${errorMessage}`)
		vscode.window.showErrorMessage(`Failed to generate diagnostics: ${errorMessage}`)
		return { success: false, error: errorMessage }
	}
}
