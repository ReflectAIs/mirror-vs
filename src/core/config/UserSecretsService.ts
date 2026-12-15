import type * as vscode from "vscode"
import type { UserSecretMeta } from "@mirror-vs/types"

const USER_SECRETS_STORAGE_KEY = "mirror_user_secrets_v1"
const SECRET_NAME_REGEX = /^[A-Z_][A-Z0-9_]*$/

interface StoredSecretEntry {
	value: string
	description?: string
	updatedAt: number
}

type StoredSecretsMap = Record<string, StoredSecretEntry>

/**
 * Normalizes and validates a user secret name into an environment variable identifier.
 */
export function normalizeSecretName(rawName: string): string {
	return rawName
		.trim()
		.toUpperCase()
		.replace(/[^A-Z0-9_]+/g, "_")
		.replace(/^_+|_+$/g, "")
}

export function isValidSecretName(name: string): boolean {
	return SECRET_NAME_REGEX.test(name) && name.length <= 128
}

/**
 * Redacts any stored secret values from command output or error strings before
 * they enter conversation history or tool results.
 */
export function redactSecretsFromText(text: string, secretsEnv: Record<string, string>): string {
	if (!text) return text
	let redacted = text
	// Sort longest values first so shorter substrings don't partially mask longer secrets
	const entries = Object.entries(secretsEnv)
		.filter(([, val]) => typeof val === "string" && val.length >= 4)
		.sort((a, b) => b[1].length - a[1].length)

	for (const [name, value] of entries) {
		if (redacted.includes(value)) {
			redacted = redacted.split(value).join(`[REDACTED:${name}]`)
		}
	}
	return redacted
}

/**
 * Manages user-defined secrets in VS Code's OS-encrypted SecretStorage.
 * Secret values are never serialized into ExtensionState or LLM prompts—only
 * metadata (names + optional descriptions) is exposed, while values are
 * injected directly into command execution environments and redacted from outputs.
 */
export class UserSecretsService {
	constructor(private readonly secrets: vscode.SecretStorage) {}

	private async readAll(): Promise<StoredSecretsMap> {
		try {
			const raw = await this.secrets.get(USER_SECRETS_STORAGE_KEY)
			if (!raw) return {}
			const parsed = JSON.parse(raw)
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				return parsed as StoredSecretsMap
			}
		} catch {
			// Ignore malformed storage and treat as empty
		}
		return {}
	}

	private async writeAll(map: StoredSecretsMap): Promise<void> {
		await this.secrets.store(USER_SECRETS_STORAGE_KEY, JSON.stringify(map))
	}

	async getSecretsMeta(): Promise<UserSecretMeta[]> {
		const map = await this.readAll()
		return Object.entries(map)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([name, entry]) => ({
				name,
				description: entry.description,
				updatedAt: entry.updatedAt,
			}))
	}

	async getSecretsEnv(): Promise<Record<string, string>> {
		const map = await this.readAll()
		const env: Record<string, string> = {}
		for (const [name, entry] of Object.entries(map)) {
			if (entry && typeof entry.value === "string" && entry.value.length > 0) {
				env[name] = entry.value
			}
		}
		return env
	}

	async saveSecret(rawName: string, value: string, description?: string): Promise<UserSecretMeta[]> {
		const name = normalizeSecretName(rawName)
		if (!isValidSecretName(name)) {
			throw new Error("Secret name must contain only letters, numbers, and underscores (starting with a letter or _).")
		}
		if (!value) {
			throw new Error("Secret value cannot be empty.")
		}
		const map = await this.readAll()
		map[name] = {
			value,
			description: description?.trim() || undefined,
			updatedAt: Date.now(),
		}
		await this.writeAll(map)
		return this.getSecretsMeta()
	}

	async deleteSecret(rawName: string): Promise<UserSecretMeta[]> {
		const name = normalizeSecretName(rawName)
		const map = await this.readAll()
		if (name in map) {
			delete map[name]
			await this.writeAll(map)
		}
		return this.getSecretsMeta()
	}
}
