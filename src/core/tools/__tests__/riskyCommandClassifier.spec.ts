import { describe, it, expect } from "vitest"

import {
	classifyRiskyCommand,
	isRiskyCommand,
	splitSubCommands,
	normalizeSubCommand,
	isTempPath,
	buildRuleSet,
	DEFAULT_RISKY_RULES,
} from "../riskyCommandClassifier"

describe("riskyCommandClassifier", () => {
	describe("history rewrite", () => {
		it("flags a history rewrite command", () => {
			const r = classifyRiskyCommand("git filter-repo --path a.txt --invert-paths")
			expect(r.risky).toBe(true)
			expect(r.matches[0].category).toBe("history-rewrite")
		})

		it("flags the legacy history rewrite command", () => {
			expect(isRiskyCommand("git filter-branch --tree-filter 'rm -f x' HEAD")).toBe(true)
		})
	})

	describe("force push", () => {
		it("flags --force", () => {
			expect(isRiskyCommand("git push --force origin main")).toBe(true)
		})

		it("flags -f", () => {
			expect(isRiskyCommand("git push -f origin main")).toBe(true)
		})

		it("flags --force-with-lease", () => {
			expect(isRiskyCommand("git push --force-with-lease origin main")).toBe(true)
		})

		it("flags a +refspec", () => {
			expect(isRiskyCommand("git push origin +main:main")).toBe(true)
		})

		it("does not flag a normal push", () => {
			expect(isRiskyCommand("git push origin main")).toBe(false)
		})
	})

	describe("destructive version-control operations", () => {
		it("flags hard reset", () => {
			expect(isRiskyCommand("git reset --hard HEAD~3")).toBe(true)
		})

		it("does not flag a soft reset", () => {
			expect(isRiskyCommand("git reset --soft HEAD~1")).toBe(false)
		})

		it("flags clean with force", () => {
			expect(isRiskyCommand("git clean -fd")).toBe(true)
		})

		it("flags force branch delete", () => {
			expect(isRiskyCommand("git branch -D feature")).toBe(true)
		})

		it("flags ref delete", () => {
			expect(isRiskyCommand("git update-ref -d refs/heads/main")).toBe(true)
		})

		it("flags reflog expire", () => {
			expect(isRiskyCommand("git reflog expire --expire=now --all")).toBe(true)
		})

		it("flags immediate prune", () => {
			expect(isRiskyCommand("git gc --prune=now")).toBe(true)
		})

		it("does not flag a normal gc", () => {
			expect(isRiskyCommand("git gc")).toBe(false)
		})
	})

	describe("recursive delete", () => {
		it("flags a recursive delete on a project path", () => {
			expect(isRiskyCommand("rm -rf ./src")).toBe(true)
		})

		it("flags a recursive delete on an absolute path", () => {
			expect(isRiskyCommand("rm -rf /home/user/project")).toBe(true)
		})

		it("does not flag a recursive delete confined to a temp dir", () => {
			expect(isRiskyCommand("rm -rf /tmp/scratch")).toBe(false)
		})

		it("does not flag a recursive delete confined to $TMPDIR", () => {
			expect(isRiskyCommand("rm -rf $TMPDIR/build")).toBe(false)
		})

		it("does not flag deleting a single file", () => {
			expect(isRiskyCommand("rm notes.txt")).toBe(false)
		})

		it("resolves a relative path against a temp working directory", () => {
			const result = classifyRiskyCommand("rm -rf scratch", undefined, { cwd: "/tmp" })
			expect(result.risky).toBe(false)
		})

		it("keeps a relative path risky when the working directory is a project", () => {
			const result = classifyRiskyCommand("rm -rf scratch", undefined, { cwd: "/home/user/project" })
			expect(result.risky).toBe(true)
		})

		it("keeps an escaping relative path risky even inside a temp directory", () => {
			const result = classifyRiskyCommand("rm -rf ../project", undefined, { cwd: "/tmp" })
			expect(result.risky).toBe(true)
		})
	})

	describe("intent-based bypass detection", () => {
		it("flags writes inside version-control metadata", () => {
			expect(isRiskyCommand("rm -rf .git/refs")).toBe(true)
			expect(isRiskyCommand("echo x > .git/HEAD")).toBe(true)
		})

		it("flags writes inside other VCS metadata directories", () => {
			expect(isRiskyCommand("rm -rf .hg/store")).toBe(true)
			expect(isRiskyCommand("mv .svn/pristine /tmp/x")).toBe(true)
		})

		it("does not flag reading version-control metadata", () => {
			expect(isRiskyCommand("cat .git/HEAD")).toBe(false)
			expect(isRiskyCommand("git log --oneline")).toBe(false)
		})
	})

	describe("other destructive intent", () => {
		it("flags a database drop", () => {
			expect(isRiskyCommand("psql -c 'DROP TABLE users'")).toBe(true)
		})

		it("flags a recursive permission change", () => {
			expect(isRiskyCommand("chmod -R 777 /home/user/project")).toBe(true)
		})

		it("does not flag a non-recursive permission change", () => {
			expect(isRiskyCommand("chmod 644 notes.txt")).toBe(false)
		})

		it("flags a raw disk write", () => {
			expect(isRiskyCommand("dd if=/dev/zero of=/dev/sda")).toBe(true)
		})

		it("does not flag a dd to a regular file", () => {
			expect(isRiskyCommand("dd if=/dev/zero of=./image.bin bs=1M count=1")).toBe(false)
		})
	})

	describe("compound commands", () => {
		it("detects a risky sub-command after &&", () => {
			expect(isRiskyCommand("cd repo && git filter-repo --path x --invert-paths")).toBe(true)
		})

		it("detects a risky sub-command after a semicolon", () => {
			expect(isRiskyCommand("echo hi; git reset --hard")).toBe(true)
		})

		it("does not flag a compound command with no risky parts", () => {
			expect(isRiskyCommand("cd repo && git status && ls -la")).toBe(false)
		})
	})

	describe("wrapper stripping", () => {
		it("sees through sudo", () => {
			expect(isRiskyCommand("sudo rm -rf /home/user/project")).toBe(true)
		})

		it("sees through env assignments", () => {
			expect(isRiskyCommand("GIT_DIR=.git git reset --hard")).toBe(true)
		})
	})

	describe("user-extensible rules", () => {
		it("disables a default rule by id", () => {
			expect(isRiskyCommand("git gc --prune=now", { disabled: ["gc-prune"] })).toBe(false)
		})

		it("adds a custom rule", () => {
			const overrides = {
				extra: [
					{
						id: "custom-deploy",
						label: "production deploy",
						impact: "Deploys to production.",
						pattern: "deploy\\s+--prod",
					},
				],
			}
			expect(isRiskyCommand("deploy --prod", overrides)).toBe(true)
			expect(isRiskyCommand("deploy --staging", overrides)).toBe(false)
		})

		it("ignores an invalid user regex instead of throwing", () => {
			const overrides = { extra: [{ id: "bad", label: "bad", impact: "bad", pattern: "([unclosed" }] }
			expect(() => isRiskyCommand("anything", overrides)).not.toThrow()
		})

		it("buildRuleSet excludes disabled defaults", () => {
			const rules = buildRuleSet({ disabled: ["force-push"] })
			expect(rules.find((r) => r.id === "force-push")).toBeUndefined()
			expect(rules.length).toBe(DEFAULT_RISKY_RULES.length - 1)
		})
	})

	describe("summary", () => {
		it("includes the impact and a model-facing confirmation instruction", () => {
			const r = classifyRiskyCommand("git filter-repo --path x --invert-paths")
			expect(r.summary).toContain("risky operation")
			expect(r.summary).toContain("Confirm the intent with the user")
		})
	})

	describe("helpers", () => {
		it("splits on &&, ||, ;, and newlines", () => {
			expect(splitSubCommands("a && b || c; d\ne")).toEqual(["a", "b", "c", "d", "e"])
		})

		it("does not split on a single pipe", () => {
			expect(splitSubCommands("a | b")).toEqual(["a", "b"])
		})

		it("strips env assignments and wrappers", () => {
			expect(normalizeSubCommand("FOO=1 sudo -u root rm -rf x")).toBe("rm -rf x")
		})

		it("recognizes temp paths", () => {
			expect(isTempPath("/tmp/x")).toBe(true)
			expect(isTempPath("/home/user/x")).toBe(false)
		})
	})
})
