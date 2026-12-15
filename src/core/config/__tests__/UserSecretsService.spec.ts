import { describe, it, expect } from "vitest"
import { UserSecretsService, normalizeSecretName, redactSecretsFromText } from "../UserSecretsService"

function createMockSecretStorage() {
	const store = new Map<string, string>()
	return {
		get: async (key: string) => store.get(key),
		store: async (key: string, value: string) => {
			store.set(key, value)
		},
		delete: async (key: string) => {
			store.delete(key)
		},
		onDidChange: () => ({ dispose: () => {} }),
	} as any
}

describe("UserSecretsService", () => {
	it("normalizes names and stores secrets without exposing values in metadata", async () => {
		const service = new UserSecretsService(createMockSecretStorage())
		const meta = await service.saveSecret("stripe-api key", "sk_live_123456", "Billing key")

		expect(meta).toHaveLength(1)
		expect(meta[0].name).toBe("STRIPE_API_KEY")
		expect(meta[0].description).toBe("Billing key")
		expect((meta[0] as any).value).toBeUndefined()

		const env = await service.getSecretsEnv()
		expect(env).toEqual({ STRIPE_API_KEY: "sk_live_123456" })
	})

	it("deletes secrets cleanly", async () => {
		const service = new UserSecretsService(createMockSecretStorage())
		await service.saveSecret("DB_PASS", "supersecret")
		const afterDelete = await service.deleteSecret("db_pass")
		expect(afterDelete).toEqual([])
		expect(await service.getSecretsEnv()).toEqual({})
	})

	it("redacts secret values from command output (longest match first)", () => {
		const redacted = redactSecretsFromText(
			"token=sk_live_1234567890 and short=abcd",
			{ SHORT: "abcd", FULL: "sk_live_1234567890" },
		)
		expect(redacted).toBe("token=[REDACTED:FULL] and short=[REDACTED:SHORT]")
	})

	it("normalizes edge-case names", () => {
		expect(normalizeSecretName("  my-secret.key  ")).toBe("MY_SECRET_KEY")
	})
})
