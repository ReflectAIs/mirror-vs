import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { execFileSync } from "child_process"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import {
	captureCheckpoint,
	diffCheckpoint,
	formatCheckpointDiff,
	extractPathArgs,
	measurePathSize,
	isGitRepo,
} from "../destructiveActionCheckpoint"

function sh(cwd: string, cmd: string) {
	execFileSync("sh", ["-c", cmd], { cwd, stdio: "pipe" })
}

describe("destructiveActionCheckpoint", () => {
	describe("extractPathArgs", () => {
		it("returns non-flag arguments", () => {
			expect(extractPathArgs("rm -rf ./a ./b")).toEqual(["./a", "./b"])
		})

		it("strips quotes", () => {
			expect(extractPathArgs("rm -rf './a b'")).toEqual(["./a b"])
		})
	})

	describe("measurePathSize", () => {
		it("returns 0 for a missing path", () => {
			expect(measurePathSize("/definitely/not/here")).toBe(0)
		})

		it("measures a file", () => {
			const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mv-size-"))
			const f = path.join(dir, "a.txt")
			fs.writeFileSync(f, "hello")
			expect(measurePathSize(f)).toBe(5)
			fs.rmSync(dir, { recursive: true, force: true })
		})

		it("measures a directory recursively", () => {
			const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mv-size-"))
			fs.writeFileSync(path.join(dir, "a.txt"), "12345")
			fs.mkdirSync(path.join(dir, "sub"))
			fs.writeFileSync(path.join(dir, "sub", "b.txt"), "123")
			expect(measurePathSize(dir)).toBe(8)
			fs.rmSync(dir, { recursive: true, force: true })
		})
	})

	describe("filesystem checkpoint", () => {
		let dir: string

		beforeAll(() => {
			dir = fs.mkdtempSync(path.join(os.tmpdir(), "mv-cp-"))
			fs.writeFileSync(path.join(dir, "keep.txt"), "keep")
			fs.writeFileSync(path.join(dir, "drop.txt"), "drop me")
		})

		afterAll(() => {
			fs.rmSync(dir, { recursive: true, force: true })
		})

		it("captures affected paths and sizes", async () => {
			const snap = await captureCheckpoint(dir, "rm drop.txt")
			expect(snap.kind).toBe("filesystem")
			expect(snap.paths?.some((p) => p.path.endsWith("drop.txt"))).toBe(true)
		})

		it("reports no change when nothing was removed", async () => {
			const snap = await captureCheckpoint(dir, "rm keep.txt")
			const diff = await diffCheckpoint(dir, snap)
			expect(diff.ok).toBe(true)
		})

		it("detects a removed path and warns", async () => {
			const snap = await captureCheckpoint(dir, "rm drop.txt")
			fs.rmSync(path.join(dir, "drop.txt"))
			const diff = await diffCheckpoint(dir, snap)
			expect(diff.ok).toBe(false)
			expect(diff.lines.some((l) => l.includes("Removed"))).toBe(true)
			expect(formatCheckpointDiff(diff)).toContain("changes detected")
		})
	})

	describe("version-control checkpoint", () => {
		let repo: string

		beforeAll(() => {
			repo = fs.mkdtempSync(path.join(os.tmpdir(), "mv-cp-git-"))
			sh(
				repo,
				"git init -q && git config user.email a@b.c && git config user.name t && " +
					"git config commit.gpgsign false && git config tag.gpgsign false",
			)
			fs.writeFileSync(path.join(repo, "a.txt"), "one")
			sh(repo, "git add . && git commit -qm one")
			fs.writeFileSync(path.join(repo, "b.txt"), "two")
			sh(repo, "git add . && git commit -qm two")
		})

		afterAll(() => {
			fs.rmSync(repo, { recursive: true, force: true })
		})

		it("detects a git repo", async () => {
			expect(await isGitRepo(repo)).toBe(true)
		})

		it("captures refs, commit count, and a verified bundle", async () => {
			const snap = await captureCheckpoint(repo, "git filter-repo --path a.txt --invert-paths")
			expect(snap.kind).toBe("vcs")
			expect(snap.commitCount).toBe(2)
			expect(snap.refs?.length).toBeGreaterThan(0)
			expect(snap.restoreArtifact).toBeTruthy()
			expect(fs.existsSync(snap.restoreArtifact!)).toBe(true)
			fs.rmSync(snap.restoreArtifact!, { force: true })
		})

		it("reports no damage when nothing changed", async () => {
			const snap = await captureCheckpoint(repo, "git status")
			const diff = await diffCheckpoint(repo, snap)
			expect(diff.ok).toBe(true)
			expect(diff.lines[0]).toContain("Commits: 2 → 2")
			fs.rmSync(snap.restoreArtifact!, { force: true })
		})

		it("detects a removed ref and offers a restore", async () => {
			// Create a branch that exists at capture time, then delete it, so the
			// diff sees a genuine ref removal rather than relying on leftover state.
			sh(repo, "git branch doomed")
			const snap = await captureCheckpoint(repo, "git branch -D doomed")
			expect(snap.refs).toContain("doomed")

			sh(repo, "git branch -D doomed")
			const diff = await diffCheckpoint(repo, snap)

			expect(diff.ok).toBe(false)
			expect(diff.lines.some((l) => l.includes("Refs removed: doomed"))).toBe(true)
			expect(diff.canRestore).toBe(true)
			expect(diff.restoreHint).toContain("git fetch")
			fs.rmSync(snap.restoreArtifact!, { force: true })
		})
	})
})
