import * as path from "path"
import * as fs from "fs/promises"

import { GlobalFileNames } from "../../shared/globalFileNames"
import { fileExistsAtPath } from "../../utils/fs"
import { getTaskDirectoryPath } from "../../utils/storage"
import { safeWriteJson } from "../../utils/safeWriteJson"
import type { Finding } from "../environment/findings"

/**
 * Findings are the task's durable scratchpad of established facts (failed commands,
 * last test run, key decisions). They are persisted next to the conversation so a
 * resumed task does not pay to re-derive them, and so a subtask can inherit them.
 */

export type FindingsStoreOptions = {
	taskId: string
	globalStoragePath: string
}

export async function readFindings({ taskId, globalStoragePath }: FindingsStoreOptions): Promise<Finding[]> {
	const taskDir = await getTaskDirectoryPath(globalStoragePath, taskId)
	const filePath = path.join(taskDir, GlobalFileNames.findings)

	if (!(await fileExistsAtPath(filePath))) {
		return []
	}

	try {
		const parsed = JSON.parse(await fs.readFile(filePath, "utf8"))
		if (!Array.isArray(parsed)) {
			console.warn(
				`[readFindings] Parsed data is not an array (got ${typeof parsed}), returning empty. TaskId: ${taskId}`,
			)
			return []
		}
		return parsed.filter(
			(entry): entry is Finding =>
				Boolean(entry) &&
				typeof entry === "object" &&
				typeof (entry as Finding).key === "string" &&
				typeof (entry as Finding).text === "string",
		)
	} catch (error) {
		console.warn(
			`[readFindings] Failed to parse ${filePath} for task ${taskId}, returning empty: ${error instanceof Error ? error.message : String(error)}`,
		)
		return []
	}
}

export async function saveFindings({
	findings,
	taskId,
	globalStoragePath,
}: FindingsStoreOptions & { findings: Finding[] }): Promise<void> {
	const taskDir = await getTaskDirectoryPath(globalStoragePath, taskId)
	const filePath = path.join(taskDir, GlobalFileNames.findings)
	await safeWriteJson(filePath, findings)
}
