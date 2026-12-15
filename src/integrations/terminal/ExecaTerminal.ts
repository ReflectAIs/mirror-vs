import type { MirrorTerminalCallbacks, MirrorTerminalProcessResultPromise } from "./types"
import { BaseTerminal } from "./BaseTerminal"
import { ExecaTerminalProcess } from "./ExecaTerminalProcess"
import { mergePromise } from "./mergePromise"

export class ExecaTerminal extends BaseTerminal {
	constructor(id: number, cwd: string) {
		super("execa", id, cwd)
	}

	/**
	 * Unlike the VSCode terminal, this is never closed.
	 */
	public override isClosed(): boolean {
		return false
	}

	public override runCommand(
		command: string,
		callbacks: MirrorTerminalCallbacks,
		env?: Record<string, string>,
	): MirrorTerminalProcessResultPromise {
		this.busy = true

		const process = new ExecaTerminalProcess(this)
		process.command = command
		this.process = process

		process.on("line", (line) => callbacks.onLine(line, process))
		process.once("completed", (output) => {
			this.busy = false
			if (this.process) {
				this.process.isHot = false
			}
			callbacks.onCompleted(output, process)
		})
		process.once("shell_execution_started", (pid) => callbacks.onShellExecutionStarted(pid, process))
		process.once("shell_execution_complete", (details) => callbacks.onShellExecutionComplete(details, process))

		const promise = new Promise<void>((resolve, reject) => {
			process.once("continue", () => resolve())
			process.once("error", (error) => reject(error))
			process.run(command, env)
		})

		return mergePromise(process, promise)
	}

	public override write(input: string): boolean {
		if (this.process instanceof ExecaTerminalProcess) {
			return this.process.write(input)
		}
		return false
	}
}
