import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import "./index.css"
import App from "./App"
import "../node_modules/@vscode/codicons/dist/codicon.css"

import { getHighlighter } from "./utils/highlighter"
import { vscode } from "./utils/vscode"

declare global {
	interface Window {
		__mirrorReload?: () => void
	}
}

window.__mirrorReload = () => {
	try {
		vscode.postMessage({ type: "reloadWebview" })
	} catch {}
}

function ensureFallbackUI(msg: string, stack?: string) {
	const root = document.getElementById("root")
	const spinner = document.getElementById("loading-spinner")
	if (root && (!root.firstElementChild || spinner || root.innerHTML.trim() === "")) {
		const fullError = stack ? `${msg}\n\n${stack}` : msg
		const escapedError = fullError.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
		;(window as any).__mirrorLastError = fullError
		root.innerHTML = `
			<div style="padding: 24px; display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; text-align: center; font-family: var(--vscode-font-family, sans-serif); color: var(--vscode-foreground, #ccc); background-color: var(--vscode-editor-background, #1e1e1e); box-sizing: border-box;">
				<div style="font-size: 14px; font-weight: 600; margin-bottom: 8px;">Mirror VS Webview Encountered an Error</div>
				<pre style="font-size: 11px; color: var(--vscode-descriptionForeground, #aaa); background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); border-radius: 6px; padding: 10px; margin-bottom: 16px; max-width: 90%; max-height: 220px; overflow: auto; text-align: left; white-space: pre-wrap; word-break: break-word; user-select: text;">${escapedError}</pre>
				<div style="display: flex; gap: 8px;">
					<button id="mirror-copy-err-btn" onclick="navigator.clipboard?.writeText(window.__mirrorLastError || '').then(() => { this.textContent = 'Copied!'; setTimeout(() => { this.textContent = 'Copy Error'; }, 1500); })" style="padding: 6px 14px; font-size: 12px; border-radius: 4px; border: 1px solid rgba(255,255,255,0.15); background: var(--vscode-button-secondaryBackground, #3a3d41); color: var(--vscode-button-secondaryForeground, #fff); cursor: pointer;">Copy Error</button>
					<button onclick="window.__mirrorReload()" style="padding: 6px 14px; font-size: 12px; border-radius: 4px; border: none; background: var(--vscode-button-background, #0e639c); color: var(--vscode-button-foreground, #fff); cursor: pointer;">Reload Webview</button>
				</div>
			</div>
		`
	}
}

// Forward uncaught errors and unhandled rejections to extension host output channel
window.addEventListener("error", (event) => {
	const message = event.message || "Uncaught error in webview"
	const stack = event.error?.stack || `${event.filename}:${event.lineno}:${event.colno}`
	setTimeout(() => ensureFallbackUI(message, stack), 50)
	try {
		vscode.postMessage({
			type: "webviewError",
			error: {
				message,
				stack,
			},
		})
	} catch {
		// Ignore if postMessage fails
	}
})

window.addEventListener("unhandledrejection", (event) => {
	const reason = event.reason
	const message = reason instanceof Error ? reason.message : String(reason)
	const stack = reason instanceof Error ? reason.stack : undefined
	setTimeout(() => ensureFallbackUI(message, stack), 50)
	try {
		vscode.postMessage({
			type: "webviewError",
			error: {
				message: `Unhandled rejection: ${message}`,
				stack,
			},
		})
	} catch {
		// Ignore if postMessage fails
	}
})

// Recover from macOS sleep / screen saver GPU compositor drops where retained
// Electron webviews can show a blank gray frame with zero JS errors.
function triggerWakeRepaint() {
	const root = document.getElementById("root")
	if (!root || !root.firstElementChild) {
		window.__mirrorReload?.()
		return
	}
	const el = document.documentElement
	const prevTransform = el.style.transform
	el.style.transform = "translateZ(0)"
	// Force synchronous style/layout flush so Chromium rebuilds the compositor surface
	void el.offsetHeight
	requestAnimationFrame(() => {
		el.style.transform = prevTransform
		window.dispatchEvent(new Event("resize"))
	})
}

function sendHeartbeat() {
	if (document.hidden) return
	try {
		vscode.postMessage({ type: "webviewHeartbeat" })
	} catch {
		// Ignore if postMessage fails
	}
}

sendHeartbeat()

let lastWakeTickMs = Date.now()
window.setInterval(() => {
	const now = Date.now()
	const delta = now - lastWakeTickMs
	lastWakeTickMs = now
	sendHeartbeat()
	if (delta > 15_000 && !document.hidden) {
		triggerWakeRepaint()
	}
}, 5_000)

document.addEventListener("visibilitychange", () => {
	if (!document.hidden) {
		lastWakeTickMs = Date.now()
		sendHeartbeat()
		triggerWakeRepaint()
	}
})

window.addEventListener("focus", () => {
	const now = Date.now()
	sendHeartbeat()
	if (now - lastWakeTickMs > 15_000) {
		lastWakeTickMs = now
		triggerWakeRepaint()
	}
})

// Initialize Shiki early to hide initialization latency (async)
getHighlighter().catch((error: Error) => console.error("Failed to initialize Shiki highlighter:", error))

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<App />
	</StrictMode>,
)
