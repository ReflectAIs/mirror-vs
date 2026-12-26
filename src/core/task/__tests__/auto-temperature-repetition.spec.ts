import { describe, expect, it, vi } from "vitest"
import { maybeAutoAdjustTemperatureOnRepetition } from "../TaskMainLoop"

describe("maybeAutoAdjustTemperatureOnRepetition", () => {
	it("bumps task temperature after 2+ repetition events when enabled (default)", () => {
		const updateApiConfiguration = vi.fn((next: any) => {
			task.apiConfiguration = next
		})
		const task: any = {
			repetitionAdjustCount: 0,
			apiConfiguration: { apiProvider: "openai", modelTemperature: 0.2 },
			experiments: {},
			updateApiConfiguration,
		}

		// 1st repetition does not bump yet
		expect(maybeAutoAdjustTemperatureOnRepetition(task)).toBeUndefined()
		expect(updateApiConfiguration).not.toHaveBeenCalled()

		// 2nd repetition bumps 0.2 -> 0.4
		expect(maybeAutoAdjustTemperatureOnRepetition(task)).toBe(0.4)
		expect(updateApiConfiguration).toHaveBeenCalledWith(expect.objectContaining({ modelTemperature: 0.4 }))

		// 3rd repetition bumps 0.4 -> 0.6
		expect(maybeAutoAdjustTemperatureOnRepetition(task)).toBe(0.6)
	})

	it("does not adjust temperature when disabled in experimental settings", () => {
		const updateApiConfiguration = vi.fn()
		const task: any = {
			repetitionAdjustCount: 0,
			apiConfiguration: { apiProvider: "openai", modelTemperature: 0.2 },
			experiments: { autoTemperatureOnRepetition: false },
			updateApiConfiguration,
		}

		expect(maybeAutoAdjustTemperatureOnRepetition(task)).toBeUndefined()
		expect(maybeAutoAdjustTemperatureOnRepetition(task)).toBeUndefined()
		expect(updateApiConfiguration).not.toHaveBeenCalled()
	})
})
