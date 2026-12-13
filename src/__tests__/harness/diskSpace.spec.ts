/**
 * P0.4 — disk space awareness, including prompt-cache stability of the
 * environment-details line.
 */

import { describe, expect, it } from "vitest"

import {
	DEFAULT_DISK_WARNING_THRESHOLD_MB,
	diagnoseDiskFull,
	formatDiskSpaceLine,
	formatDiskSpaceWarning,
	formatSize,
	isDiskSpaceLow,
	looksLikeDiskFull,
	readDiskSpace,
	type DiskSpaceInfo,
} from "../../core/environment/diskSpace"

const MB = 1024 * 1024
const GB = 1024 * MB

function info(freeBytes: number, totalBytes = 400 * GB, path = "/work"): DiskSpaceInfo {
	return { path, freeBytes, totalBytes, warningThresholdBytes: DEFAULT_DISK_WARNING_THRESHOLD_MB * MB }
}

describe("formatSize", () => {
	it("renders KB, MB and GB", () => {
		expect(formatSize(0)).toBe("0 KB")
		expect(formatSize(500 * 1024)).toBe("500 KB")
		expect(formatSize(812 * MB)).toBe("812 MB")
		expect(formatSize(1.4 * GB)).toBe("1.4 GB")
	})

	it("handles unusable input", () => {
		expect(formatSize(Number.NaN)).toBe("unknown")
		expect(formatSize(-1)).toBe("unknown")
	})
})

describe("environment-details line stays cache-safe", () => {
	it("is byte-identical while free space drifts within a bucket", () => {
		const a = formatDiskSpaceLine(info(812 * MB))
		const b = formatDiskSpaceLine(info(815 * MB))
		const c = formatDiskSpaceLine(info(798 * MB))
		expect(a).toBe(b)
		expect(a).toBe(c)
	})

	it("keeps sub-gigabyte buckets at 100 MB granularity", () => {
		expect(formatDiskSpaceLine(info(812 * MB))).toContain("about 800 MB")
		expect(formatDiskSpaceLine(info(860 * MB))).toContain("about 900 MB")
	})

	it("coarsens large values to whole gigabytes", () => {
		expect(formatDiskSpaceLine(info(12.2 * GB))).toContain("about 12.0 GB")
		expect(formatDiskSpaceLine(info(12.4 * GB))).toContain("about 12.0 GB")
	})

	it("describes the volume and marks the value as approximate", () => {
		const line = formatDiskSpaceLine(info(20 * GB, 400 * GB, "/projects/app"))
		expect(line).toContain("Free space: about")
		expect(line).toContain("of 400.0 GB")
		expect(line).toContain("`/projects/app`")
	})
})

describe("low space detection", () => {
	it("compares free space with the threshold", () => {
		expect(isDiskSpaceLow(info(512 * MB))).toBe(true)
		expect(isDiskSpaceLow(info(8 * GB))).toBe(false)
		expect(isDiskSpaceLow(undefined)).toBe(false)
	})

	it("explains the warning without promising deletion", () => {
		const warning = formatDiskSpaceWarning(info(300 * MB))
		expect(warning).toMatch(/Low disk space/i)
		expect(warning).toMatch(/Nothing was deleted automatically/i)
	})
})

describe("full-disk recognition", () => {
	it("recognises the common phrasing", () => {
		expect(looksLikeDiskFull("npm ERR! code ENOSPC")).toBe(true)
		expect(looksLikeDiskFull("write error: No space left on device")).toBe(true)
		expect(looksLikeDiskFull("The disk is full.")).toBe(true)
		expect(looksLikeDiskFull("There is not enough space on the disk.")).toBe(true)
	})

	it("ignores unrelated failures", () => {
		expect(looksLikeDiskFull("permission denied")).toBe(false)
		expect(looksLikeDiskFull("")).toBe(false)
		expect(looksLikeDiskFull(undefined)).toBe(false)
	})

	it("returns no diagnosis for unrelated output", () => {
		expect(diagnoseDiskFull("permission denied", info(300 * MB))).toBeUndefined()
	})

	it("explains the cause, the remaining space and the next step", () => {
		const message = diagnoseDiskFull("ENOSPC: no space", info(12 * MB, 500 * GB, "/work/repo"))
		expect(message).toBeDefined()
		expect(message).toMatch(/Disk full/i)
		expect(message).toMatch(/Free now: 12 MB of 500\.0 GB/)
		expect(message).toContain("`/work/repo`")
		expect(message).toMatch(/Suggested next step/i)
		expect(message).toMatch(/Nothing was deleted automatically/i)
	})

	it("still explains the cause when space cannot be read", () => {
		const message = diagnoseDiskFull("No space left on device")
		expect(message).toBeDefined()
		expect(message).not.toMatch(/Free now:/)
		expect(message).toMatch(/Nothing was deleted automatically/i)
	})
})

describe("readDiskSpace", () => {
	it("reports a usable volume for the working directory", async () => {
		const reading = await readDiskSpace(process.cwd())
		expect(reading).toBeDefined()
		expect(reading!.totalBytes).toBeGreaterThan(0)
		expect(reading!.freeBytes).toBeGreaterThanOrEqual(0)
		expect(reading!.warningThresholdBytes).toBe(DEFAULT_DISK_WARNING_THRESHOLD_MB * MB)
	})

	it("returns undefined for a path that does not exist", async () => {
		expect(await readDiskSpace("/definitely-not-a-real-path-xyz")).toBeUndefined()
	})
})
