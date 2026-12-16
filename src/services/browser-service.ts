import * as fs from "fs"
import * as path from "path"
import * as vscode from "vscode"
import { execSync } from "child_process"

type PuppeteerBrowser = any
type PuppeteerPage = any

export interface BrowserTabCloseEvent {
	lastUrl: string
	remainingPages: number
	browserDisconnected?: boolean
}

export class BrowserService {
	private static instance: BrowserService
	private browser: PuppeteerBrowser | null = null
	private page: PuppeteerPage | null = null
	private lastUrl: string = ""
	private closedByUser: boolean = false
	private isProgrammaticClose: boolean = false
	private activeTask: WeakRef<any> | null = null
	private tabCloseListeners: Array<(info: BrowserTabCloseEvent) => void> = []
	private consoleErrors: string[] = []
	private pageErrors: string[] = []
	private failedRequests: string[] = []

	private constructor() {}

	public static getInstance(): BrowserService {
		if (!BrowserService.instance) {
			BrowserService.instance = new BrowserService()
		}
		return BrowserService.instance
	}

	public setActiveTask(task: any): void {
		this.activeTask = task ? new WeakRef(task) : null
	}

	public clearActiveTask(task?: any): void {
		if (!task || this.activeTask?.deref() === task) {
			this.activeTask = null
		}
	}

	public onTabClose(listener: (info: BrowserTabCloseEvent) => void): () => void {
		this.tabCloseListeners.push(listener)
		return () => {
			this.tabCloseListeners = this.tabCloseListeners.filter((l) => l !== listener)
		}
	}

	public isTabOpen(): boolean {
		return Boolean(this.browser && this.page && !this.page.isClosed())
	}

	public getLastUrl(): string {
		return this.lastUrl
	}

	public wasClosedByUser(): boolean {
		return this.closedByUser
	}

	private logError(operation: string, error: any) {
		try {
			const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
			if (workspaceFolder) {
				const logDir = path.join(workspaceFolder, ".mirror-vs")
				if (!fs.existsSync(logDir)) {
					fs.mkdirSync(logDir, { recursive: true })
				}
				const logFile = path.join(logDir, "debug.log")
				const timestamp = new Date().toISOString()
				const errorMessage = error instanceof Error ? error.stack || error.message : String(error)
				fs.appendFileSync(logFile, `[${timestamp}] [BrowserService] ${operation} failed: ${errorMessage}\n\n`)
			}
		} catch (e) {
			console.error("Failed to write debug log", e)
		}
	}

	/**
	 * Finds a browser executable path using dynamic discovery.
	 * Checks (in order):
	 * 1. $CHROME_PATH / $BROWSER_PATH environment variable
	 * 2. `which`/`where` command for known browser binaries
	 * 3. Common installation paths (fallback)
	 * 4. macOS .app bundle pattern matching
	 */
	private async findBrowserPath(): Promise<string | null> {
		// 1. Environment variable override
		const envPath = process.env.CHROME_PATH || process.env.BROWSER_PATH
		if (envPath && fs.existsSync(envPath)) {
			return envPath
		}

		const isWindows = process.platform === "win32"
		const whichCmd = isWindows ? "where" : "which"

		// 2. Known browser binary names to search via `which`/`where`
		const browserNames = [
			"google-chrome",
			"google-chrome-stable",
			"chromium",
			"chromium-browser",
			"brave-browser",
			"microsoft-edge",
			"microsoft-edge-stable",
			"vivaldi",
			"opera",
		]

		for (const name of browserNames) {
			try {
				const resolvedPath = execSync(`${whichCmd} ${name}`, {
					encoding: "utf8",
					timeout: 2000,
				})
					.split("\n")[0]
					.trim()
				if (resolvedPath && fs.existsSync(resolvedPath)) {
					return resolvedPath
				}
			} catch {
				// Command not found or binary not on PATH — continue
			}
		}

		// 3. Common fallback paths
		const commonPaths = [
			// macOS
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
			"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			"/Applications/Vivaldi.app/Contents/MacOS/Vivaldi",
			// Windows
			"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
			"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
			"C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
			"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
			// Linux
			"/usr/bin/google-chrome",
			"/usr/bin/google-chrome-stable",
			"/usr/bin/chromium",
			"/usr/bin/chromium-browser",
			"/snap/bin/chromium",
		]

		for (const p of commonPaths) {
			if (fs.existsSync(p)) {
				return p
			}
		}

		// 4. macOS: pattern-match .app bundles in /Applications
		if (process.platform === "darwin") {
			try {
				const apps = fs.readdirSync("/Applications")
				const browserKeywords = ["chrome", "chromium", "brave", "edge", "vivaldi", "opera"]
				for (const app of apps) {
					const lowerApp = app.toLowerCase()
					if (lowerApp.endsWith(".app") && browserKeywords.some((kw) => lowerApp.includes(kw))) {
						const appPath = `/Applications/${app}/Contents/MacOS`
						if (fs.existsSync(appPath)) {
							const binContents = fs.readdirSync(appPath)
							// Use the first executable that matches the app name
							const binName = app.replace(".app", "")
							const candidate = path.join(appPath, binName)
							if (fs.existsSync(candidate)) {
								return candidate
							}
							// Fall back to first file in MacOS directory
							if (binContents.length > 0) {
								return path.join(appPath, binContents[0])
							}
						}
					}
				}
			} catch {
				// /Applications might not be readable — ignore
			}
		}

		return null
	}

