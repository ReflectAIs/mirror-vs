import { useEffect, useRef } from "react"

const COMPOSER_FOCUS_INTENT_EVENT = "mirror-vs:composer-focus-intent"

/** Marks a direct, intentional composer action (for example choosing a mention). */
export function markComposerFocusIntent() {
	if (typeof window !== "undefined") window.dispatchEvent(new Event(COMPOSER_FOCUS_INTENT_EVENT))
}

/** Tracks explicit user intent to keep the chat composer focused. */
export function useComposerFocusIntent(inputRef: { current: HTMLTextAreaElement | null }) {
	const focusIntentRef = useRef(false)
	const tabFocusPendingRef = useRef(false)

	useEffect(() => {
		const handlePointerDown = (event: PointerEvent) => {
			focusIntentRef.current = !!inputRef.current?.contains(event.target as Node)
			tabFocusPendingRef.current = false
		}

		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Tab") tabFocusPendingRef.current = true
		}

		const handleFocusIn = (event: FocusEvent) => {
			if (event.target === inputRef.current) {
				if (tabFocusPendingRef.current) focusIntentRef.current = true
				tabFocusPendingRef.current = false
			} else {
				focusIntentRef.current = false
			}
		}

		const handleWindowBlur = () => {
			focusIntentRef.current = false
			tabFocusPendingRef.current = false
		}

		const handleExplicitComposerAction = () => {
			focusIntentRef.current = true
		}

		document.addEventListener("pointerdown", handlePointerDown, true)
		document.addEventListener("keydown", handleKeyDown, true)
		document.addEventListener("focusin", handleFocusIn, true)
		window.addEventListener("blur", handleWindowBlur)
		window.addEventListener(COMPOSER_FOCUS_INTENT_EVENT, handleExplicitComposerAction)

		return () => {
			document.removeEventListener("pointerdown", handlePointerDown, true)
			document.removeEventListener("keydown", handleKeyDown, true)
			document.removeEventListener("focusin", handleFocusIn, true)
			window.removeEventListener("blur", handleWindowBlur)
			window.removeEventListener(COMPOSER_FOCUS_INTENT_EVENT, handleExplicitComposerAction)
		}
	}, [inputRef])

	return focusIntentRef
}
