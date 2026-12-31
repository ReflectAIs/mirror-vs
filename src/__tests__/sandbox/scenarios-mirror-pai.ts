/**
 * Real-repo sandbox scenario modeled directly on the mirror_pai office marquee task
 * (temp/mirror_task_dec-30-2026_9-50-25-pm.md).
 *
 * Loads real files read-only from /Users/apple/Documents/GitHub/mirror_pai into an
 * isolated temp sandbox directory so the real repo is never touched.
 */
import fs from "fs"
import path from "path"
import type { TestScenario } from "./scenarios"

const MIRROR_PAI_ROOT = "/Users/apple/Documents/GitHub/mirror_pai"

function readIfExists(relPath: string): string | undefined {
	try {
		return fs.readFileSync(path.join(MIRROR_PAI_ROOT, relPath), "utf8")
	} catch {
		return undefined
	}
}

export function loadMirrorPaiMarqueeFiles(): Record<string, string> {
	const files: Record<string, string> = {}
	const wanted = [
		"package.json",
		"web/package.json",
		"web/tsconfig.json",
		"web/src/index.css",
		"web/src/components/OfficeViewModal.tsx",
		"web/src/components/officePixelArt.ts",
		"web/src/components/TruncatedText.tsx",
	]
	for (const rel of wanted) {
		const content = readIfExists(rel)
		if (content !== undefined) files[rel] = content
	}
	// Include a vendored skill script to confirm Export & Route Map excludes skills/**
	files["server/skills/cloudflare-security-audit/delegate/omp-source.py"] =
		"def use_audit_roots():\n    return []\ndef _parts():\n    return []\n"
	return files
}

export const MIRROR_PAI_SCENARIOS: TestScenario[] = [
	{
		name: "mirror_pai_office_marquee",
		description:
			"Real mirror_pai task: turn the overflowing office neon board title into a marquee/carousel when the project name is long (hideFileContents)",
		tags: ["mirror-pai", "real-repo"],
		expectedMaxTurns: 10,
		hideFileContents: true,
		userPrompt:
			"The board where we display project name in office, text overflows if name is big, so make it a carousal if title is big",
		files: loadMirrorPaiMarqueeFiles(),
		verifyFn: (files) => {
			const modal = files["web/src/components/OfficeViewModal.tsx"] || ""
			const css = files["web/src/index.css"] || ""
			const allWeb = Object.entries(files)
				.filter(([p]) => p.startsWith("web/src/"))
				.map(([, c]) => c)
				.join("\n")

			// Must have removed the hard 12-char truncation slice on the neon sign (or replaced it with a marquee)
			const hasMarquee =
				/marquee|carousel|keyframes|translateX|animation/i.test(allWeb) ||
				/marquee|carousel|keyframes|translateX/i.test(css)
			if (!hasMarquee) {
				return "No marquee/carousel animation or scrolling component found in web/src/"
			}
			// Must reference the marquee or scrolling behavior from OfficeViewModal.tsx
			if (!/marquee|carousel|MarqueeText|scroll|overflow/i.test(modal)) {
				return "OfficeViewModal.tsx does not appear to wire up a marquee/carousel for the board title"
			}
			// Must not have syntax error (regex-safe check happens in editResultExcerpt, plus basic sanity)
			if (!modal.includes("export")) {
				return "OfficeViewModal.tsx looks corrupted (missing export)"
			}
			return null
		},
	},
]
