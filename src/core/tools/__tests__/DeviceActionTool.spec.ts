import { describe, it, expect, vi, beforeEach } from "vitest"
import { DeviceActionTool, releaseDeviceOverlayForTask } from "../DeviceActionTool"
import { DeviceControlService, DeviceSafetyError, type DeviceDriver } from "../../../services/device-control-service"
import { DeviceOverlayService } from "../../../services/device-overlay-service"

function createMockDriver(overrides: Partial<DeviceDriver> = {}): DeviceDriver {
	return {
		getScreenSize: vi.fn().mockResolvedValue({ width: 1800, height: 1169 }),
		getCursorPosition: vi.fn().mockResolvedValue({ x: 500, y: 500 }),
		captureScreen: vi.fn().mockResolvedValue({
			buffer: Buffer.from("fake-image"),
			mimeType: "image/jpeg",
			width: 1280,
			height: 831,
			actualWidth: 1800,
			actualHeight: 1169,
		}),
		moveMouse: vi.fn().mockResolvedValue(undefined),
		click: vi.fn().mockResolvedValue(undefined),
		drag: vi.fn().mockResolvedValue(undefined),
		typeText: vi.fn().mockResolvedValue(undefined),
		pressHotkey: vi.fn().mockResolvedValue(undefined),
		scroll: vi.fn().mockResolvedValue(undefined),
		launchApp: vi.fn().mockResolvedValue(undefined),
		getFrontmostApp: vi.fn().mockResolvedValue("Google Chrome"),
		...overrides,
	}
}

describe("DeviceActionTool", () => {
	let tool: DeviceActionTool
	let mockTask: any
	let pushToolResult: ReturnType<typeof vi.fn>
	let askApproval: ReturnType<typeof vi.fn>
	let handleError: ReturnType<typeof vi.fn>

	beforeEach(() => {
		tool = new DeviceActionTool()
		pushToolResult = vi.fn()
		askApproval = vi.fn().mockResolvedValue(true)
		handleError = vi.fn()
		mockTask = {
			taskId: "task-device-1",
			abort: false,
			consecutiveMistakeCount: 0,
			recordToolError: vi.fn(),
			sayAndCreateMissingParamError: vi.fn(),
			getTaskMode: vi.fn().mockResolvedValue("device"),
			providerRef: { deref: vi.fn().mockReturnValue(undefined) },
		}
	})

	it("opens an http(s) URL directly via open_url", async () => {
		const service = DeviceControlService.getInstance()
		const openUrlSpy = vi.spyOn(service, "openUrl").mockResolvedValue()

		await tool.execute(
			{ action: "open_url", url: "https://www.google.com/search?q=Dipesh+Majithia", app_name: "Google Chrome" },
			mockTask,
			{ pushToolResult, askApproval, handleError },
		)

		expect(openUrlSpy).toHaveBeenCalledWith(
			"https://www.google.com/search?q=Dipesh+Majithia",
			"Google Chrome",
			expect.any(AbortSignal),
			"live",
		)
		expect(pushToolResult).toHaveBeenCalledWith(
			expect.stringContaining(
				"Opened URL (live) in Google Chrome: https://www.google.com/search?q=Dipesh+Majithia",
			),
		)
		openUrlSpy.mockRestore()
	})

	it("blocks non-http(s) URL schemes in DeviceControlService.openUrl", async () => {
		const service = DeviceControlService.getInstance()
		await expect(service.openUrl("file:///etc/passwd")).rejects.toThrow(DeviceSafetyError)
	})

	it("rejects live pointer/keyboard actions when in device-background mode", async () => {
		mockTask.getTaskMode = vi.fn().mockResolvedValue("device-background")
		await tool.execute({ action: "click", x: 100, y: 100 }, mockTask, {
			pushToolResult,
			askApproval,
			handleError,
		})
		expect(pushToolResult).toHaveBeenCalledWith(expect.stringContaining("requires Live Mode"))
	})

	it("blocks pointer actions when screen resolution shifts since last screenshot", async () => {
		const driver = createMockDriver()
		const service = new DeviceControlService(driver, { minActionIntervalMs: 0 })

		await service.screenshot()
		;(driver.getScreenSize as any).mockResolvedValueOnce({ width: 2560, height: 1440 })

		await expect(service.click(500, 400)).rejects.toThrow(/Screen geometry changed/)
	})

	it("blocks typeText and pressHotkey when active frontmost app drifts unexpectedly", async () => {
		const driver = createMockDriver()
		const service = new DeviceControlService(driver, { minActionIntervalMs: 0 })

		await service.screenshot()
		;(driver.getFrontmostApp as any).mockResolvedValueOnce("1Password")

		await expect(service.typeText("secret text")).rejects.toThrow(/Active window shifted/)
		;(driver.getFrontmostApp as any).mockResolvedValueOnce("Terminal")
		await expect(service.pressHotkey(["cmd", "v"])).rejects.toThrow(/Active window shifted/)
	})

	it("updates expected focus when launchApp intentionally switches apps in live mode", async () => {
		const driver = createMockDriver()
		const service = new DeviceControlService(driver, { minActionIntervalMs: 0 })

		await service.screenshot()
		await service.launchApp("Notes", undefined, "live")
		;(driver.getFrontmostApp as any).mockResolvedValueOnce("Notes")

		await expect(service.typeText("hello")).resolves.toBeUndefined()
		expect(driver.typeText).toHaveBeenCalledWith("hello")
	})

	it("includes Active app metadata in screenshot tool result and cleans up overlay on task release", async () => {
		const overlayHideSpy = vi.spyOn(DeviceOverlayService.getInstance(), "hide").mockImplementation(() => {})
		const service = DeviceControlService.getInstance()
		const screenshotSpy = vi.spyOn(service, "screenshot").mockResolvedValue({
			buffer: Buffer.from("abc"),
			mimeType: "image/jpeg",
			width: 1280,
			height: 800,
			actualWidth: 2560,
			actualHeight: 1600,
		})
		const ctxSpy = vi.spyOn(service, "getLastSnapshotContext").mockReturnValue({
			width: 1280,
			height: 800,
			actualWidth: 2560,
			actualHeight: 1600,
			frontmostApp: "Safari",
			capturedAt: Date.now(),
		})

		await tool.execute({ action: "screenshot" }, mockTask, { pushToolResult, askApproval, handleError })
		expect(pushToolResult).toHaveBeenCalledWith(
			expect.arrayContaining([
				expect.objectContaining({ type: "text", text: expect.stringContaining('Active app: "Safari"') }),
			]),
		)

		// Unrelated task release should NOT hide active overlay
		releaseDeviceOverlayForTask("other-task-id")
		// Matching task release hides overlay
		releaseDeviceOverlayForTask("task-device-1")
		expect(overlayHideSpy).toHaveBeenCalled()

		screenshotSpy.mockRestore()
		ctxSpy.mockRestore()
		overlayHideSpy.mockRestore()
	})
})