	private isHeadlessMode(): boolean {
		if (process.env.BROWSER_HEADLESS === "true") return true
		if (process.env.BROWSER_HEADLESS === "false") return false
		return process.env.CI === "true" || process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)
	}

	/**
	 * Attempts to launch a browser using Playwright as a fallback.
	 * Playwright downloads its own browser binaries, so this works
	 * even when no system browser is installed.
	 */
	private async launchWithPlaywright(): Promise<{ browser: PuppeteerBrowser; page: PuppeteerPage } | null> {
		try {
			// @ts-ignore — playwright is an optional fallback dependency
			const { chromium } = await import("playwright")
			const isHeadless = this.isHeadlessMode()
			const browser = await chromium.launch({
				headless: isHeadless,
				args: [
					"--no-first-run",
					"--no-default-browser-check",
					"--disable-extensions",
					"--disable-gpu",
					"--disable-dev-shm-usage",
					"--window-size=1280,860",
				],
			})
			const context = await browser.newContext(
				isHeadless ? { viewport: { width: 1280, height: 800 } } : { viewport: null },
			)
			const page = await context.newPage()
			return { browser, page }
		} catch {
			// Playwright not installed — return null
			return null
		}
	}

	private async getChromePath(): Promise<string> {
		// Try dynamic browser discovery first
		const discovered = await this.findBrowserPath()
		if (discovered) {
			return discovered
		}

		// Fallback: try to check if puppeteer-core can find Chrome itself
		try {
			const puppeteer = await import("puppeteer-core")
			const puppeteerPath = puppeteer.executablePath ? puppeteer.executablePath() : null
			if (puppeteerPath && fs.existsSync(puppeteerPath)) {
				return puppeteerPath
			}
		} catch {
			// puppeteer-core not available — continue
		}

		throw new Error(
			"Could not find a browser installation. Please ensure Google Chrome, Chromium, Brave, or Edge is installed. " +
				"You can set the CHROME_PATH environment variable to specify the browser executable location.",
		)
	}

	private attachPageListeners(page: PuppeteerPage): void {
		if (!page || (page as any).__mirror_listeners_attached) {
			return
		}
		;(page as any).__mirror_listeners_attached = true

		if (typeof page.on === "function") {
			page.on("close", async () => {
				if (this.isProgrammaticClose) {
					return
				}

				const closedUrl = this.lastUrl || "about:blank"
				this.page = null
				this.closedByUser = true

				let remainingPages = 0
				if (this.browser) {
					try {
						const pages = await this.browser.pages()
						remainingPages = pages.length
					} catch {
						remainingPages = 0
					}
				}

				try {
					vscode.window.setStatusBarMessage(`$(browser) Chrome tab closed (${closedUrl})`, 5000)
				} catch {}

				const task = this.activeTask?.deref()
				if (task && !task.abort && typeof task.injectInBetweenMessage === "function") {
					const notice = `[Browser Notification] The Chrome browser tab was closed by the user (last URL: ${closedUrl}). The webpage is no longer open. If you need to interact with the browser again, use browser_navigate to reopen it.`
					task.injectInBetweenMessage(notice, undefined, "system_notice").catch((e: any) => {
						console.error("[BrowserService] Failed to inject browser tab close notification:", e)
					})
				}

				for (const listener of this.tabCloseListeners) {
					try {
						listener({ lastUrl: closedUrl, remainingPages })
					} catch (err) {
						console.error("[BrowserService] tabCloseListener error:", err)
					}
				}
			})

			page.on("console", (msg: any) => {
				try {
					if (typeof msg?.type === "function" && msg.type() === "error") {
						const text = typeof msg.text === "function" ? msg.text() : String(msg)
						if (text && this.consoleErrors.length < 30) {
							this.consoleErrors.push(text.slice(0, 300))
						}
					}
				} catch {}
			})

			page.on("pageerror", (err: any) => {
				try {
					const text = err instanceof Error ? err.message : String(err)
					if (text && this.pageErrors.length < 30) {
						this.pageErrors.push(text.slice(0, 300))
					}
				} catch {}
			})

			page.on("requestfailed", (req: any) => {
				try {
					const url = typeof req?.url === "function" ? req.url() : ""
					const reason = typeof req?.failure === "function" ? req.failure()?.errorText : "failed"
					if (url && !url.endsWith("/favicon.ico") && this.failedRequests.length < 30) {
						this.failedRequests.push(`${req?.method?.() ?? "GET"} ${url} (${reason || "failed"})`)
					}
				} catch {}
			})

			page.on("response", (res: any) => {
				try {
					const status = typeof res?.status === "function" ? res.status() : 0
					const url = typeof res?.url === "function" ? res.url() : ""
					if (status >= 400 && url && !url.endsWith("/favicon.ico") && this.failedRequests.length < 30) {
						this.failedRequests.push(`HTTP ${status} ${url}`)
					}
				} catch {}
			})
		}
	}

	public clearDiagnostics(): void {
		this.consoleErrors = []
		this.pageErrors = []
		this.failedRequests = []
	}

	public consumeDiagnosticsSummary(): string {
		const parts: string[] = []
		if (this.pageErrors.length > 0) {
			parts.push(`Uncaught page errors (${this.pageErrors.length}):\n  - ${this.pageErrors.join("\n  - ")}`)
		}
		if (this.consoleErrors.length > 0) {
			parts.push(`Console errors (${this.consoleErrors.length}):\n  - ${this.consoleErrors.join("\n  - ")}`)
		}
		if (this.failedRequests.length > 0) {
			parts.push(
				`Failed network requests (${this.failedRequests.length}):\n  - ${this.failedRequests.join("\n  - ")}`,
			)
		}
		this.clearDiagnostics()
		return parts.length > 0 ? `\n\n[Runtime Diagnostics]\n${parts.join("\n")}` : ""
	}

	private attachBrowserListeners(browser: PuppeteerBrowser): void {
		if (!browser || (browser as any).__mirror_listeners_attached) {
			return
		}
		;(browser as any).__mirror_listeners_attached = true

		if (typeof browser.on === "function") {
			browser.on("disconnected", () => {
				if (this.isProgrammaticClose) {
					return
				}

				const closedUrl = this.lastUrl || "about:blank"
				this.browser = null
				this.page = null
				this.closedByUser = true

				try {
					vscode.window.setStatusBarMessage("$(browser) Chrome window closed by user", 5000)
				} catch {}

				const task = this.activeTask?.deref()
				if (task && !task.abort && typeof task.injectInBetweenMessage === "function") {
					const notice = `[Browser Notification] The Chrome browser window was closed by the user (last URL: ${closedUrl}). The browser session has ended. Use browser_navigate if you need to open a URL again.`
					task.injectInBetweenMessage(notice, undefined, "system_notice").catch((e: any) => {
						console.error("[BrowserService] Failed to inject browser close notification:", e)
					})
				}

				for (const listener of this.tabCloseListeners) {
					try {
						listener({ lastUrl: closedUrl, remainingPages: 0, browserDisconnected: true })
					} catch (err) {
						console.error("[BrowserService] tabCloseListener error:", err)
					}
				}
			})
		}
	}

	public async getPage(options: { forNavigation?: boolean } = {}): Promise<PuppeteerPage> {
		try {
			// If not navigating and the tab or browser was closed by user or not open:
			if (!options.forNavigation) {
				if (this.closedByUser || !this.browser || !this.page || this.page.isClosed()) {
					const urlInfo = this.lastUrl ? ` (last URL: ${this.lastUrl})` : ""
					throw new Error(
						`The browser tab was closed by the user${urlInfo}. No active webpage is loaded. Please use browser_navigate with a URL to reopen the browser before attempting actions.`,
					)
				}
				return this.page
			}

			// If navigating: reset closedByUser flag
			this.closedByUser = false

			if (!this.browser) {
				// Try finding a system browser first
				try {
					const executablePath = await this.getChromePath()
					// Use dynamic import for ESM-only puppeteer-core
					const puppeteer = await import("puppeteer-core")
					const isHeadless = this.isHeadlessMode()
					this.browser = await puppeteer.launch({
						executablePath,
						headless: (isHeadless ? "new" : false) as any,
						defaultViewport: isHeadless ? { width: 1280, height: 800 } : null,
						args: [
							"--no-first-run",
							"--no-default-browser-check",
							"--disable-extensions",
							"--disable-gpu",
							"--disable-dev-shm-usage",
							"--window-size=1280,860",
						],
					})
				} catch (browserError) {
					// Fallback: try Playwright if system browser not found
					const playwrightResult = await this.launchWithPlaywright()
					if (playwrightResult) {
						this.browser = playwrightResult.browser
						this.page = playwrightResult.page
					} else {
						throw browserError
					}
				}

				if (this.browser) {
					this.attachBrowserListeners(this.browser)
				}
			}

			if (!this.page || this.page.isClosed()) {
				const pages = await this.browser.pages()
				this.page = pages.length > 0 ? pages[0] : await this.browser.newPage()
			}

			this.attachPageListeners(this.page)
			return this.page
		} catch (error) {
			this.logError("getPage/launch", error)
			throw error
		}
	}

	/**
	 * Smart page stabilization that waits for document completion and network quiescence
	 * with a responsive ceiling instead of an arbitrary long sleep.
	 */
	public async waitForPageStabilization(page: PuppeteerPage, maxWaitMs = 750, minWaitMs = 120): Promise<void> {
		const start = Date.now()
		// Minimum wait so hydration / mounting starts
		await new Promise((r) => setTimeout(r, minWaitMs))

		try {
			// Check document readyState
			const isComplete = await page.evaluate(() => document.readyState === "complete").catch(() => true)
			if (isComplete && Date.now() - start >= minWaitMs) {
				// Wait for network idle or micro-quiescence up to remaining maxWaitMs
				const remainingMs = Math.max(80, maxWaitMs - (Date.now() - start))
				if (typeof page.waitForNetworkIdle === "function") {
					await page.waitForNetworkIdle({ idleTime: 100, timeout: remainingMs }).catch(() => {})
				} else {
					await new Promise((r) => setTimeout(r, Math.min(remainingMs, 150)))
				}
			}
		} catch {
			// Fallback: small graceful delay
			await new Promise((r) => setTimeout(r, 100))
		}
	}

	public async navigate(url: string): Promise<{ title: string; textContent: string }> {
		try {
			this.clearDiagnostics()
			this.lastUrl = url
			const page = await this.getPage({ forNavigation: true })
			// Use 'domcontentloaded' — 'networkidle2' hangs indefinitely on dev servers
			// that maintain persistent connections (e.g. python http.server, vite HMR).
			// Use a shorter timeout (10s) so connection errors like ERR_CONNECTION_REFUSED
			// surface quickly without the model hanging for 30+ seconds.
			await page.goto(url, { waitUntil: "domcontentloaded", timeout: 10000 })
			// Smart stabilization instead of a rigid 3000ms delay:
			// Resolves as soon as the page is stable, saving 2-2.5 seconds per navigation.
			await this.waitForPageStabilization(page)
			const title: string = await page.title()
			const textContent: string = await page.evaluate(() => (document.body?.innerText || "").trim())
			try {
				const currentUrl = page.url()
				if (currentUrl && currentUrl !== "about:blank") {
					this.lastUrl = currentUrl
				}
			} catch {}
			return { title, textContent }
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)
			// Provide a clearer error message for common connection failures
			if (message.includes("ERR_CONNECTION_REFUSED")) {
				this.logError(`navigate(${url})`, error)
				throw new Error(
					`Failed to connect to ${url}. The server may not be running or the address is unreachable. ` +
						`Please verify the URL is correct and the server is started before requesting browser operations.`,
				)
			}
			this.logError(`navigate(${url})`, error)
			throw error
		}
	}

	public async click(selector: string): Promise<string> {
		try {
			const page = await this.getPage()
			const isTextTarget =
				selector.startsWith("text=") || (!/[#.\[\]>:()]/.test(selector) && !/^[a-z]+$/i.test(selector.trim()))

			const tryClickByText = async (): Promise<boolean> => {
				return page
					.evaluate((target: string) => {
						const cleanTarget = target.startsWith("text=") ? target.slice(5).trim() : target.trim()
						const lower = cleanTarget.toLowerCase()
						const clickable = Array.from(
							document.querySelectorAll(
								'button, a, input[type="submit"], input[type="button"], [role="button"], [role="link"], label, span, div',
							),
						)
						const match =
							clickable.find((el) => {
								const text = (el.textContent || "").trim()
								const aria = el.getAttribute("aria-label") || ""
								return text === cleanTarget || aria === cleanTarget || text.toLowerCase() === lower
							}) ||
							clickable.find((el) => {
								const text = (el.textContent || "").trim().toLowerCase()
								const aria = (el.getAttribute("aria-label") || "").toLowerCase()
								return text.includes(lower) || aria.includes(lower)
							})
						if (match && typeof (match as any).click === "function") {
							match.scrollIntoView?.({ block: "center", inline: "nearest" })
							;(match as any).click()
							return true
						}
						return false
					}, selector)
					.catch(() => false)
			}

			let clicked = false
			if (isTextTarget) {
				clicked = await tryClickByText()
			}

			if (!clicked) {
				try {
					if (typeof page.waitForSelector === "function") {
						await page.waitForSelector(selector, { visible: true, timeout: 1200 })
					}
					await page
						.evaluate((sel: string) => {
							document.querySelector(sel)?.scrollIntoView?.({ block: "center", inline: "nearest" })
						}, selector)
						.catch(() => {})
					await page.click(selector)
				} catch (err: any) {
					const clickedByText = await tryClickByText()
					if (!clickedByText) {
						throw err
					}
				}
			}
			try {
				const currentUrl = page.url()
				if (currentUrl && currentUrl !== "about:blank") {
					this.lastUrl = currentUrl
				}
			} catch {}
			return `Clicked on ${selector}`
		} catch (error) {
			this.logError(`click(${selector})`, error)
			throw error
		}
	}

	public async type(selector: string, text: string): Promise<string> {
		try {
			const page = await this.getPage()
			const isSemanticTarget =
				selector.startsWith("placeholder=") || selector.startsWith("label=") || !/[#.\[\]>:()]/.test(selector)

			const tryTypeBySemantic = async (): Promise<boolean> => {
				return page
					.evaluate(
						(target: string, value: string) => {
							const cleanTarget = target
								.replace(/^(placeholder|label)=/i, "")
								.trim()
								.toLowerCase()
							const inputs = Array.from(document.querySelectorAll("input, textarea")) as Array<
								HTMLInputElement | HTMLTextAreaElement
							>
							const match = inputs.find((el) => {
								const placeholder = (el.placeholder || "").toLowerCase()
								const name = (el.name || "").toLowerCase()
								const aria = (el.getAttribute("aria-label") || "").toLowerCase()
								if (placeholder === cleanTarget || name === cleanTarget || aria === cleanTarget) {
									return true
								}
								const labelEl = el.id
									? document.querySelector(`label[for="${el.id}"]`)
									: el.closest("label")
								const labelText = (labelEl?.textContent || "").trim().toLowerCase()
								return labelText === cleanTarget || labelText.includes(cleanTarget)
							})
							if (match) {
								match.scrollIntoView?.({ block: "center", inline: "nearest" })
								match.focus()
								const proto =
									match instanceof HTMLTextAreaElement
										? HTMLTextAreaElement.prototype
										: HTMLInputElement.prototype
								const nativeSetter = Object.getOwnPropertyDescriptor(proto, "value")?.set
								if (nativeSetter) {
									nativeSetter.call(match, value)
								} else {
									match.value = value
								}
								match.dispatchEvent(new Event("input", { bubbles: true }))
								match.dispatchEvent(new Event("change", { bubbles: true }))
								return true
							}
							return false
						},
						selector,
						text,
					)
					.catch(() => false)
			}

			let typed = false
			if (isSemanticTarget) {
				typed = await tryTypeBySemantic()
			}

			if (!typed) {
				try {
					if (typeof page.waitForSelector === "function") {
						await page.waitForSelector(selector, { visible: true, timeout: 1200 })
					}
					await page
						.evaluate((sel: string) => {
							const el = document.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement | null
							if (el) {
								el.scrollIntoView?.({ block: "center", inline: "nearest" })
								el.value = ""
							}
						}, selector)
						.catch(() => {})
					await page.type(selector, text)
				} catch (err: any) {
					const typedBySemantic = await tryTypeBySemantic()
					if (!typedBySemantic) {
						throw err
					}
				}
			}
			try {
				const currentUrl = page.url()
				if (currentUrl && currentUrl !== "about:blank") {
					this.lastUrl = currentUrl
				}
			} catch {}
			return `Typed "${text}" into ${selector}`
		} catch (error) {
			this.logError(`type(${selector})`, error)
			throw error
		}
	}

	/**
	 * Scrolls the page in a given direction by the specified amount (in pixels).
	 * @param direction - "up" | "down" | "left" | "right"
	 * @param amount - Number of pixels to scroll (default: 300)
	 */
	public async scroll(direction: string, amount: number = 300): Promise<string> {
		try {
			const page = await this.getPage()
			await page.evaluate(
				(dir: string, px: number) => {
					const x = dir === "left" ? -px : dir === "right" ? px : 0
					const y = dir === "up" ? -px : dir === "down" ? px : 0
					window.scrollBy(x, y)
				},
				direction,
				amount,
			)
			return `Scrolled ${direction} by ${amount}px`
		} catch (error) {
			this.logError(`scroll(${direction}, ${amount})`, error)
			throw error
		}
	}

	/**
	 * Selects an option from a <select> element by its value or label text.
	 * @param selector - CSS selector for the <select> element
	 * @param value - The option value or visible label text to select
	 */
	public async selectOption(selector: string, value: string): Promise<string> {
		try {
			const page = await this.getPage()
			// Try selecting by value first, then fall back to option label text
			await page.evaluate(
				(sel: string, val: string) => {
					const el = document.querySelector(sel) as HTMLSelectElement | null
					if (!el) throw new Error(`Select element "${sel}" not found`)
					const option = Array.from(el.options).find(
						(opt) => opt.value === val || opt.textContent?.trim() === val,
					)
					if (option) {
						el.value = option.value
						el.dispatchEvent(new Event("change", { bubbles: true }))
					} else {
						throw new Error(`Option "${val}" not found in select "${sel}"`)
					}
				},
				selector,
				value,
			)
			return `Selected option "${value}" in ${selector}`
		} catch (error) {
			this.logError(`selectOption(${selector}, ${value})`, error)
			throw error
		}
	}

	public async evaluate(script: string): Promise<string> {
		try {
			const page = await this.getPage()
			const isAlreadyWrapped =
				/^\s*(?:\(\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>|\(\s*(?:async\s+)?function)/.test(script)
			const needsAsyncWrapper = !isAlreadyWrapped && /(?:^|[;\n{}])\s*(?:return|await)\b/.test(script)
			const wrappedScript = `(async () => {\n${script}\n})()`

			let result: any
			if (needsAsyncWrapper) {
				result = await page.evaluate(wrappedScript)
			} else {
				try {
					result = await page.evaluate(script)
				} catch (evalErr: any) {
					const msg = evalErr instanceof Error ? evalErr.message : String(evalErr)
					if (/Illegal return|await is only valid/i.test(msg)) {
						result = await page.evaluate(wrappedScript)
					} else {
						throw evalErr
					}
				}
			}
			return `Script executed. Result: ${JSON.stringify(result) || "undefined"}`
		} catch (error) {
			this.logError("evaluate", error)
			throw error
		}
	}

	public async getPageSummary(): Promise<{
		title: string
		url: string
		contentText: string
		interactiveElements: string[]
	}> {
		try {
			const page = await this.getPage()
			const title = await page.title()
			const url = page.url()

			const summary = await page.evaluate(() => {
				const elements: string[] = []
				const interactive = document.querySelectorAll(
					'input, button, select, textarea, a, h1, h2, h3, [role="button"], [role="link"]',
				)

				interactive.forEach((el) => {
					const rect = el.getBoundingClientRect()
					const isVisible = rect.width > 0 && rect.height > 0
					if (!isVisible) return

					let desc = el.tagName.toLowerCase()
					if (el.id) {
						desc += `#${el.id}`
					} else if (el.className) {
						const firstClass = el.className.trim().split(/\s+/)[0]
						if (firstClass) desc += `.${firstClass}`
					}

					if (el instanceof HTMLInputElement) {
						desc += ` [type="${el.type || "text"}"]`
						if (el.placeholder) desc += ` [placeholder="${el.placeholder}"]`
					} else if (
						el instanceof HTMLButtonElement ||
						el instanceof HTMLAnchorElement ||
						el.getAttribute("role") === "button"
					) {
						const text = (el.textContent || "").trim().substring(0, 30)
						if (text) desc += ` (text: "${text}")`
					}
					elements.push(desc)
				})

				const pageText = (document.body?.innerText || "").trim()
				return {
					elements: elements.slice(0, 30),
					bodyText: pageText.substring(0, 400),
				}
			})

			return {
				title,
				url,
				contentText: summary.bodyText,
				interactiveElements: summary.elements,
			}
		} catch (error: any) {
			return {
				title: "Error retrieving page status",
				url: "",
				contentText: `Browser page is not fully loaded or unreachable. Details: ${error.message}`,
				interactiveElements: [],
			}
		}
	}

	public async getCurrentUrl(): Promise<string> {
		try {
			const page = await this.getPage()
			return page.url()
		} catch {
			return ""
		}
	}

	public async setViewport(width: number, height: number): Promise<void> {
		try {
			const page = await this.getPage({ forNavigation: true })
			await page.setViewport({ width, height })
		} catch (error) {
			this.logError("setViewport", error)
			throw error
		}
	}

	public async screenshot(options?: {
		format?: "webp" | "jpeg" | "png"
		quality?: number
	}): Promise<{ base64: string; mediaType: string; textContent: string }> {
		try {
			const page = await this.getPage()
			const format = options?.format ?? "webp"
			const quality = options?.quality ?? 75

			let buffer: string | Buffer
			let mediaType = "image/webp"

			try {
				if (format === "webp") {
					buffer = await page.screenshot({ type: "webp", quality, encoding: "base64" })
					mediaType = "image/webp"
				} else if (format === "jpeg") {
					buffer = await page.screenshot({ type: "jpeg", quality, encoding: "base64" })
					mediaType = "image/jpeg"
				} else {
					buffer = await page.screenshot({ type: "png", encoding: "base64" })
					mediaType = "image/png"
				}
			} catch {
				// Fallback to PNG if webp/jpeg options are rejected by older chromium/browser wrapper
				buffer = await page.screenshot({ type: "png", encoding: "base64" })
				mediaType = "image/png"
			}

			let textContent = ""
			try {
				textContent = await page.evaluate(() => (document.body?.innerText || "").trim())
			} catch (e) {
				// Ignore if page is not ready or evaluate fails
			}
			return {
				base64: buffer as string,
				mediaType,
				textContent,
			}
		} catch (error) {
			this.logError("screenshot", error)
			throw error
		}
	}

	/**
	 * Extracts a compact, token-efficient semantic accessibility snapshot of visible interactive elements.
	 * Typically consumes only ~100-250 tokens (vs 2,000+ tokens for full screenshots).
	 */
	public async getAccessibilitySnapshot(): Promise<{
		title: string
		url: string
		snapshot: string
		elementCount: number
	}> {
		try {
			const page = await this.getPage()
			const title = await page.title()
			const url = page.url()

			const elements = await page.evaluate(() => {
				const interactive = Array.from(
					document.querySelectorAll(
						'a, button, input, select, textarea, [role="button"], [role="link"], [role="checkbox"], [role="tab"], h1, h2, h3',
					),
				)
				return interactive
					.map((el, idx) => {
						const rect = el.getBoundingClientRect()
						if (rect.width === 0 || rect.height === 0) return null

						const tag = el.tagName.toLowerCase()
						let label = ""
						let role = el.getAttribute("role") || tag

						if (el instanceof HTMLInputElement) {
							role = `input[${el.type || "text"}]`
							label = el.placeholder || el.name || el.value || el.getAttribute("aria-label") || ""
						} else if (el instanceof HTMLSelectElement) {
							role = "select"
							label = el.name || el.getAttribute("aria-label") || ""
						} else if (el instanceof HTMLTextAreaElement) {
							role = "textarea"
							label = el.placeholder || el.name || ""
						} else {
							label = (el.textContent || "").trim().slice(0, 40)
						}

						const aria = el.getAttribute("aria-label")
						if (aria && aria !== label) {
							label = `${label} (aria: "${aria}")`
						}

						let selector = tag
						if (el.id) selector = `#${el.id}`
						else if (el.className && typeof el.className === "string") {
							const cls = el.className.trim().split(/\s+/)[0]
							if (cls) selector = `.${cls}`
						}

						return `[#${idx + 1}] <${role}> "${label}" -> selector: ${selector}`
					})
					.filter(Boolean)
					.slice(0, 40)
			})

			const formatted = [
				`Page: "${title}" (${url})`,
				`Visible Interactive Elements (${elements.length}):`,
				...elements.map((e: any) => `  ${e}`),
			].join("\n")

			return {
				title,
				url,
				snapshot: formatted,
				elementCount: elements.length,
			}
		} catch (error: any) {
			this.logError("getAccessibilitySnapshot", error)
			return {
				title: "Error",
				url: "",
				snapshot: `Failed to extract accessibility snapshot: ${error.message}`,
				elementCount: 0,
			}
		}
	}

	/**
	 * Executes a sequence of browser actions in a single turn.
	 */
	public async executeBatchActions(
		actions: Array<{
			action: "click" | "type" | "select" | "scroll" | "navigate"
			selector?: string
			text?: string
			value?: string
			direction?: string
			amount?: number
			url?: string
		}>,
	): Promise<string[]> {
		const results: string[] = []
		for (let i = 0; i < actions.length; i++) {
			const item = actions[i]
			try {
				switch (item.action) {
					case "navigate":
						if (item.url) {
							const nav = await this.navigate(item.url)
							results.push(`Action ${i + 1} (navigate): Navigated to ${item.url} (${nav.title})`)
						}
						break
					case "click":
						if (item.selector) {
							const res = await this.click(item.selector)
							results.push(`Action ${i + 1} (click): ${res}`)
						}
						break
					case "type":
						if (item.selector) {
							const res = await this.type(item.selector, item.text || "")
							results.push(`Action ${i + 1} (type): ${res}`)
						}
						break
					case "select":
						if (item.selector && item.value) {
							const res = await this.selectOption(item.selector, item.value)
							results.push(`Action ${i + 1} (select): ${res}`)
						}
						break
					case "scroll":
						const res = await this.scroll(item.direction || "down", item.amount ?? 300)
						results.push(`Action ${i + 1} (scroll): ${res}`)
						break
					default:
						results.push(`Action ${i + 1}: Unknown action "${(item as any).action}"`)
				}
			} catch (err: any) {
				results.push(`Action ${i + 1} (${item.action}) failed: ${err.message}`)
				break // Stop batch on failure
			}
		}
		return results
	}

	public async close(): Promise<string> {
		if (this.browser) {
			this.isProgrammaticClose = true
			try {
				await this.browser.close()
			} catch {}
			this.browser = null
			this.page = null
			this.isProgrammaticClose = false
		}
		return "Browser closed."
	}
}
