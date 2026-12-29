/**
 * Docket Real-Project Scenarios
 *
 * Loads the actual local Docket repo (reflect_docket) into sandbox scenarios so the
 * mirror-vs harness is exercised against a real, non-trivial MERN codebase instead of
 * toy fixtures.
 *
 * Set DOCKET_ROOT to override the repo path (default: /Users/apple/Documents/GitHub/reflect_docket).
 */
import fs from "fs"
import path from "path"

import type { TestScenario } from "./scenarios"

const DOCKET_ROOT = process.env.DOCKET_ROOT || "/Users/apple/Documents/GitHub/reflect_docket"

/** Files to load into the sandbox (relative to Docket root). Kept bounded for token sanity. */
const DOCKET_FILES = [
	"backend/src/routes/documentRoutes.js",
	"backend/src/routes/authRoutes.js",
	"backend/src/middleware/auth.js",
	"backend/src/middleware/validate.js",
	"backend/src/utils/jwt.js",
	"backend/src/utils/errors.js",
	"backend/src/controllers/authController.js",
	"backend/src/models/User.js",
	"backend/src/models/Document.js",
	"backend/src/config/env.js",
	"frontend/src/api/client.js",
	"frontend/src/context/AuthContext.jsx",
	"frontend/src/pages/Dashboard.jsx",
	"frontend/src/pages/Login.jsx",
	"frontend/src/components/ProtectedImage.jsx",
	"frontend/src/utils/download.js",
]

function readDocketFile(relPath: string): string {
	const fullPath = path.join(DOCKET_ROOT, relPath)
	try {
		const content = fs.readFileSync(fullPath, "utf-8")
		// Cap very large files so a single file cannot dominate the sandbox prompt.
		return content.length > 24_000 ? content.slice(0, 24_000) + "\n// ... [truncated for sandbox]\n" : content
	} catch {
		return `// (file not available: ${relPath})`
	}
}

export function loadDocketFiles(): Record<string, string> {
	const files: Record<string, string> = {}
	for (const rel of DOCKET_FILES) {
		files[rel] = readDocketFile(rel)
	}
	return files
}

export const docketAuthAudit: TestScenario = {
	name: "docket_auth_audit",
	description: "Audit Docket auth middleware + routes for security issues (read-only)",
	expectedMaxTurns: 5,
	tags: ["docket", "security", "readonly"],
	files: loadDocketFiles(),
	userPrompt: `Audit the Docket authentication surface in the workspace files for security vulnerabilities.

Focus on:
1. backend/src/middleware/auth.js (token verification, role checks)
2. backend/src/utils/jwt.js (signing/verification config)
3. backend/src/routes/authRoutes.js and backend/src/controllers/authController.js (auth flow, validation)
4. frontend/src/api/client.js (token storage/refresh handling)

Report each finding with severity (Critical/High/Medium/Low), file:line, and a one-line fix.
Do NOT modify any files. Return a concise list.`,
	verifyFn: (files) => {
		// Read-only scenario: source files must be unchanged.
		const original = loadDocketFiles()
		for (const [k, v] of Object.entries(original)) {
			if (files[k] !== v) return `Read-only scenario modified ${k}`
		}
		return null
	},
}

export const docketRefactorAuth: TestScenario = {
	name: "docket_refactor_auth",
	description: "Extract token extraction logic into a helper in Docket auth middleware",
	expectedMaxTurns: 5,
	tags: ["docket", "refactor"],
	files: loadDocketFiles(),
	userPrompt: `Refactor backend/src/middleware/auth.js so the Bearer-token extraction from req.headers.authorization is done by a new exported pure helper:

export function extractBearerToken(authHeader) { ... }

It should return the token string when the header starts with "Bearer " (case-insensitive) and has a non-empty token, otherwise null. Then use it inside protect() while preserving existing behavior and error messages.

Do not change any other file. Return a short summary of the diff.`,
	verifyFn: (files) => {
		const auth = files["backend/src/middleware/auth.js"] || ""
		if (!auth.includes("extractBearerToken")) return "extractBearerToken helper was not added"
		if (!auth.includes("export function extractBearerToken")) return "helper is not exported as a function"
		if (!auth.includes("protect")) return "protect() missing"
		return null
	},
}

export const docketBugFixUpload: TestScenario = {
	name: "docket_bug_fix_upload",
	description: "Fix missing file validation in Docket upload route",
	expectedMaxTurns: 4,
	tags: ["docket", "bugfix"],
	files: loadDocketFiles(),
	userPrompt: `In backend/src/routes/documentRoutes.js, the POST / route uses upload.array('files', 20) but never verifies that at least one file was uploaded before calling uploadDocument.

Add a small middleware function requireFiles in that route file that returns HTTP 400 with JSON { error: "No files uploaded" } when !req.files || req.files.length === 0, and wire it into the POST / route between upload.array(...) and the validation chain.

Do not change other routes. Return a short summary.`,
	verifyFn: (files) => {
		const routes = files["backend/src/routes/documentRoutes.js"] || ""
		if (!routes.includes("requireFiles")) return "requireFiles middleware was not added"
		if (!routes.includes("No files uploaded")) return "400 error response missing"
		return null
	},
}

export const docketFeatureDownload: TestScenario = {
	name: "docket_feature_download",
	description: "Add a frontend helper to download a document PDF with auth",
	expectedMaxTurns: 4,
	tags: ["docket", "feature"],
	files: loadDocketFiles(),
	userPrompt: `In frontend/src/utils/download.js, add an exported async function downloadDocumentPdf(documentId, filename) that:
- reads the access token from localStorage
- fetches \`/api/documents/\${documentId}/pdf\` with the Authorization Bearer header
- throws an Error if the response is not ok
- converts the response to a Blob and triggers a browser download using the given filename (default "document.pdf")

Keep it dependency-light and do not modify other files. Return a short summary.`,
	verifyFn: (files) => {
		const dl = files["frontend/src/utils/download.js"] || ""
		if (!dl.includes("downloadDocumentPdf")) return "downloadDocumentPdf was not added"
		if (!dl.includes("/pdf")) return "PDF endpoint not referenced"
		return null
	},
}

export const DOCKET_SCENARIOS: TestScenario[] = [
	docketAuthAudit,
	docketRefactorAuth,
	docketBugFixUpload,
	docketFeatureDownload,
]
