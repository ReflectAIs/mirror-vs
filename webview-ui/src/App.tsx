import React, { useCallback, useEffect, useRef, useState } from "react"
import { useEvent } from "react-use"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"

import { type ExtensionMessage } from "@mirror-vs/types"

import TranslationProvider from "@/i18n/TranslationContext"
import { vscode } from "@/utils/vscode"
import { initializeSourceMaps, exposeSourceMapsForDebugging } from "@/utils/sourceMapInitializer"
import { ExtensionStateContextProvider, useExtensionState } from "@/context/ExtensionStateContext"
import { useShortcutKeys } from "./hooks/useShortcutKeys"
import ChatView, { ChatViewRef } from "./components/chat/ChatView"
import HistoryView from "./components/history/HistoryView"
import SettingsView, { SettingsViewRef } from "./components/settings/SettingsView"
import WelcomeView from "./components/welcome/WelcomeViewProvider"
import BrainView from "./components/brain/BrainView"
import AnalyticsView from "./components/analytics/AnalyticsView"
import { CheckpointRestoreDialog } from "./components/chat/CheckpointRestoreDialog"
import { DeleteMessageDialog, EditMessageDialog } from "./components/chat/MessageModificationConfirmationDialog"
import ErrorBoundary from "./components/ErrorBoundary"
import { useAddNonInteractiveClickListener } from "./components/ui/hooks/useNonInteractiveClick"
import { TooltipProvider } from "./components/ui/tooltip"
import { STANDARD_TOOLTIP_DELAY } from "./components/ui/standard-tooltip"

type Tab = "settings" | "history" | "chat" | "brain" | "analytics"

interface DeleteMessageDialogState {
	isOpen: boolean
	messageTs: number
	hasCheckpoint: boolean
}

interface EditMessageDialogState {
	isOpen: boolean
	messageTs: number
	text: string
	hasCheckpoint: boolean
	images?: string[]
}

// Memoize dialog components to prevent unnecessary re-renders
const MemoizedDeleteMessageDialog = React.memo(DeleteMessageDialog)
const MemoizedEditMessageDialog = React.memo(EditMessageDialog)
const MemoizedCheckpointRestoreDialog = React.memo(CheckpointRestoreDialog)
const tabsByMessageAction: Partial<Record<NonNullable<ExtensionMessage["action"]>, Tab>> = {
	chatButtonClicked: "chat",
	settingsButtonClicked: "settings",
	historyButtonClicked: "history",
}

