import * as path from "path"
import * as os from "os"
import * as fs from "fs/promises"
import * as vscode from "vscode"

import { type WebviewMessage } from "@mirror-vs/types"

import { MirrorProvider } from "../MirrorProvider"
import { openFile } from "../../../integrations/misc/open-file"
import { streamingFileProvider } from "../../../integrations/editor/StreamingFileProvider"
import { saveImage, openImage } from "../../../integrations/misc/image-handler"
import { openMention } from "../../mentions"
import { isPathOutsideWorkspace } from "../../../utils/pathUtils"
import { resolveDefaultSaveUri, saveLastExportPath } from "../../../utils/export"
import { getCurrentCwd } from "./_helpers"

/**
 * Handles opening a file in the editor. Supports absolute and relative paths.
 */
export async function handleOpenFile(provider: MirrorProvider, message: WebviewMessage): Promise<void> {
	let filePath: string = message.text || ""

	// Strip any trailing line/col specifiers if present in raw path, e.g. "path/to/file.ts:10:5" or "file.ts#L10-20"
	const lineMatch = filePath.match(/^(.*?)(?:[:#](?:L)?(\d+)(?:[:-](\d+))?)?$/i)
	let parsedLine: number | undefined
	let parsedEndLine: number | undefined
	if (lineMatch && (lineMatch[2] || lineMatch[3])) {
		filePath = lineMatch[1]
		parsedLine = lineMatch[2] ? parseInt(lineMatch[2], 10) : undefined
		parsedEndLine = lineMatch[3] ? parseInt(lineMatch[3], 10) : undefined
	}

	if (!path.isAbsolute(filePath)) {
		filePath = path.join(getCurrentCwd(provider), filePath)
	}

	const values = (message.values ?? {}) as {
		create?: boolean
		content?: string
		line?: number
		endLine?: number
		preview?: boolean
		streaming?: boolean
	}

	const line = values.line ?? parsedLine
	const endLine = values.endLine ?? parsedEndLine

	if (values.streaming && typeof values.content === "string") {
		await streamingFileProvider.open(filePath, values.content, line)
		return
	}

	openFile(filePath, {
		...values,
		line,
		endLine,
	})
}

/**
 * Handles reading file content with path traversal protection.
 */
export async function handleReadFileContent(provider: MirrorProvider, message: WebviewMessage): Promise<void> {
	const relPath = message.text || ""
	if (!relPath) {
		provider.postMessageToWebview({
			type: "fileContent",
			fileContent: { path: relPath, content: null, error: "No path provided" },
		})
		return
	}

	try {
		const cwd = getCurrentCwd(provider)
		if (!cwd) {
			provider.postMessageToWebview({
				type: "fileContent",
				fileContent: { path: relPath, content: null, error: "No workspace path available" },
			})
			return
		}

		const absPath = path.resolve(cwd, relPath)
		if (isPathOutsideWorkspace(absPath)) {
			provider.postMessageToWebview({
				type: "fileContent",
				fileContent: { path: relPath, content: null, error: "Path is outside workspace" },
			})
			return
		}

		const content = await fs.readFile(absPath, "utf-8")
		provider.postMessageToWebview({ type: "fileContent", fileContent: { path: relPath, content } })
	} catch (err) {
		const errorMsg = err instanceof Error ? err.message : String(err)
		provider.postMessageToWebview({
			type: "fileContent",
			fileContent: { path: relPath, content: null, error: errorMsg },
		})
	}
}

/**
 * Handles saving an image from a data URI.
 */
export async function handleSaveImage(provider: MirrorProvider, message: WebviewMessage): Promise<void> {
	if (!message.dataUri) {
		return
	}

	const matches = message.dataUri.match(/^data:image\/([a-zA-Z]+);base64,(.+)$/)
	if (!matches) {
		saveImage(message.dataUri, vscode.Uri.file(""))
		return
	}

	const format = matches[1]
	const defaultFileName = `img_${Date.now()}.${format}`

	const defaultUri = await resolveDefaultSaveUri(provider.contextProxy, "lastImageSavePath", defaultFileName, {
		useWorkspace: false,
		fallbackDir: path.join(os.homedir(), "Downloads"),
	})

	const savedUri = await saveImage(message.dataUri, defaultUri)

	if (savedUri) {
		await saveLastExportPath(provider.contextProxy, "lastImageSavePath", savedUri)
	}
}

/**
 * Handles opening an image.
 */
export async function handleOpenImage(provider: MirrorProvider, message: WebviewMessage): Promise<void> {
	openImage(message.text!, { values: message.values })
}

/**
 * Handles opening a mention link.
 */
export async function handleOpenMention(provider: MirrorProvider, message: WebviewMessage): Promise<void> {
	openMention(getCurrentCwd(provider), message.text)
}

/**
 * Handles opening an external URL.
 */
export async function handleOpenExternal(provider: MirrorProvider, message: WebviewMessage): Promise<void> {
	const urlStr = message.url || message.text
	if (urlStr) {
		try {
			await vscode.env.openExternal(vscode.Uri.parse(urlStr))
		} catch (e) {
			provider.log(`Error opening external URL "${urlStr}": ${e}`)
		}
	}
}
