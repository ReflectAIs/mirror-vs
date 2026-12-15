import { execa, ExecaError } from "execa"
import psTree from "ps-tree"
import process from "process"

import type { MirrorTerminal } from "./types"
import { BaseTerminal } from "./BaseTerminal"
import { BaseTerminalProcess } from "./BaseTerminalProcess"
import { isPidAlive } from "./processTreeKiller"
import { wrapCommand } from "./shellWrapper"

export class ExecaTerminalProcess extends BaseTerminalProcess {
	private terminalRef: WeakRef<MirrorTerminal>
	private aborted = false
	private pid?: number
	private subprocess?: ReturnType<typeof execa>
	private pidUpdatePromise?: Promise<void>
	private stopStreamReading?: () => void

	constructor(terminal: MirrorTerminal) {
		super()

		this.terminalRef = new WeakRef(terminal)

		this.once("completed", () => {
			this.terminal.busy = false
		})
	}

	public get terminal(): MirrorTerminal {
		const terminal = this.terminalRef.deref()

		if (!terminal) {
			throw new Error("Unable to dereference terminal")
		}

		return terminal
	}

	public override async run(command: string, extraEnv?: Record<string, string>) {
		this.command = command
		let exitDetails: { exitCode: number; signalName?: string } = { exitCode: 0 }
		let livenessTimer: NodeJS.Timeout | undefined

		try {
			this.isHot = true

			// Apply generic shell wrappers: pipefail so a pipeline reports the first
			// failing stage, and /dev/null stdin for non-interactive commands so they
			// fail fast instead of blocking forever.
			const wrappedCommand = wrapCommand(command)

			this.subprocess = execa({
				shell: BaseTerminal.getExecaShellPath() || true,
				cwd: this.terminal.getCurrentWorkingDirectory(),
				all: true,
				// Pipe stdin to enable interactive responses (y/n, enter, prompts) from webview UI
				stdin: "pipe",
				env: {
					...process.env,
					// Ensure UTF-8 encoding for Ruby, CocoaPods, etc.
					LANG: "en_US.UTF-8",
					LC_ALL: "en_US.UTF-8",
					TERM: "dumb",
					DOCKER_CLI_HINTS: "false",
					// Ensure Python flushes stdout immediately so terminal streams are not delayed
					PYTHONUNBUFFERED: "1",
					...(extraEnv ?? {}),
				},
			})`${wrappedCommand}`

			this.pid = this.subprocess.pid

			// When using shell: true, the PID is for the shell, not the actual command
			// Find the actual command PID after a small delay
			if (this.pid) {
				this.pidUpdatePromise = new Promise<void>((resolve) => {
					setTimeout(() => {
						psTree(this.pid!, (err, children) => {
							if (!err && children.length > 0) {
								// Update PID to the first child (the actual command)
								const actualPid = parseInt(children[0].PID)
								if (!isNaN(actualPid)) {
									this.pid = actualPid
								}
							}
							resolve()
						})
					}, 100)
				})
			}

			let subprocessExited = false
			exitDetails = { exitCode: 0 }
			let drainTimeoutId: NodeJS.Timeout | undefined
			let stopStreamReading: (() => void) | undefined
			const exitDrainPromise = new Promise<void>((resolve) => {
				stopStreamReading = resolve
			})
			this.stopStreamReading = stopStreamReading

			const scheduleExitDrain = () => {
				if (!drainTimeoutId) {
					drainTimeoutId = setTimeout(() => {
						if (rawStream && typeof (rawStream as any).destroy === "function") {
							try {
								;(rawStream as any).destroy()
							} catch {}
						}
						stopStreamReading?.()
					}, 300)
				}
			}

			// Subprocess exit listener — captures real exit status even if child processes keep stdout/stderr open
			const onProcessExit = (code: number | null, signal: NodeJS.Signals | null) => {
				if (subprocessExited) return
				subprocessExited = true
				exitDetails = {
					exitCode: code ?? (signal ? 1 : 0),
					signalName: signal ? String(signal) : undefined,
				}
				if (livenessTimer) {
					clearInterval(livenessTimer)
					livenessTimer = undefined
				}
				scheduleExitDrain()
			}

			// Listen to both exit and close events
			this.subprocess?.once?.("exit", onProcessExit)
			this.subprocess?.once?.("close", onProcessExit)
			this.subprocess?.once?.("error", () => onProcessExit(1, null))

			// Check if process already exited synchronously or before listeners attached
			const initialSubprocess = this.subprocess as any
			if (initialSubprocess?.exitCode !== null && initialSubprocess?.exitCode !== undefined) {
				onProcessExit(initialSubprocess.exitCode, null)
			}

			this.subprocess
				?.then?.((res: any) => {
					if (!subprocessExited) {
						subprocessExited = true
						exitDetails = { exitCode: res?.exitCode ?? 0 }
					}
					scheduleExitDrain()
				})
				?.catch?.((err: any) => {
					if (!subprocessExited) {
						subprocessExited = true
						exitDetails = {
							exitCode: err?.exitCode ?? 1,
							signalName: err?.signal,
						}
					}
					scheduleExitDrain()
				})

			// Fast heartbeat liveness monitor (every 400ms): actively catches process exit, signal death,
			// or OS PID termination even if stdio stream is kept open by child processes.
			livenessTimer = setInterval(() => {
				if (subprocessExited || this.aborted || this.isCompleted) {
					if (livenessTimer) {
						clearInterval(livenessTimer)
						livenessTimer = undefined
					}
					return
				}
				const sub = this.subprocess as any
				if (sub) {
					if (sub.exitCode !== null && sub.exitCode !== undefined) {
						onProcessExit(sub.exitCode, null)
					} else if (sub.signalCode) {
						onProcessExit(null, sub.signalCode)
					} else if (this.pid && !isPidAlive(this.pid)) {
						onProcessExit(0, null)
					}
				}
			}, 400)

			// Stream from unbuffered subprocess.all to ensure interactive prompts without trailing
			// newlines (e.g. read -p "Name: ", [y/n]?) are yielded immediately rather than line-buffered.
			const rawStream = this.subprocess.all ?? this.subprocess.iterable?.({ from: "all", preserveNewlines: true })
			const decoder = new TextDecoder("utf-8")

			const stream = (async function* () {
				if (rawStream) {
					for await (const chunk of rawStream) {
						yield typeof chunk === "string"
							? chunk
							: decoder.decode(chunk as BufferSource, { stream: true })
					}
					const final = decoder.decode()
					if (final) {
						yield final
					}
				}
			})()

			this.terminal.setActiveStream(stream, this.pid)

			const asyncIterator = stream[Symbol.asyncIterator]()
			try {
				while (true) {
					if (this.aborted) {
						break
					}

					const raceResult = await Promise.race([
						asyncIterator.next(),
						exitDrainPromise.then(() => ({ done: true as const, value: undefined })),
					])

					if (raceResult.done) {
						break
					}

					const line = raceResult.value
					if (!line) continue

					this.fullOutput += line

					const now = Date.now()

					if (this.isListening && (now - this.lastEmitTime_ms > 500 || this.lastEmitTime_ms === 0)) {
						this.emitRemainingBufferIfListening()
						this.lastEmitTime_ms = now
					}

					this.startHotTimer(line)
				}
			} finally {
				try {
					void asyncIterator.return?.().catch?.(() => {})
				} catch {}
			}

			if (drainTimeoutId) {
				clearTimeout(drainTimeoutId)
				drainTimeoutId = undefined
			}

			if (livenessTimer) {
				clearInterval(livenessTimer)
				livenessTimer = undefined
			}

			if (this.subprocess?.stdin && !this.subprocess.stdin.destroyed) {
				try {
					this.subprocess.stdin.end()
				} catch {}
			}

			if (this.aborted) {
				let timeoutId: NodeJS.Timeout | undefined

				const kill = new Promise<void>((resolve) => {
					console.log(`[ExecaTerminalProcess#run] SIGKILL -> ${this.pid}`)

					timeoutId = setTimeout(() => {
						try {
							this.subprocess?.kill("SIGKILL")
						} catch (e) {}

						resolve()
					}, 5_000)
				})

				try {
					await Promise.race([this.subprocess, kill])
				} catch (error) {
					console.log(
						`[ExecaTerminalProcess#run] subprocess termination error: ${error instanceof Error ? error.message : String(error)}`,
					)
				}

				if (timeoutId) {
					clearTimeout(timeoutId)
				}
			}

			this.emit("shell_execution_complete", exitDetails)
		} catch (error) {
			if (error instanceof ExecaError) {
				console.error(`[ExecaTerminalProcess#run] shell execution error: ${error.message}`)
				this.emit("shell_execution_complete", { exitCode: error.exitCode ?? 0, signalName: error.signal })
			} else {
				console.error(
					`[ExecaTerminalProcess#run] shell execution error: ${error instanceof Error ? error.message : String(error)}`,
				)

				this.emit("shell_execution_complete", { exitCode: 1 })
			}
			this.subprocess = undefined
		}

		this.terminal.setActiveStream(undefined)
		this.emitRemainingBufferIfListening()
		this.stopHotTimer()
		this.isHot = false
		this.isCompleted = true
		this.exitDetails = exitDetails
		this.terminal.busy = false
		this.terminal.running = false
		this.emit("completed", this.fullOutput)
		this.emit("continue")
		this.subprocess = undefined
	}