const App = () => {
	const { didHydrateState, showWelcome, shouldShowAnnouncement, renderContext, activeTabId } = useExtensionState()

	// Webview-level keyboard shortcuts (Cmd/Ctrl+N, Cmd/Ctrl+W)
	useShortcutKeys(activeTabId ?? "")

	const [showAnnouncement, setShowAnnouncement] = useState(false)
	const [tab, setTab] = useState<Tab>(renderContext === "settings" ? "settings" : "chat")

	useEffect(() => {
		if (renderContext === "settings") {
			setTab("settings")
		}
	}, [renderContext])

	const [deleteMessageDialogState, setDeleteMessageDialogState] = useState<DeleteMessageDialogState>({
		isOpen: false,
		messageTs: 0,
		hasCheckpoint: false,
	})

	const [editMessageDialogState, setEditMessageDialogState] = useState<EditMessageDialogState>({
		isOpen: false,
		messageTs: 0,
		text: "",
		hasCheckpoint: false,
		images: [],
	})

	const settingsRef = useRef<SettingsViewRef>(null)
	const chatViewRef = useRef<ChatViewRef>(null)

	const switchTab = useCallback((newTab: Tab) => {
		setCurrentSection(undefined)

		if (settingsRef.current?.checkUnsaveChanges) {
			settingsRef.current.checkUnsaveChanges(() => setTab(newTab))
		} else {
			setTab(newTab)
		}
	}, [])

	const handleDoneToChat = useCallback(() => {
		if (renderContext === "settings") {
			vscode.postMessage({ type: "closePanel" })
		} else {
			switchTab("chat")
		}
	}, [renderContext, switchTab])

	const [currentSection, setCurrentSection] = useState<string | undefined>(undefined)

	const onMessage = useCallback(
		(e: MessageEvent) => {
			const message: ExtensionMessage = e.data

			if (message.type === "action" && message.action) {
				// Handle switchTab action with tab parameter
				if (message.action === "switchTab" && message.tab) {
					const targetTab = message.tab as Tab
					switchTab(targetTab)
					// Extract targetSection from values if provided
					const targetSection = message.values?.section as string | undefined
					setCurrentSection(targetSection)
				} else {
					// Handle other actions using the mapping
					const newTab = tabsByMessageAction[message.action]
					const section = message.values?.section as string | undefined

					if (newTab) {
						switchTab(newTab)
						setCurrentSection(section)
					}
				}
			}

			if (message.type === "showDeleteMessageDialog" && message.messageTs) {
				setDeleteMessageDialogState({
					isOpen: true,
					messageTs: message.messageTs,
					hasCheckpoint: message.hasCheckpoint || false,
				})
			}

			if (message.type === "showEditMessageDialog" && message.messageTs && message.text) {
				setEditMessageDialogState({
					isOpen: true,
					messageTs: message.messageTs,
					text: message.text,
					hasCheckpoint: message.hasCheckpoint || false,
					images: message.images || [],
				})
			}

			if (message.type === "acceptInput") {
				chatViewRef.current?.acceptInput()
			}
		},
		[switchTab],
	)

	useEvent("message", onMessage)

	useEffect(() => {
		if (shouldShowAnnouncement && tab === "chat") {
			setShowAnnouncement(true)
			vscode.postMessage({ type: "didShowAnnouncement" })
		}
	}, [shouldShowAnnouncement, tab])

	// Tell the extension that we are ready to receive messages.
	useEffect(() => vscode.postMessage({ type: "webviewDidLaunch" }), [])

	// Initialize source map support for better error reporting
	useEffect(() => {
		// Initialize source maps for better error reporting in production
		initializeSourceMaps()

		// Expose source map debugging utilities in production
		if (process.env.NODE_ENV === "production") {
			exposeSourceMapsForDebugging()
		}

		// Log initialization for debugging
		console.debug("App initialized with source map support")
	}, [])

	// Focus the WebView when non-interactive content is clicked (only in editor/tab mode)
	useAddNonInteractiveClickListener(
		useCallback(() => {
			// Only send focus request if we're in editor (tab) mode, not sidebar
			if (renderContext === "editor") {
				vscode.postMessage({ type: "focusPanelRequest" })
			}
		}, [renderContext]),
	)

	const [hydrationTimeout, setHydrationTimeout] = useState(false)

	useEffect(() => {
		if (didHydrateState) {
			setHydrationTimeout(false)
			return
		}

		const timer = setTimeout(() => {
			setHydrationTimeout(true)
			// Auto-retry webviewDidLaunch in case the initial launch message was dropped
			vscode.postMessage({ type: "webviewDidLaunch" })
		}, 2500)

		return () => clearTimeout(timer)
	}, [didHydrateState])

	// Force a compositor repaint and state re-hydration when waking from screen saver / sleep
	useEffect(() => {
		let raf1 = 0
		let raf2 = 0
		const handleWakeOrVisible = () => {
			if (document.visibilityState && document.visibilityState !== "visible") {
				return
			}
			if (!didHydrateState) {
				vscode.postMessage({ type: "webviewDidLaunch" })
			}
			cancelAnimationFrame(raf1)
			cancelAnimationFrame(raf2)
			raf1 = requestAnimationFrame(() => {
				document.documentElement.style.transform = "translateZ(0)"
				raf2 = requestAnimationFrame(() => {
					document.documentElement.style.transform = ""
					window.dispatchEvent(new Event("resize"))
				})
			})
		}

		window.addEventListener("focus", handleWakeOrVisible)
		window.addEventListener("pageshow", handleWakeOrVisible)
		document.addEventListener("visibilitychange", handleWakeOrVisible)
		return () => {
			cancelAnimationFrame(raf1)
			cancelAnimationFrame(raf2)
			window.removeEventListener("focus", handleWakeOrVisible)
			window.removeEventListener("pageshow", handleWakeOrVisible)
			document.removeEventListener("visibilitychange", handleWakeOrVisible)
		}
	}, [didHydrateState])

	if (!didHydrateState) {
		return (
			<div className="flex flex-col items-center justify-center h-screen p-4 text-center select-none bg-[var(--vscode-editor-background)] text-[var(--vscode-foreground)]">
				<div className="codicon codicon-loading codicon-modifier-spin text-2xl mb-3 text-[var(--vscode-progressBar-background)]" />
				<p className="text-sm font-medium mb-1">Connecting to Mirror VS...</p>
				<p className="text-xs text-[var(--vscode-descriptionForeground)] mb-4">
					{hydrationTimeout
						? "Initializing workspace state is taking longer than expected. You can retry or reload."
						: "Initializing workspace state..."}
				</p>
				{hydrationTimeout && (
					<div className="flex gap-2">
						<button
							type="button"
							onClick={() => vscode.postMessage({ type: "webviewDidLaunch" })}
							className="px-3 py-1.5 text-xs rounded bg-[var(--vscode-button-background)] text-[var(--vscode-button-foreground)] hover:bg-[var(--vscode-button-hoverBackground)] cursor-pointer">
							Retry Connection
						</button>
						<button
							type="button"
							onClick={() => vscode.postMessage({ type: "reloadWebview" })}
							className="px-3 py-1.5 text-xs rounded bg-[var(--vscode-button-secondaryBackground)] text-[var(--vscode-button-secondaryForeground)] hover:bg-[var(--vscode-button-secondaryHoverBackground)] cursor-pointer">
							Reload Webview
						</button>
					</div>
				)}
			</div>
		)
	}

	// In dedicated settings window mode, render only the settings page
	if (renderContext === "settings") {
		return <SettingsView ref={settingsRef} onDone={handleDoneToChat} targetSection={currentSection} />
	}

	// Do not conditionally load ChatView, it's expensive and there's state we
	// don't want to lose (user input, disableInput, askResponse promise, etc.)
	return showWelcome ? (
		<WelcomeView />
	) : (
		<>
			{tab === "history" && <HistoryView onDone={handleDoneToChat} />}
			{tab === "brain" && <BrainView onDone={handleDoneToChat} />}
			{tab === "analytics" && <AnalyticsView onDone={handleDoneToChat} />}
			{tab === "settings" && (
				<SettingsView ref={settingsRef} onDone={handleDoneToChat} targetSection={currentSection} />
			)}
			<ChatView
				ref={chatViewRef}
				isHidden={tab !== "chat"}
				showAnnouncement={showAnnouncement}
				hideAnnouncement={() => setShowAnnouncement(false)}
			/>
			{deleteMessageDialogState.hasCheckpoint ? (
				<MemoizedCheckpointRestoreDialog
					open={deleteMessageDialogState.isOpen}
					type="delete"
					hasCheckpoint={deleteMessageDialogState.hasCheckpoint}
					onOpenChange={(open: boolean) => setDeleteMessageDialogState((prev) => ({ ...prev, isOpen: open }))}
					onConfirm={(restoreCheckpoint: boolean) => {
						vscode.postMessage({
							type: "deleteMessageConfirm",
							messageTs: deleteMessageDialogState.messageTs,
							restoreCheckpoint,
						})
						setDeleteMessageDialogState((prev) => ({ ...prev, isOpen: false }))
					}}
				/>
			) : (
				<MemoizedDeleteMessageDialog
					open={deleteMessageDialogState.isOpen}
					onOpenChange={(open: boolean) => setDeleteMessageDialogState((prev) => ({ ...prev, isOpen: open }))}
					onConfirm={() => {
						vscode.postMessage({
							type: "deleteMessageConfirm",
							messageTs: deleteMessageDialogState.messageTs,
						})
						setDeleteMessageDialogState((prev) => ({ ...prev, isOpen: false }))
					}}
				/>
			)}
			{editMessageDialogState.hasCheckpoint ? (
				<MemoizedCheckpointRestoreDialog
					open={editMessageDialogState.isOpen}
					type="edit"
					hasCheckpoint={editMessageDialogState.hasCheckpoint}
					onOpenChange={(open: boolean) => setEditMessageDialogState((prev) => ({ ...prev, isOpen: open }))}
					onConfirm={(restoreCheckpoint: boolean) => {
						vscode.postMessage({
							type: "editMessageConfirm",
							messageTs: editMessageDialogState.messageTs,
							text: editMessageDialogState.text,
							restoreCheckpoint,
							images: editMessageDialogState.images,
						})
						setEditMessageDialogState((prev) => ({ ...prev, isOpen: false }))
					}}
				/>
			) : (
				<MemoizedEditMessageDialog
					open={editMessageDialogState.isOpen}
					onOpenChange={(open: boolean) => setEditMessageDialogState((prev) => ({ ...prev, isOpen: open }))}
					onConfirm={() => {
						vscode.postMessage({
							type: "editMessageConfirm",
							messageTs: editMessageDialogState.messageTs,
							text: editMessageDialogState.text,
							images: editMessageDialogState.images,
						})
						setEditMessageDialogState((prev) => ({ ...prev, isOpen: false }))
					}}
				/>
			)}
		</>
	)
}

const queryClient = new QueryClient()

const AppWithProviders = () => (
	<ErrorBoundary>
		<ExtensionStateContextProvider>
			<TranslationProvider>
				<QueryClientProvider client={queryClient}>
					<TooltipProvider delayDuration={STANDARD_TOOLTIP_DELAY}>
						<App />
					</TooltipProvider>
				</QueryClientProvider>
			</TranslationProvider>
		</ExtensionStateContextProvider>
	</ErrorBoundary>
)

export default AppWithProviders
