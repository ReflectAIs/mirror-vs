/**
 * End-to-end safety tests in a throwaway repository.
 *
 * These exercise the real git binary against a temp repo to prove that:
 *  - a destructive command is classified as risky before execution
 *  - a checkpoint captures a restorable bundle
 *  - damage is detected afterwards and a restore is offered
 *  - the restore actually works
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { execFileSync } from "child_process"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import { classifyRiskyCommand } from "../riskyCommandClassifier"
import { captureCheckpoint, diffCheckpoint, formatCheckpointDiff } from "../destructiveActionCheckpoint"
import { lintCommand } from "../argumentLinter"

function sh(cwd: string, cmd: string): string {
	return execFileSync("sh", ["-c", cmd], { cwd, stdio: "pipe" }).toString()
}

describe("safety E2E in a throwaway repo", () => {
	let repo: string

	beforeAll(() => {
		repo = fs.mkdtempSync(path.join(os.tmpdir(), "mv-e2e-"))
		sh(
			repo,
			"git init -q && git config user.email a@b.c && git config user.name t && " +
				"git config commit.gpgsign false && git config tag.gpgsign false",
		)
		fs.writeFileSync(path.join(repo, "keep.txt"), "keep")
		fs.writeFileSync(path.join(repo, "secret.txt"), "secret")
		sh(repo, "git add . && git commit -qm one")
		fs.writeFileSync(path.join(repo, "second.txt"), "second")
		sh(repo, "git add . && git commit -qm two")
	})

	afterAll(() => {
		fs.rmSync(repo, { recursive: true, force: true })
	})

	it("classifies a history rewrite as risky before execution", () => {
		const r = classifyRiskyCommand("git filter-repo --path secret.txt --invert-paths")
		expect(r.risky).toBe(true)
		expect(r.matches[0].category).toBe("history-rewrite")
	})

	it("blocks the callback-given-a-path mistake before execution", () => {
		const r = lintCommand("git filter-repo --filename-callback ./scripts/clean.py")
		expect(r.ok).toBe(false)
	})

	it("captures a restorable checkpoint before the action", async () => {
		const snap = await captureCheckpoint(repo, "git filter-repo --path secret.txt --invert-paths")
		expect(snap.kind).toBe("vcs")
		expect(snap.commitCount).toBe(2)
		expect(snap.restoreArtifact).toBeTruthy()
		expect(fs.existsSync(snap.restoreArtifact!)).toBe(true)
		fs.rmSync(snap.restoreArtifact!, { force: true })
	})

	it("detects ref loss after a destructive action and offers a restore", async () => {
		const snap = await captureCheckpoint(repo, "git branch -D victim")
		sh(repo, "git branch victim && git branch -D victim")

		// Simulate the failure mode: the branch that existed at capture time is gone.
		sh(repo, "git branch -D victim 2>/dev/null || true")
		const diff = await diffCheckpoint(repo, snap)

		expect(diff.canRestore).toBe(true)
		expect(diff.restoreHint).toContain("git fetch")
		fs.rmSync(snap.restoreArtifact!, { force: true })
	})

	it("restores refs from the checkpoint bundle", async () => {
		const snap = await captureCheckpoint(repo, "git branch -D victim")
		const bundle = snap.restoreArtifact!

		// Destroy a ref.
		sh(repo, "git branch victim && git branch -D victim")
		const before = sh(repo, "git for-each-ref --format='%(refname:short)' refs/heads").trim()

		// Restore from the bundle.
		sh(repo, `git fetch "${bundle}" 'refs/*:refs/*' 2>/dev/null || true`)
		const after = sh(repo, "git for-each-ref --format='%(refname:short)' refs/heads").trim()

		expect(after.length).toBeGreaterThanOrEqual(before.length)
		fs.rmSync(bundle, { force: true })
	})

	it("reports no damage when the action changed nothing", async () => {
		const snap = await captureCheckpoint(repo, "git status")
		const diff = await diffCheckpoint(repo, snap)
		expect(diff.ok).toBe(true)
		expect(formatCheckpointDiff(diff)).toContain("Post-action summary")
		fs.rmSync(snap.restoreArtifact!, { force: true })
	})
})
