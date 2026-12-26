import { useCallback } from "react"
import { VSCodeTextField } from "@vscode/webview-ui-toolkit/react"

import {
	type ProviderSettings,
	customDefaultModelId,
	customDefaultModelInfo,
	inferModelSupportsImages,
} from "@mirror-vs/types"

import { useAppTranslation } from "@src/i18n/TranslationContext"
import { Checkbox } from "vscrui"
import { Button, StandardTooltip } from "@src/components/ui"

import { inputEventTransform } from "../transforms"
import { ModelPicker } from "../ModelPicker"

type CustomProps = {
	apiConfiguration: ProviderSettings
	setApiConfigurationField: (field: keyof ProviderSettings, value: ProviderSettings[keyof ProviderSettings]) => void
	organizationAllowList: any
	modelValidationError?: string
	simplifySettings?: boolean
}

const CUSTOM_SERVICE_NAME = "Custom API"

export const Custom = ({
	apiConfiguration,
	setApiConfigurationField,
	organizationAllowList,
	modelValidationError,
	simplifySettings,
}: CustomProps) => {
	const { t } = useAppTranslation()

	const handleInputChange = useCallback(
		<K extends keyof ProviderSettings, E>(
			field: K,
			transform: (event: E) => ProviderSettings[K] = inputEventTransform,
		) =>
			(event: E | Event) => {
				setApiConfigurationField(field, transform(event as E))
			},
		[setApiConfigurationField],
	)

	return (
		<>
			<VSCodeTextField
				value={apiConfiguration?.customBaseUrl || ""}
				onInput={handleInputChange("customBaseUrl")}
				placeholder={t("settings:placeholders.baseUrl")}
				className="w-full">
				<label className="block font-medium mb-1">{t("settings:providers.openAiBaseUrl")}</label>
			</VSCodeTextField>

			<VSCodeTextField
				value={apiConfiguration?.customApiKey || ""}
				type="password"
				onInput={handleInputChange("customApiKey")}
				placeholder={t("settings:placeholders.apiKey")}
				className="w-full">
				<label className="block font-medium mb-1">{t("settings:providers.apiKey")}</label>
			</VSCodeTextField>

			<div className="text-sm text-vscode-descriptionForeground -mt-2">
				{t("settings:providers.apiKeyStorageNotice")}
			</div>

			<ModelPicker
				apiConfiguration={apiConfiguration}
				setApiConfigurationField={setApiConfigurationField}
				defaultModelId={customDefaultModelId}
				models={null}
				modelIdKey="customModelId"
				serviceName={CUSTOM_SERVICE_NAME}
				serviceUrl=""
				organizationAllowList={organizationAllowList}
				errorMessage={modelValidationError}
				simplifySettings={simplifySettings}
			/>

			<div className="flex flex-col gap-3 pt-2 border-t border-vscode-panel-border/30">
				<div className="text-sm text-vscode-descriptionForeground whitespace-pre-line">
					{t("settings:providers.customModel.capabilities")}
				</div>

				<div>
					<VSCodeTextField
						value={
							apiConfiguration?.customModelInfo?.maxTokens?.toString() ??
							customDefaultModelInfo.maxTokens?.toString() ??
							""
						}
						type="text"
						onInput={handleInputChange("customModelInfo", (e) => {
							const value = parseInt((e.target as HTMLInputElement).value)
							return {
								...(apiConfiguration?.customModelInfo || customDefaultModelInfo),
								maxTokens: isNaN(value) ? undefined : value,
							}
						})}
						placeholder={t("settings:placeholders.numbers.maxTokens")}
						className="w-full">
						<label className="block font-medium mb-1">
							{t("settings:providers.customModel.maxTokens.label")}
						</label>
					</VSCodeTextField>
					<div className="text-sm text-vscode-descriptionForeground">
						{t("settings:providers.customModel.maxTokens.description")}
					</div>
				</div>

				<div>
					<VSCodeTextField
						value={
							apiConfiguration?.customModelInfo?.contextWindow?.toString() ??
							customDefaultModelInfo.contextWindow?.toString() ??
							""
						}
						type="text"
						onInput={handleInputChange("customModelInfo", (e) => {
							const parsed = parseInt((e.target as HTMLInputElement).value)
							return {
								...(apiConfiguration?.customModelInfo || customDefaultModelInfo),
								contextWindow: isNaN(parsed) ? customDefaultModelInfo.contextWindow : parsed,
							}
						})}
						placeholder={t("settings:placeholders.numbers.contextWindow")}
						className="w-full">
						<label className="block font-medium mb-1">
							{t("settings:providers.customModel.contextWindow.label")}
						</label>
					</VSCodeTextField>
					<div className="text-sm text-vscode-descriptionForeground">
						{t("settings:providers.customModel.contextWindow.description")}
					</div>
				</div>

				<div>
					<div className="flex items-center gap-1">
						<Checkbox
							checked={
								apiConfiguration?.customModelInfo?.supportsImages ??
								inferModelSupportsImages(apiConfiguration?.customModelId)
							}
							onChange={(checked: boolean) => {
								setApiConfigurationField("customModelInfo", {
									...(apiConfiguration?.customModelInfo || customDefaultModelInfo),
									supportsImages: checked,
								})
							}}>
							<span className="font-medium">
								{t("settings:providers.customModel.imageSupport.label")}
							</span>
						</Checkbox>
						<StandardTooltip content={t("settings:providers.customModel.imageSupport.description")}>
							<i
								className="codicon codicon-info text-vscode-descriptionForeground"
								style={{ fontSize: "12px" }}
							/>
						</StandardTooltip>
					</div>
					<div className="text-sm text-vscode-descriptionForeground pt-1">
						{t("settings:providers.customModel.imageSupport.description")}
					</div>
				</div>

				<div>
					<div className="flex items-center gap-1">
						<Checkbox
							checked={apiConfiguration?.customModelInfo?.supportsPromptCache ?? false}
							onChange={(checked: boolean) => {
								setApiConfigurationField("customModelInfo", {
									...(apiConfiguration?.customModelInfo || customDefaultModelInfo),
									supportsPromptCache: checked,
								})
							}}>
							<span className="font-medium">{t("settings:providers.customModel.promptCache.label")}</span>
						</Checkbox>
						<StandardTooltip content={t("settings:providers.customModel.promptCache.description")}>
							<i
								className="codicon codicon-info text-vscode-descriptionForeground"
								style={{ fontSize: "12px" }}
							/>
						</StandardTooltip>
					</div>
					<div className="text-sm text-vscode-descriptionForeground pt-1">
						{t("settings:providers.customModel.promptCache.description")}
					</div>
				</div>

				<div>
					<VSCodeTextField
						value={
							apiConfiguration?.customModelInfo?.inputPrice?.toString() ??
							customDefaultModelInfo.inputPrice?.toString() ??
							""
						}
						type="text"
						onInput={handleInputChange("customModelInfo", (e) => {
							const parsed = parseFloat((e.target as HTMLInputElement).value)
							return {
								...(apiConfiguration?.customModelInfo ?? customDefaultModelInfo),
								inputPrice: isNaN(parsed) ? customDefaultModelInfo.inputPrice : parsed,
							}
						})}
						placeholder={t("settings:placeholders.numbers.inputPrice")}
						className="w-full">
						<div className="flex items-center gap-1">
							<label className="block font-medium mb-1">
								{t("settings:providers.customModel.pricing.input.label")}
							</label>
							<StandardTooltip content={t("settings:providers.customModel.pricing.input.description")}>
								<i
									className="codicon codicon-info text-vscode-descriptionForeground"
									style={{ fontSize: "12px" }}
								/>
							</StandardTooltip>
						</div>
					</VSCodeTextField>
				</div>

				<div>
					<VSCodeTextField
						value={
							apiConfiguration?.customModelInfo?.outputPrice?.toString() ??
							customDefaultModelInfo.outputPrice?.toString() ??
							""
						}
						type="text"
						onInput={handleInputChange("customModelInfo", (e) => {
							const parsed = parseFloat((e.target as HTMLInputElement).value)
							return {
								...(apiConfiguration?.customModelInfo ?? customDefaultModelInfo),
								outputPrice: isNaN(parsed) ? customDefaultModelInfo.outputPrice : parsed,
							}
						})}
						placeholder={t("settings:placeholders.numbers.outputPrice")}
						className="w-full">
						<div className="flex items-center gap-1">
							<label className="block font-medium mb-1">
								{t("settings:providers.customModel.pricing.output.label")}
							</label>
							<StandardTooltip content={t("settings:providers.customModel.pricing.output.description")}>
								<i
									className="codicon codicon-info text-vscode-descriptionForeground"
									style={{ fontSize: "12px" }}
								/>
							</StandardTooltip>
						</div>
					</VSCodeTextField>
				</div>

				{apiConfiguration?.customModelInfo?.supportsPromptCache && (
					<>
						<div>
							<VSCodeTextField
								value={apiConfiguration?.customModelInfo?.cacheReadsPrice?.toString() ?? "0"}
								type="text"
								onInput={handleInputChange("customModelInfo", (e) => {
									const parsed = parseFloat((e.target as HTMLInputElement).value)
									return {
										...(apiConfiguration?.customModelInfo ?? customDefaultModelInfo),
										cacheReadsPrice: isNaN(parsed) ? 0 : parsed,
									}
								})}
								placeholder={t("settings:placeholders.numbers.inputPrice")}
								className="w-full">
								<div className="flex items-center gap-1">
									<span className="font-medium">
										{t("settings:providers.customModel.pricing.cacheReads.label")}
									</span>
									<StandardTooltip
										content={t("settings:providers.customModel.pricing.cacheReads.description")}>
										<i
											className="codicon codicon-info text-vscode-descriptionForeground"
											style={{ fontSize: "12px" }}
										/>
									</StandardTooltip>
								</div>
							</VSCodeTextField>
						</div>
						<div>
							<VSCodeTextField
								value={apiConfiguration?.customModelInfo?.cacheWritesPrice?.toString() ?? "0"}
								type="text"
								onInput={handleInputChange("customModelInfo", (e) => {
									const parsed = parseFloat((e.target as HTMLInputElement).value)
									return {
										...(apiConfiguration?.customModelInfo ?? customDefaultModelInfo),
										cacheWritesPrice: isNaN(parsed) ? 0 : parsed,
									}
								})}
								placeholder={t("settings:placeholders.numbers.cacheWritePrice")}
								className="w-full">
								<div className="flex items-center gap-1">
									<label className="block font-medium mb-1">
										{t("settings:providers.customModel.pricing.cacheWrites.label")}
									</label>
									<StandardTooltip
										content={t("settings:providers.customModel.pricing.cacheWrites.description")}>
										<i
											className="codicon codicon-info text-vscode-descriptionForeground"
											style={{ fontSize: "12px" }}
										/>
									</StandardTooltip>
								</div>
							</VSCodeTextField>
						</div>
					</>
				)}

				<Button
					variant="secondary"
					onClick={() => setApiConfigurationField("customModelInfo", customDefaultModelInfo)}>
					{t("settings:providers.customModel.resetDefaults")}
				</Button>
			</div>
		</>
	)
}
