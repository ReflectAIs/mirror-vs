/**
 * Tail spacer geometry for the chat transcript.
 *
 * A scroller can only move as far as its content is tall. When the newest turn
 * is shorter than the viewport, the latest user prompt can never reach the top
 * of the viewport: the scroll dead-ends while the prompt is still halfway down
 * the screen. The footer spacer rendered below the last row supplies that
 * missing height.
 *
 * The spacer grows on demand — only while the user keeps scrolling down at the
 * very end of the transcript — so an idle chat never shows a blank gap. Growth
 * is capped at one viewport (more space than that cannot help, because the
 * prompt is at most one viewport below the top) and at the distance the prompt
 * actually still has to travel.
 */

export interface TailGrowthInput {
	/** Distance in px the newest prompt still sits below the viewport top. */
	deficit: number
	/** Current footer spacer height in px. */
	footerHeight: number
	/** Visible height of the scroll container in px. */
	viewportHeight: number
	/** Wheel delta that requested the growth in px. */
	deltaY: number
}

/** Smallest useful step so slow trackpad wheels still make progress. */
export const MIN_TAIL_GROWTH_PX = 64

const MIN_FOOTER_PX = 16
const DONE_TOLERANCE_PX = 2

/**
 * Returns the footer height to use after the user tried to scroll past the end.
 * Only ever grows, and never past what the prompt needs or one viewport.
 */
export function nextTailFooterHeight({ deficit, footerHeight, viewportHeight, deltaY }: TailGrowthInput): number {
	if (deficit <= DONE_TOLERANCE_PX) return footerHeight
	if (viewportHeight <= 0) return footerHeight

	const step = Math.max(MIN_TAIL_GROWTH_PX, Math.ceil(deltaY))
	const grown = footerHeight + Math.min(step, Math.ceil(deficit))
	return Math.max(MIN_FOOTER_PX, Math.min(Math.ceil(viewportHeight), grown))
}

/** True when the prompt can still not be scrolled to the top of the viewport. */
export function needsTailGrowth(deficit: number): boolean {
	return deficit > DONE_TOLERANCE_PX
}
