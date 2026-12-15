import { describe, it, expect, vi, beforeEach } from "vitest"
import { EventEmitter } from "events"
import { DeviceOverlayService } from "../device-overlay-service"

describe("DeviceOverlayService", () => {
	let overlay: DeviceOverlayService

	beforeEach(() => {
		overlay = new DeviceOverlayService()
	})

	it("emits stop and command events parsed from helper stdout", () => {
		const fakeChild = new EventEmitter() as any
		fakeChild.stdout = new EventEmitter()
		fakeChild.stdin = { write: vi.fn(), destroyed: false }
		fakeChild.kill = vi.fn()
		fakeChild.killed = false
		;(overlay as any).attachChild(fakeChild)

		const onStop = vi.fn()
		const onCommand = vi.fn()
		overlay.on("stop", onStop)
		overlay.on("command", onCommand)

		fakeChild.stdout.emit("data", Buffer.from('{"type":"stop"}\n{"type":"command","text":"open github"}\n'))

		expect(onStop).toHaveBeenCalledTimes(1)
		expect(onCommand).toHaveBeenCalledWith("open github")

		overlay.updateStatus("Running click", true)
		expect(fakeChild.stdin.write).toHaveBeenCalledWith('{"type":"status","text":"Running click","running":true}\n')

		overlay.hide()
		expect(fakeChild.stdin.write).toHaveBeenCalledWith('{"type":"hide"}\n')

		overlay.dispose()
		expect(fakeChild.kill).toHaveBeenCalledTimes(1)
	})
})