	public override continue() {
		this.isListening = false
		this.removeAllListeners("line")
		this.emit("continue")
	}

	public override abort() {
		this.aborted = true
		this.stopStreamReading?.()
		this.stopHotTimer()
		this.isHot = false
		this.terminal.busy = false

		// Function to perform the kill operations
		const performKill = () => {
			// Try to kill using the subprocess object
			if (this.subprocess) {
				try {
					this.subprocess.kill("SIGKILL")
				} catch (e) {
					console.warn(
						`[ExecaTerminalProcess#abort] Failed to kill subprocess: ${e instanceof Error ? e.message : String(e)}`,
					)
				}
			}

			// Kill the stored PID (which should be the actual command after our update)
			if (this.pid) {
				try {
					process.kill(this.pid, "SIGKILL")
				} catch (e) {
					console.warn(
						`[ExecaTerminalProcess#abort] Failed to kill process ${this.pid}: ${e instanceof Error ? e.message : String(e)}`,
					)
				}
			}
		}

		// If PID update is in progress, wait for it before killing
		if (this.pidUpdatePromise) {
			this.pidUpdatePromise.then(performKill).catch(() => performKill())
		} else {
			performKill()
		}

		// Continue with the rest of the abort logic
		if (this.pid) {
			// Also check for any child processes
			psTree(this.pid, async (err, children) => {
				if (!err) {
					const pids = children.map((p) => parseInt(p.PID))

					for (const pid of pids) {
						try {
							process.kill(pid, "SIGKILL")
						} catch (e) {
							console.warn(
								`[ExecaTerminalProcess#abort] Failed to send SIGKILL to child PID ${pid}: ${e instanceof Error ? e.message : String(e)}`,
							)
						}
					}
				} else {
					console.error(
						`[ExecaTerminalProcess#abort] Failed to get process tree for PID ${this.pid}: ${err.message}`,
					)
				}
			})
		}
	}

