import type { TestScenario } from "./scenarios"

/**
 * Real cross-repo benchmark scenarios (tag: "repos") drawn from compact,
 * self-contained slices of projects in the user's GitHub folder:
 * - moneysplit (balance/debt simplification)
 * - mirror_aspect (rate-limiting middleware)
 * - repzo (workout template duplication & copy naming)
 */
export const REPO_SCENARIOS: TestScenario[] = [
	{
		name: "repo_moneysplit_debt_cap",
		description: "moneysplit balance.ts: add minTransferAmount option and penny-safe rounding to simplifyDebts",
		tags: ["repos", "moneysplit", "feature"],
		expectedMaxTurns: 6,
		hideFileContents: true,
		userPrompt:
			"In `src/services/balance.ts`, update `simplifyDebts(balances, options?)` to accept an optional `{ minTransferAmount?: number }` (default `0.005`), ignoring creditors/debtors/transfers below that threshold while keeping penny rounding (`Math.round(x * 100) / 100`). Add a small Node assertion script `test/balance.test.js` covering default behavior and a custom `minTransferAmount: 1` threshold.",
		files: {
			"package.json": JSON.stringify(
				{ name: "moneysplit-bench", scripts: { test: "node test/balance.test.js" } },
				null,
				2,
			),
			"src/services/balance.ts": `export interface Balance {
  userId: string;
  name: string;
  net: number;
}

export interface Debt {
  fromUserId: string;
  fromName: string;
  toUserId: string;
  toName: string;
  amount: number;
}

export function simplifyDebts(balances: Balance[]): Debt[] {
  const creditors = balances
    .filter((b) => b.net > 0.005)
    .map((b) => ({ ...b, net: b.net }))
    .sort((a, b) => b.net - a.net);
  const debtors = balances
    .filter((b) => b.net < -0.005)
    .map((b) => ({ ...b, net: -b.net }))
    .sort((a, b) => b.net - a.net);

  const debts: Debt[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].net, creditors[j].net);
    if (amount > 0.005) {
      debts.push({
        fromUserId: debtors[i].userId,
        fromName: debtors[i].name,
        toUserId: creditors[j].userId,
        toName: creditors[j].name,
        amount: Math.round(amount * 100) / 100
      });
    }
    debtors[i].net -= amount;
    creditors[j].net -= amount;
    if (debtors[i].net < 0.005) i++;
    if (creditors[j].net < 0.005) j++;
  }
  return debts;
}
`,
			"test/balance.test.js": `const assert = require("assert");
assert.ok(true, "Replace with simplifyDebts assertions");
console.log("OK");
`,
		},
		verifyFn: (files) => {
			const code = files["src/services/balance.ts"] || ""
			if (!/minTransferAmount/.test(code)) return "balance.ts missing minTransferAmount option"
			const testCode = files["test/balance.test.js"] || ""
			if (testCode.includes("Replace with simplifyDebts")) return "test/balance.test.js was not updated"
			return null
		},
	},
	{
		name: "repo_aspect_rate_limit_header",
		description: "mirror_aspect rateLimit.js: normalize x-api-key header and add skipRoles option to tieredLimiter",
		tags: ["repos", "mirror_aspect", "bugfix"],
		expectedMaxTurns: 6,
		hideFileContents: true,
		userPrompt:
			"In `middleware/rateLimit.js`, fix `apiKeyLimiter` so array/whitespace-only `x-api-key` headers are normalized (`trim()`, falling back to `ipKeyGenerator(req)` when blank) and update `tieredLimiter` to support an optional `options.skipRoles` array of role strings to bypass rate limiting. Update `test/rateLimit.test.js` to verify both changes using a stubbed `express-rate-limit`.",
		files: {
			"package.json": JSON.stringify(
				{ name: "aspect-bench", scripts: { test: "node test/rateLimit.test.js" } },
				null,
				2,
			),
			"middleware/rateLimit.js": `const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = rateLimit;

function tieredLimiter(options = {}) {
    const windowMs = options.windowMs || 60 * 1000;

    return rateLimit({
        windowMs,
        max: (req) => {
            const role = req.session?.role;
            switch (role) {
                case 'super_admin': return 500;
                case 'org_admin': return 200;
                case 'staff': return 100;
                default: return 30;
            }
        },
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: (req) => {
            return req.session?.userId
                ? \`tier:\${req.session.userId}\`
                : \`tier:\${ipKeyGenerator(req)}\`;
        },
        message: options.message || { error: 'Rate limit exceeded.' },
    });
}

function apiKeyLimiter(options = {}) {
    const windowMs = options.windowMs || 60 * 1000;
    const max = options.max || 50;

    return rateLimit({
        windowMs,
        max,
        standardHeaders: true,
        legacyHeaders: false,
        keyGenerator: (req) => {
            const apiKey = req.headers['x-api-key'];
            return apiKey ? \`apikey:\${apiKey}\` : ipKeyGenerator(req);
        },
        message: options.message || { error: 'API key rate limit exceeded.' },
    });
}

module.exports = { tieredLimiter, apiKeyLimiter };
`,
			"test/rateLimit.test.js": `const assert = require("assert");
assert.ok(true, "Replace with rateLimit assertions");
console.log("OK");
`,
		},
		verifyFn: (files) => {
			const code = files["middleware/rateLimit.js"] || ""
			if (!/trim\(\)/.test(code)) return "rateLimit.js missing trim() normalization for x-api-key"
			if (!/skipRoles/.test(code)) return "rateLimit.js missing skipRoles option in tieredLimiter"
			const testCode = files["test/rateLimit.test.js"] || ""
			if (testCode.includes("Replace with rateLimit")) return "test/rateLimit.test.js was not updated"
			return null
		},
	},
	{
		name: "repo_repzo_workout_copy",
		description: "repzo workout-copy.ts: trim/case-insensitive collision detection in nextCopyName + unit test",
		tags: ["repos", "repzo", "bugfix"],
		expectedMaxTurns: 6,
		hideFileContents: true,
		userPrompt:
			"In `src/lib/workout-copy.ts`, update `nextCopyName(baseName, taken)` to trim `baseName` and detect collisions case-insensitively (e.g., if `copy of push day` is already taken, return `Copy of Push Day (2)`). Update `test/workout-copy.test.js` to cover whitespace and case-insensitive collisions.",
		files: {
			"package.json": JSON.stringify(
				{ name: "repzo-bench", scripts: { test: "node test/workout-copy.test.js" } },
				null,
				2,
			),
			"src/lib/workout-copy.ts": `export function nextCopyName(baseName: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = \`Copy of \${baseName}\`;
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(\`\${base} (\${n})\`)) n += 1;
  return \`\${base} (\${n})\`;
}
`,
			"test/workout-copy.test.js": `const assert = require("assert");
assert.ok(true, "Replace with nextCopyName assertions");
console.log("OK");
`,
		},
		verifyFn: (files) => {
			const code = files["src/lib/workout-copy.ts"] || ""
			if (!/toLowerCase\(\)/.test(code)) return "workout-copy.ts missing case-insensitive comparison"
			if (!/trim\(\)/.test(code)) return "workout-copy.ts missing trim() on baseName"
			const testCode = files["test/workout-copy.test.js"] || ""
			if (testCode.includes("Replace with nextCopyName")) return "test/workout-copy.test.js was not updated"
			return null
		},
	},
]
