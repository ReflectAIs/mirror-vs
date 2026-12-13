/**
 * P0.5 / P1.12 — per-model capability profiles and remote-target scope guard.
 */

import { describe, expect, it } from "vitest"

import {
	DEFAULT_MODEL_CAPABILITY_PROFILE,
	countSubCommands,
	findCapabilityProfile,
	formatSplitCommandMessage,
	requiresSplitCommand,
	resolveCapabilityProfile,
	type ModelCapabilityProfile,
} from "../../core/environment/modelCapabilities"
import { extractHosts, inspectRemoteTargets } from "../../core/tools/remoteTargetGuard"

function profile(overrides: ModelCapabilityProfile = {}) {
	return { ...DEFAULT_MODEL_CAPABILITY_PROFILE, ...overrides }
}

describe("capability profile resolution", () => {
	it("has conservative defaults for an unconfigured model", () => {
		expect(resolveCapabilityProfile(undefined, undefined)).toEqual(DEFAULT_MODEL_CAPABILITY_PROFILE)
		expect(DEFAULT_MODEL_CAPABILITY_PROFILE.commandBatchSize).toBe(1)
		expect(DEFAULT_MODEL_CAPABILITY_PROFILE.validationStrictness).toBe("standard")
	})

	it("prefers an exact model id over a prefix", () => {
		const profiles: Record<string, ModelCapabilityProfile> = {
			"model-family": { retryBudget: 1 },
			"model-family-large": { retryBudget: 5 },
		}
		expect(findCapabilityProfile("model-family-large", profiles)?.retryBudget).toBe(5)
	})

	it("uses the longest matching prefix", () => {
		const profiles: Record<string, ModelCapabilityProfile> = {
			model: { retryBudget: 1 },
			"model-large": { retryBudget: 2 },
			"model-large-v2": { retryBudget: 7 },
		}
		expect(findCapabilityProfile("model-large-v2-mini", profiles)?.retryBudget).toBe(7)
		expect(findCapabilityProfile("model-small", profiles)?.retryBudget).toBe(1)
		expect(findCapabilityProfile("other-model", profiles)).toBeUndefined()
	})

	it("rejects values outside the allowed range and falls back to defaults", () => {
		const resolved = resolveCapabilityProfile("weak-model", {
			"weak-model": {
				commandBatchSize: 0,
				promptVerbosity: "loud" as never,
				validationStrictness: "maximum" as never,
				retryBudget: -2,
				outputCapBytes: 10,
			},
		})
		expect(resolved).toEqual(DEFAULT_MODEL_CAPABILITY_PROFILE)
	})

	it("accepts valid overrides", () => {
		const resolved = resolveCapabilityProfile("weak-model", {
			"weak-model": {
				commandBatchSize: 1,
				promptVerbosity: "concise",
				validationStrictness: "strict",
				retryBudget: 0,
				outputCapBytes: 64_000,
			},
		})
		expect(resolved.validationStrictness).toBe("strict")
		expect(resolved.promptVerbosity).toBe("concise")
		expect(resolved.retryBudget).toBe(0)
		expect(resolved.outputCapBytes).toBe(64_000)
	})
})

describe("command splitting", () => {
	it("counts top-level sub-commands", () => {
		expect(countSubCommands("echo a")).toBe(1)
		expect(countSubCommands("echo a && echo b")).toBe(2)
		expect(countSubCommands("echo a; echo b || echo c")).toBe(3)
		expect(countSubCommands("echo a\necho b")).toBe(2)
	})

	it("requires splitting only for risky chains under strict validation", () => {
		const riskyChain = "git push --force origin main && git clean -fdx"
		expect(requiresSplitCommand(riskyChain, profile({ validationStrictness: "strict" }))).toBe(true)
		expect(requiresSplitCommand(riskyChain, profile({ validationStrictness: "standard" }))).toBe(false)
		expect(requiresSplitCommand(riskyChain, profile({ validationStrictness: "strict", commandBatchSize: 2 }))).toBe(
			false,
		)
	})

	it("leaves harmless chains alone even under strict validation", () => {
		expect(requiresSplitCommand("echo a && echo b", profile({ validationStrictness: "strict" }))).toBe(false)
	})

	it("explains how many calls are needed", () => {
		const message = formatSplitCommandMessage("echo a && echo b && echo c", profile())
		expect(message).toMatch(/not executed/i)
		expect(message).toContain("chains 3")
		expect(message).toMatch(/Split it into 3 separate calls/)
		expect(message).toMatch(/Nothing ran/)
	})
})

describe("remote target guard", () => {
	it("allows the primary remote", () => {
		const result = inspectRemoteTargets("git push origin main")
		expect(result.requiresConfirmation).toBe(false)
		expect(result.findings).toEqual([])
		expect(result.summary).toBe("")
	})

	it("flags a write to a non-primary remote", () => {
		const result = inspectRemoteTargets("git push upstream main")
		expect(result.requiresConfirmation).toBe(true)
		expect(result.findings[0].kind).toBe("non-primary-remote")
		expect(result.findings[0].label).toContain("upstream")
		expect(result.summary).toMatch(/outside the primary scope/i)
	})

	it("flags remote configuration changes for another remote", () => {
		const result = inspectRemoteTargets("git remote add backup https://example.com/repo.git")
		expect(result.requiresConfirmation).toBe(true)
		expect(result.findings[0].label).toContain("backup")
	})

	it("ignores flags when finding the remote name", () => {
		expect(inspectRemoteTargets("git push --force origin main").requiresConfirmation).toBe(false)
	})

	it("flags embedded credentials and masks them in the summary", () => {
		const result = inspectRemoteTargets("git clone https://user:secret@example.com/repo.git")
		expect(result.requiresConfirmation).toBe(true)
		const finding = result.findings.find((entry) => entry.kind === "embedded-credential")
		expect(finding).toBeDefined()
		expect(finding!.matched).toContain(":***@")
		expect(result.summary).not.toContain("secret")
	})

	it("does not treat a plain URL as a host", () => {
		expect(inspectRemoteTargets("git clone https://example.com/repo.git").requiresConfirmation).toBe(false)
	})

	it("flags a host that has not been approved", () => {
		const result = inspectRemoteTargets("scp -r dist deploy@build.internal:/tmp")
		expect(result.requiresConfirmation).toBe(true)
		expect(result.findings[0].kind).toBe("unapproved-host")
		expect(result.findings[0].label).toContain("build.internal")
	})

	it("allows a host approved earlier in the task", () => {
		const result = inspectRemoteTargets("scp -r dist deploy@build.internal:/tmp", {
			approvedHosts: ["build.internal"],
		})
		expect(result.requiresConfirmation).toBe(false)
	})

	it("allows local hosts", () => {
		expect(inspectRemoteTargets("ssh localhost").requiresConfirmation).toBe(false)
		expect(inspectRemoteTargets("ssh 127.0.0.1").requiresConfirmation).toBe(false)
	})

	it("extracts hosts so approvals can be remembered", () => {
		expect(extractHosts("ssh deploy@build.internal")).toEqual(["build.internal"])
		expect(extractHosts("git push git@example.com:org/repo.git main")).toEqual(["example.com"])
		expect(extractHosts("git push origin main")).toEqual([])
	})
})