	public override hasUnretrievedOutput() {
		return this.lastRetrievedIndex < this.fullOutput.length
	}

	public override getUnretrievedOutput() {
		let output = this.fullOutput.slice(this.lastRetrievedIndex)
		let index = output.lastIndexOf("\n")

		if (index === -1) {
			return ""
		}

		index++
		this.lastRetrievedIndex += index

		// console.log(
		// 	`[ExecaTerminalProcess#getUnretrievedOutput] fullOutput.length=${this.fullOutput.length} lastRetrievedIndex=${this.lastRetrievedIndex}`,
		// 	output.slice(0, index),
		// )

		return output.slice(0, index)
	}

	private emitRemainingBufferIfListening() {
		if (!this.isListening) {
			return
		}

		const output = this.getUnretrievedOutput()

		if (output !== "") {
			this.emit("line", output)
		}
	}

	public write(input: string): boolean {
		if (this.subprocess?.stdin && !this.subprocess.stdin.destroyed && this.subprocess.stdin.writable) {
			try {
				const text = input.endsWith("\n") ? input : input + "\n"
				this.subprocess.stdin.write(text)
				// Echo input directly to output so user sees their input in terminal
				this.fullOutput += text
				this.emit("line", text)
				return true
			} catch (err) {
				console.error("[ExecaTerminalProcess] Failed writing to stdin:", err)
				return false
			}
		}
		return false
	}
}
