import React, { useState } from "react"
import { KeyRound, Plus, Trash2, ShieldCheck } from "lucide-react"
import { useExtensionState } from "@src/context/ExtensionStateContext"
import { vscode } from "@src/utils/vscode"
import { Button, Input } from "@src/components/ui"
import { SectionHeader } from "./SectionHeader"
import { Section } from "./Section"

export const SecretsSettings: React.FC = () => {
	const { userSecretsMeta = [] } = useExtensionState()
	const [name, setName] = useState("")
	const [value, setValue] = useState("")
	const [description, setDescription] = useState("")
	const [error, setError] = useState<string | null>(null)

	const handleSave = (e: React.FormEvent) => {
		e.preventDefault()
		const normalized = name
			.trim()
			.toUpperCase()
			.replace(/[^A-Z0-9_]+/g, "_")
			.replace(/^_+|_+$/g, "")
		if (!/^[A-Z_][A-Z0-9_]*$/.test(normalized)) {
			setError("Use letters, numbers, and underscores (e.g. STRIPE_API_KEY).")
			return
		}
		if (!value) {
			setError("Secret value is required.")
			return
		}
		setError(null)
		vscode.postMessage({
			type: "saveUserSecret",
			userSecret: {
				name: normalized,
				value,
				description: description.trim() || undefined,
			},
		})
		setName("")
		setValue("")
		setDescription("")
	}

	const handleDelete = (secretName: string) => {
		vscode.postMessage({
			type: "deleteUserSecret",
			userSecretName: secretName,
		})
	}

	return (
		<div>
			<SectionHeader>
				<div className="flex items-center gap-2">
					<KeyRound className="w-4 h-4" />
					<span>Secrets</span>
				</div>
			</SectionHeader>

			<Section>
				<div className="flex items-start gap-2 p-2.5 rounded-md bg-vscode-textBlockQuote-background border border-vscode-panel-border/60 text-xs text-vscode-descriptionForeground">
					<ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
					<div>
						Stored securely in VS Code SecretStorage. Secret values are never sent to the model or shown in
						chat — the model only sees the variable names and uses them as environment variables (e.g.{" "}
						<code>$STRIPE_API_KEY</code>) in terminal commands, with any accidental output automatically
						redacted.
					</div>
				</div>

				<form onSubmit={handleSave} className="flex flex-col gap-2.5 mt-3">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						<div>
							<label className="block text-xs font-medium mb-1">Name (Env Var)</label>
							<Input
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder="STRIPE_API_KEY"
								className="font-mono text-xs"
							/>
						</div>
						<div>
							<label className="block text-xs font-medium mb-1">Value</label>
							<Input
								type="password"
								value={value}
								onChange={(e) => setValue(e.target.value)}
								placeholder="sk_live_..."
								className="font-mono text-xs"
							/>
						</div>
					</div>
					<div>
						<label className="block text-xs font-medium mb-1">Description (optional)</label>
						<Input
							value={description}
							onChange={(e) => setDescription(e.target.value)}
							placeholder="Production Stripe key for billing scripts"
							className="text-xs"
						/>
					</div>
					{error && <div className="text-xs text-vscode-errorForeground">{error}</div>}
					<div>
						<Button type="submit" size="sm" className="gap-1.5">
							<Plus className="w-3.5 h-3.5" />
							Save Secret
						</Button>
					</div>
				</form>

				<div className="mt-4 flex flex-col gap-1.5">
					<div className="text-xs font-medium text-vscode-descriptionForeground">
						Stored Secrets ({userSecretsMeta.length})
					</div>
					{userSecretsMeta.length === 0 ? (
						<div className="text-xs text-vscode-descriptionForeground/70 py-2">
							No secrets stored yet.
						</div>
					) : (
						userSecretsMeta.map((secret) => (
							<div
								key={secret.name}
								className="flex items-center justify-between gap-2 px-2.5 py-2 rounded border border-vscode-panel-border/60 bg-vscode-editor-background/50">
								<div className="min-w-0 flex-1">
									<div className="flex items-center gap-2">
										<code className="text-xs font-semibold text-vscode-foreground">
											${secret.name}
										</code>
										<span className="text-[11px] font-mono text-vscode-descriptionForeground/60">
											••••••••
										</span>
									</div>
									{secret.description && (
										<div className="text-[11px] text-vscode-descriptionForeground truncate mt-0.5">
											{secret.description}
										</div>
									)}
								</div>
								<Button
									type="button"
									variant="ghost"
									size="icon"
									onClick={() => handleDelete(secret.name)}
									title={`Delete ${secret.name}`}
									className="h-7 w-7 text-vscode-descriptionForeground hover:text-vscode-errorForeground shrink-0">
									<Trash2 className="w-3.5 h-3.5" />
								</Button>
							</div>
						))
					)}
				</div>
			</Section>
		</div>
	)
}
