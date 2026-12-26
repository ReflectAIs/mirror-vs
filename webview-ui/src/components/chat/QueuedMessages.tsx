import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { QueuedMessage } from "@mirror-vs/types"

import { Button } from "@src/components/ui"

import Thumbnails from "../common/Thumbnails"

import { Mention } from "./Mention"

interface QueuedMessagesProps {
	queue: QueuedMessage[]
	onRemove: (index: number) => void
	onUpdate: (index: number, newText: string) => void
	onForceSend?: (index: number) => void
}

export const QueuedMessages = ({ queue, onRemove, onUpdate, onForceSend }: QueuedMessagesProps) => {
	const { t } = useTranslation("chat")
	const [editingStates, setEditingStates] = useState<
		Record<string, { isEditing: boolean; value: string; originalText?: string }>
	>({})
	const activeTextareaRef = useRef<HTMLTextAreaElement | null>(null)
	const focusedIdRef = useRef<string | null>(null)

	// If an optimistic item is replaced by a backend queue item (new id, matching originalText)
	// while the user is actively editing it, migrate the edit state so focus is preserved.
	useEffect(() => {
		setEditingStates((prev) => {
			let changed = false
			const next = { ...prev }
			for (const [oldId, state] of Object.entries(prev)) {
				if (!state.isEditing) continue
				if (queue.some((m) => m.id === oldId)) continue
				const match = queue.find((m) => m.text === (state.originalText ?? state.value))
				if (match && !next[match.id]?.isEditing) {
					next[match.id] = { ...state }
					delete next[oldId]
					if (focusedIdRef.current === oldId) {
						focusedIdRef.current = match.id
					}
					changed = true
				}
			}
			return changed ? next : prev
		})
	}, [queue])

	if (queue.length === 0) {
		return null
	}

	const getEditState = (messageId: string, currentText: string) => {
		return editingStates[messageId] || { isEditing: false, value: currentText }
	}

	const setEditState = (messageId: string, isEditing: boolean, value?: string, originalText?: string) => {
		setEditingStates((prev) => ({
			...prev,
			[messageId]: {
				isEditing,
				value: value ?? prev[messageId]?.value ?? "",
				originalText: originalText ?? prev[messageId]?.originalText,
			},
		}))
	}

	const handleSaveEdit = (index: number, messageId: string, newValue: string) => {
		onUpdate(index, newValue)
		setEditState(messageId, false)
	}

	return (
		<div className="px-3 py-1" data-testid="queued-messages">
			<div className="text-vscode-descriptionForeground/75 text-[11px] font-medium mb-1">
				{t("queuedMessages.title")}
			</div>
			<div className="flex flex-col gap-1 max-h-[120px] overflow-y-auto pr-1">
				{queue.map((message, index) => {
					const editState = getEditState(message.id, message.text)

					return (
						<div
							key={message.id}
							className="bg-white/[0.03] border border-white/[0.08] rounded-lg px-2.5 py-1 overflow-hidden whitespace-pre-wrap flex-shrink-0">
							<div className="flex justify-between">
								<div className="flex-grow px-2 py-1 wrap-anywhere">
									{editState.isEditing ? (
										<textarea
											ref={(textarea) => {
												activeTextareaRef.current = textarea
												if (textarea && focusedIdRef.current !== message.id) {
													focusedIdRef.current = message.id
													textarea.focus()
													textarea.setSelectionRange(
														textarea.value.length,
														textarea.value.length,
													)
												}
											}}
											value={editState.value}
											onChange={(e) => setEditState(message.id, true, e.target.value)}
											onBlur={(e) => {
												// Do not cancel editing if the textarea is unmounting due to an
												// optimistic-to-backend ID swap; useEffect will migrate edit state.
												if (!e.currentTarget.isConnected) return
												focusedIdRef.current = null
												handleSaveEdit(index, message.id, editState.value)
											}}
											onKeyDown={(e) => {
												if (e.key === "Enter" && !e.shiftKey) {
													e.preventDefault()
													focusedIdRef.current = null
													handleSaveEdit(index, message.id, editState.value)
												}
												if (e.key === "Escape") {
													focusedIdRef.current = null
													setEditState(message.id, false, message.text)
												}
											}}
											className="w-full bg-vscode-input-background text-vscode-input-foreground border border-vscode-input-border rounded px-2 py-1 resize-none focus:outline-0 focus:ring-1 focus:ring-vscode-focusBorder"
											placeholder={t("chat:editMessage.placeholder")}
											rows={Math.min(editState.value.split("\n").length, 10)}
										/>
									) : (
										<div
											onClick={() => setEditState(message.id, true, message.text, message.text)}
											className="cursor-pointer hover:bg-vscode-list-hoverBackground px-1 py-0.5 -mx-1 -my-0.5 rounded transition-colors"
											title={t("chat:queuedMessages.clickToEdit")}>
											<Mention text={message.text} withShadow />
										</div>
									)}
								</div>
								<div className="flex gap-1">
									<Button
										variant="ghost"
										size="icon"
										className="shrink-0 hover:text-vscode-gitDecoration-addedResource"
										title={t("chat:queuedMessages.forceSend")}
										onClick={(e) => {
											e.stopPropagation()
											onForceSend?.(index)
										}}>
										<span className="codicon codicon-send" />
									</Button>
									<Button
										variant="ghost"
										size="icon"
										className="shrink-0"
										onClick={(e) => {
											e.stopPropagation()
											onRemove(index)
										}}>
										<span className="codicon codicon-trash" />
									</Button>
								</div>
							</div>
							{message.images && message.images.length > 0 && (
								<Thumbnails images={message.images} style={{ marginTop: "8px" }} />
							)}
						</div>
					)
				})}
			</div>
		</div>
	)
}
