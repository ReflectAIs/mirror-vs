import * as path from "path"
import * as vscode from "vscode"

export const STREAMING_FILE_URI_SCHEME = "mirror-streaming"

/**
 * Virtual document provider for live-streaming file content in the IDE
 * when the user clicks an in-progress Creating/Editing file row.
 */
class StreamingFileProvider implements vscode.TextDocumentContentProvider {
	private contents = new Map<string, string>()
	private _onDidChange?: vscode.EventEmitter<vscode.Uri>

	private getEmitter(): vscode.EventEmitter<vscode.Uri> | undefined {
		if (!this._onDidChange && typeof vscode?.EventEmitter === "function") {
			this._onDidChange = new vscode.EventEmitter<vscode.Uri>()
		}
		return this._onDidChange
	}

	get onDidChange(): vscode.Event<vscode.Uri> {
		const emitter = this.getEmitter()
		if (emitter) {
			return emitter.event
		}
		return () => ({ dispose: () => {} })
	}

	private normalizePath(filePath: string): string {
		return path.resolve(filePath)
	}

	private toUri(filePath: string): vscode.Uri {
		return vscode.Uri.from({
			scheme: STREAMING_FILE_URI_SCHEME,
			path: this.normalizePath(filePath),
		})
	}

	provideTextDocumentContent(uri: vscode.Uri): string {
		return this.contents.get(this.normalizePath(uri.path)) ?? ""
	}

	update(filePath: string, content: string): void {
		try {
			const normalized = this.normalizePath(filePath)
			this.contents.set(normalized, content)
			const emitter = this.getEmitter()
			if (emitter && typeof emitter.fire === "function" && typeof vscode?.Uri?.from === "function") {
				emitter.fire(this.toUri(normalized))
			}
		} catch {
			// Best-effort virtual document update; never block tool execution.
		}
	}

	async open(filePath: string, initialContent?: string, line?: number): Promise<void> {
		const normalized = this.normalizePath(filePath)
		if (initialContent !== undefined && !this.contents.has(normalized)) {
			this.contents.set(normalized, initialContent)
		} else if (!this.contents.has(normalized)) {
			this.contents.set(normalized, "")
		}

		const uri = this.toUri(normalized)
		const doc = await vscode.workspace.openTextDocument(uri)
		const editor = await vscode.window.showTextDocument(doc, { preview: true, preserveFocus: false })

		if (line && line > 0) {
			const zeroLine = Math.min(line - 1, Math.max(0, doc.lineCount - 1))
			const pos = new vscode.Position(zeroLine, 0)
			editor.selection = new vscode.Selection(pos, pos)
			editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenterIfOutsideViewport)
		}
	}

	clear(filePath: string): void {
		this.contents.delete(this.normalizePath(filePath))
	}
}

export const streamingFileProvider = new StreamingFileProvider()
