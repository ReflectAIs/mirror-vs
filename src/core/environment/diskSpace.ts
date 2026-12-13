/**
 * Disk space awareness.
 *
 * A full disk turns every write into an opaque failure and can stall a long task
 * with no explanation. Two cheap, generic measures:
 *
 *  - report free space for the working directory in the environment details, and
 *    warn before it gets low (a single `statfs` call, no directory scanning);
 *  - recognise a full-disk error in command output and say what happened, what it
 *    affects, how much space is left and what to do next — without deleting
 *    anything automatically.
 */

import { statfs } from "fs/promises"

/** Warn below this much free space. */
export const DEFAULT_DISK_WARNING_THRESHOLD_MB = 1024

export interface DiskSpaceInfo {
	path: string
	freeBytes: number
	totalBytes: number
	warningThresholdBytes: number
}

/** Read free/total space for the volume containing `dir`. Undefined when unavailable. */
export async function readDiskSpace(
	dir: string,
	warningThresholdMb: number = DEFAULT_DISK_WARNING_THRESHOLD_MB,
): Promise<DiskSpaceInfo | undefined> {
	try {
		const stats = await statfs(dir)
		const blockSize = Number(stats.bsize)
		const free = Number(stats.bavail) * blockSize
		const total = Number(stats.blocks) * blockSize
		if (!Number.isFinite(free) || !Number.isFinite(total) || total <= 0) {
			return undefined
		}
		return {
			path: dir,
			freeBytes: free,
			totalBytes: total,
			warningThresholdBytes: Math.max(0, warningThresholdMb) * 1024 * 1024,
		}
	} catch {
		return undefined
	}
}

/** Human-readable size, e.g. "812 MB", "1.4 GB". */
export function formatSize(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes < 0) return "unknown"
	const mb = bytes / (1024 * 1024)
	if (mb < 1) return `${Math.round(bytes / 1024)} KB`
	if (mb < 1024) return `${Math.round(mb)} MB`
	return `${(mb / 1024).toFixed(1)} GB`
}

/**
 * Coarsen a free-space value (nearest 100 MB below 1 GB, nearest 1 GB above) so
 * the rendered line stays byte-identical while space drifts by a few MB. An
 * identical environment block keeps the prompt prefix cacheable.
 */
function bucketFreeBytes(bytes: number): number {
	if (!Number.isFinite(bytes) || bytes < 0) return bytes
	const mb = bytes / (1024 * 1024)
	const MB = 1024 * 1024
	if (mb < 1024) return Math.max(0, Math.round(mb / 100) * 100) * MB
	return Math.max(1, Math.round(mb / 1024)) * 1024 * MB
}

export function isDiskSpaceLow(info: DiskSpaceInfo | undefined): boolean {
	if (!info) return false
	return info.freeBytes < info.warningThresholdBytes
}

/** One-line environment-details entry. */
export function formatDiskSpaceLine(info: DiskSpaceInfo): string {
	return `Free space: about ${formatSize(bucketFreeBytes(info.freeBytes))} of ${formatSize(info.totalBytes)} on the volume containing \`${info.path}\`.`
}

/** Warning shown when free space is below the threshold. */
export function formatDiskSpaceWarning(info: DiskSpaceInfo): string {
	return [
		`Low disk space: ${formatSize(info.freeBytes)} free of ${formatSize(info.totalBytes)}.`,
		"Writes and dependency installs may fail until space is freed.",
		"Inspect directory sizes and remove build output, caches or package-manager stores you no longer need. Nothing was deleted automatically.",
	].join(" ")
}

const DISK_FULL_PATTERN =
	/\bENOSPC\b|No space left on device|disk (?:is )?full|not enough (?:disk|free) space|there is not enough space on the disk/i

/** True when command output indicates the disk filled up. */
export function looksLikeDiskFull(output: string | undefined): boolean {
	if (!output) return false
	return DISK_FULL_PATTERN.test(output)
}

/**
 * Explain a full-disk failure in terms the model can act on.
 * Returns undefined when the output is unrelated.
 */
export function diagnoseDiskFull(output: string | undefined, info?: DiskSpaceInfo): string | undefined {
	if (!looksLikeDiskFull(output)) return undefined

	const lines = [
		"Disk full: the command failed because the volume ran out of free space (ENOSPC / 'No space left on device').",
	]
	if (info) {
		lines.push(
			`Free now: ${formatSize(info.freeBytes)} of ${formatSize(info.totalBytes)} on the volume containing \`${info.path}\`.`,
		)
	}
	lines.push(
		"Suggested next step: inspect directory sizes and free space from build output, caches or package-manager stores, then re-run the command. Nothing was deleted automatically.",
	)
	return lines.join("\n")
}
