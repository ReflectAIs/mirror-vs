import React, { useState, useEffect, useMemo, useCallback } from "react"
import { Trans } from "react-i18next"
import { Plus, Globe, Folder, Edit, Trash2, Settings, Search, Sparkles } from "lucide-react"

import type { SkillMetadata } from "@mirror-vs/types"

import { getAllModes } from "@shared/modes"

import { useAppTranslation } from "@/i18n/TranslationContext"
import { useExtensionState } from "@/context/ExtensionStateContext"
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	Button,
	Checkbox,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	StandardTooltip,
} from "@/components/ui"
import { vscode } from "@/utils/vscode"
import { buildDocLink } from "@/utils/docLinks"

import { SectionHeader } from "./SectionHeader"
import { CreateSkillDialog } from "./CreateSkillDialog"

export const SkillsSettings: React.FC = () => {
	const { t } = useAppTranslation()
	const { cwd, skills: rawSkills, customModes } = useExtensionState()
	const skills = useMemo(() => rawSkills ?? [], [rawSkills])

	const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
	const [skillToDelete, setSkillToDelete] = useState<SkillMetadata | null>(null)
	const [createDialogOpen, setCreateDialogOpen] = useState(false)
	const [searchQuery, setSearchQuery] = useState("")

	// Mode selection modal state
	const [modeDialogOpen, setModeDialogOpen] = useState(false)
	const [skillToEditModes, setSkillToEditModes] = useState<SkillMetadata | null>(null)
	const [selectedModes, setSelectedModes] = useState<string[]>([])
	const [isAnyMode, setIsAnyMode] = useState(true)

	// Check if we're in a workspace/project
	const hasWorkspace = Boolean(cwd)

	// Get available modes for the checkboxes (built-in + custom modes)
	const availableModes = useMemo(() => {
		return getAllModes(customModes).map((m) => ({ slug: m.slug, name: m.name }))
	}, [customModes])

	const handleRefresh = useCallback(() => {
		vscode.postMessage({ type: "requestSkills" })
	}, [])

	// Request skills when component mounts
	useEffect(() => {
		handleRefresh()
	}, [handleRefresh])

	const handleDeleteClick = useCallback((skill: SkillMetadata) => {
		setSkillToDelete(skill)
		setDeleteDialogOpen(true)
	}, [])

	const handleDeleteConfirm = useCallback(() => {
		if (skillToDelete) {
			vscode.postMessage({
				type: "deleteSkill",
				skillName: skillToDelete.name,
				source: skillToDelete.source,
				skillModeSlugs: skillToDelete.modeSlugs,
			})
			setDeleteDialogOpen(false)
			setSkillToDelete(null)
		}
	}, [skillToDelete])

	const handleDeleteCancel = useCallback(() => {
		setDeleteDialogOpen(false)
		setSkillToDelete(null)
	}, [])

	const handleEditClick = useCallback((skill: SkillMetadata) => {
		vscode.postMessage({
			type: "openSkillFile",
			skillName: skill.name,
			source: skill.source,
			skillModeSlugs: skill.modeSlugs,
		})
	}, [])

	// Open mode selection modal
	const handleOpenModeDialog = useCallback((skill: SkillMetadata) => {
		setSkillToEditModes(skill)
		// Initialize state from skill's current modeSlugs
		const hasModeSlugs = skill.modeSlugs && skill.modeSlugs.length > 0
		setIsAnyMode(!hasModeSlugs)
		setSelectedModes(hasModeSlugs ? [...skill.modeSlugs!] : [])
		setModeDialogOpen(true)
	}, [])

	// Handle "Any mode" toggle - mutually exclusive with specific modes
	const handleAnyModeToggle = useCallback((checked: boolean) => {
		if (checked) {
			setIsAnyMode(true)
			setSelectedModes([]) // Clear specific modes when "Any mode" is selected
		} else {
			setIsAnyMode(false)
		}
	}, [])

	// Handle specific mode toggle - unchecks "Any mode" when a specific mode is selected
	const handleModeToggle = useCallback((modeSlug: string, checked: boolean) => {
		if (checked) {
			setIsAnyMode(false) // Uncheck "Any mode" when selecting a specific mode
			setSelectedModes((prev) => [...prev, modeSlug])
		} else {
			setSelectedModes((prev) => {
				const newModes = prev.filter((m) => m !== modeSlug)
				// If no modes selected, default back to "Any mode"
				if (newModes.length === 0) {
					setIsAnyMode(true)
				}
				return newModes
			})
		}
	}, [])

	// Save mode changes
	const handleSaveModes = useCallback(() => {
		if (skillToEditModes) {
			const newModeSlugs = isAnyMode ? undefined : selectedModes.length > 0 ? selectedModes : undefined
			vscode.postMessage({
				type: "updateSkillModes",
				skillName: skillToEditModes.name,
				source: skillToEditModes.source,
				newSkillModeSlugs: newModeSlugs,
			})
			setModeDialogOpen(false)
			setSkillToEditModes(null)
		}
	}, [skillToEditModes, isAnyMode, selectedModes])

	const handleCloseModeDialog = useCallback(() => {
		setModeDialogOpen(false)
		setSkillToEditModes(null)
	}, [])

	// No-op callback - the backend sends updated skills list via ExtensionStateContext
	const handleSkillCreated = useCallback(() => {}, [])

	const handleToggleSkill = useCallback((skill: SkillMetadata) => {
		vscode.postMessage({
			type: "toggleSkill",
			skillName: skill.name,
			bool: Boolean(skill.disabled),
		})
	}, [])

	// Group & filter skills by source
	const filteredSkills = useMemo(() => {
		const q = searchQuery.trim().toLowerCase()
		if (!q) return skills
		return skills.filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
	}, [skills, searchQuery])

	const projectSkills = useMemo(() => filteredSkills.filter((skill) => skill.source === "project"), [filteredSkills])
	const globalSkills = useMemo(() => filteredSkills.filter((skill) => skill.source === "global"), [filteredSkills])

	// Render a single skill item
	const renderSkillItem = useCallback(
		(skill: SkillMetadata) => {
			const isDisabled = Boolean(skill.disabled)
			const modeCount = skill.modeSlugs?.length ?? 0
			return (
				<div
					key={`${skill.source}-${skill.name}-${skill.modeSlugs?.join(",") || "any"}`}
					data-testid={`skill-item-${skill.name}`}
					className={`group rounded-xl border border-white/[0.08] bg-white/[0.02] hover:border-white/[0.14] hover:bg-white/[0.04] px-3 py-2.5 transition-all duration-150 ${
						isDisabled ? "opacity-65" : ""
					}`}>
					<div className="flex items-start justify-between gap-3">
						<div className="flex items-start gap-2.5 flex-1 min-w-0">
							<div className="pt-0.5 shrink-0">
								<Checkbox
									checked={!isDisabled}
									onCheckedChange={() => handleToggleSkill(skill)}
									aria-label={`${isDisabled ? "Enable" : "Disable"} ${skill.name}`}
									data-testid={`skill-toggle-${skill.name}`}
								/>
							</div>

							<div className="flex-1 min-w-0">
								{/* Skill name + badges */}
								<div className="flex items-center gap-1.5 flex-wrap">
									<span className="font-medium text-[13px] text-vscode-foreground truncate">
										{skill.name}
									</span>
									{skill.predefined && (
										<span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-white/[0.06] text-vscode-descriptionForeground border border-white/[0.06]">
											<Sparkles className="size-2.5" />
											Built-in
										</span>
									)}
									<span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/[0.04] text-vscode-descriptionForeground/80 border border-white/[0.06]">
										{modeCount > 0 ? `${modeCount} mode${modeCount > 1 ? "s" : ""}` : "Any mode"}
									</span>
									{isDisabled && (
										<span className="px-1.5 py-0.5 rounded-full text-[10px] bg-white/[0.04] text-vscode-descriptionForeground/60">
											Disabled
										</span>
									)}
								</div>

								{/* Skill description */}
								{skill.description && (
									<div className="text-xs text-vscode-descriptionForeground/85 mt-1 line-clamp-2 leading-relaxed">
										{skill.description}
									</div>
								)}
							</div>
						</div>

						{/* Actions */}
						<div className="flex items-center gap-0.5 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity">
							{/* Mode settings button (gear icon) */}
							<StandardTooltip content={t("settings:skills.configureModes")}>
								<Button variant="ghost" size="icon" onClick={() => handleOpenModeDialog(skill)}>
									<Settings className="size-3.5" />
								</Button>
							</StandardTooltip>

							<StandardTooltip content={t("settings:skills.editSkill")}>
								<Button variant="ghost" size="icon" onClick={() => handleEditClick(skill)}>
									<Edit className="size-3.5" />
								</Button>
							</StandardTooltip>

							<StandardTooltip content={t("settings:skills.deleteSkill")}>
								<Button variant="ghost" size="icon" onClick={() => handleDeleteClick(skill)}>
									<Trash2 className="size-3.5 text-destructive" />
								</Button>
							</StandardTooltip>
						</div>
					</div>
				</div>
			)
		},
		[t, handleToggleSkill, handleOpenModeDialog, handleEditClick, handleDeleteClick],
	)

	return (
		<div className="flex flex-col h-full overflow-hidden">
			{/* Fixed Header */}
			<div className="flex-shrink-0">
				<SectionHeader>{t("settings:sections.skills")}</SectionHeader>
				<div className="flex flex-col gap-2 px-5 py-2">
					<p className="text-vscode-descriptionForeground text-sm m-0">
						<Trans
							i18nKey="settings:skills.description"
							components={{
								DocsLink: (
									<a
										href={buildDocLink("features/skills", "skills_settings")}
										target="_blank"
										rel="noopener noreferrer"
										className="text-vscode-textLink-foreground hover:underline">
										Docs
									</a>
								),
							}}
						/>
					</p>

					{/* Search & Add Skill row */}
					<div className="flex items-center gap-2">
						<div className="relative flex-1">
							<Search className="size-3.5 text-vscode-descriptionForeground/60 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
							<input
								type="text"
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
								placeholder="Filter skills..."
								className="w-full h-7 pl-8 pr-2.5 text-xs rounded-lg bg-white/[0.03] text-vscode-input-foreground border border-white/[0.08] focus:outline-none focus:border-white/[0.2]"
							/>
						</div>
						<Button
							variant="secondary"
							className="h-7 px-3 text-xs rounded-lg shrink-0"
							onClick={() => setCreateDialogOpen(true)}>
							<Plus className="size-3.5" />
							{t("settings:skills.addSkill")}
						</Button>
					</div>
				</div>
			</div>

			{/* Scrollable List Area */}
			<div className="flex-1 overflow-y-auto px-4 py-2 min-h-0">
				<div className="flex flex-col gap-1">
					{/* Project Skills Section - Only show if in a workspace */}
					{hasWorkspace && (
						<>
							<div className="flex items-center gap-2 px-2 py-2 mt-2 cursor-default">
								<Folder className="size-4 shrink-0" />
								<span className="font-medium text-lg">{t("settings:skills.workspaceSkills")}</span>
							</div>
							{projectSkills.length > 0 ? (
								projectSkills.map(renderSkillItem)
							) : (
								<div className="px-2 pb-4 text-sm text-vscode-descriptionForeground cursor-default">
									{t("settings:skills.noWorkspaceSkills")}
								</div>
							)}
						</>
					)}

					{/* Global Skills Section */}
					<div className="flex items-center gap-2 px-2 py-2 mt-2 cursor-default">
						<Globe className="size-4 shrink-0" />
						<span className="font-medium text-lg">{t("settings:skills.globalSkills")}</span>
					</div>
					{globalSkills.length > 0 ? (
						globalSkills.map(renderSkillItem)
					) : (
						<div className="px-2 pb-4 text-sm text-vscode-descriptionForeground cursor-default">
							{t("settings:skills.noGlobalSkills")}
						</div>
					)}
				</div>
			</div>

			{/* Delete Confirmation Dialog */}
			<AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("settings:skills.deleteDialog.title")}</AlertDialogTitle>
						<AlertDialogDescription>
							{t("settings:skills.deleteDialog.description", { name: skillToDelete?.name })}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel onClick={handleDeleteCancel}>
							{t("settings:skills.deleteDialog.cancel")}
						</AlertDialogCancel>
						<AlertDialogAction onClick={handleDeleteConfirm}>
							{t("settings:skills.deleteDialog.confirm")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			{/* Create Skill Dialog */}
			<CreateSkillDialog
				open={createDialogOpen}
				onOpenChange={setCreateDialogOpen}
				onSkillCreated={handleSkillCreated}
				hasWorkspace={hasWorkspace}
			/>

			{/* Mode Selection Dialog */}
			<Dialog open={modeDialogOpen} onOpenChange={setModeDialogOpen}>
				<DialogContent className="max-w-md">
					<DialogHeader>
						<DialogTitle>{t("settings:skills.modeDialog.title")}</DialogTitle>
						<DialogDescription></DialogDescription>
					</DialogHeader>

					<div className="flex flex-col gap-1">
						{/* Intro text */}
						<p className="text-vscode-descriptionForeground">{t("settings:skills.modeDialog.intro")}</p>

						{/* Any mode option */}
						<div className="flex items-center gap-3 px-1 rounded-lg hover:bg-vscode-list-hoverBackground">
							<Checkbox
								id="mode-any"
								checked={isAnyMode}
								onCheckedChange={(checked) => handleAnyModeToggle(checked === true)}
							/>
							<label htmlFor="mode-any" className="flex-1 cursor-pointer font-medium">
								{t("settings:skills.modeDialog.anyMode")}
							</label>
						</div>

						{/* Separator */}
						<div className="h-px bg-vscode-widget-border" />

						{/* Individual mode checkboxes */}
						<div className="flex flex-col max-h-60 overflow-y-auto">
							{availableModes.map((mode) => (
								<div
									key={mode.slug}
									className="flex items-center gap-3 p-1 rounded-lg hover:bg-vscode-list-hoverBackground">
									<Checkbox
										id={`mode-${mode.slug}`}
										checked={selectedModes.includes(mode.slug)}
										onCheckedChange={(checked) => handleModeToggle(mode.slug, checked === true)}
									/>
									<label htmlFor={`mode-${mode.slug}`} className="flex-1 cursor-pointer">
										{mode.name}
									</label>
								</div>
							))}
						</div>
					</div>

					<DialogFooter>
						<Button variant="secondary" onClick={handleCloseModeDialog}>
							{t("settings:skills.modeDialog.cancel")}
						</Button>
						<Button onClick={handleSaveModes}>{t("settings:skills.modeDialog.save")}</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	)
}
