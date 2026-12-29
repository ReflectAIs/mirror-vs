/**
 * Live Multi-Flow Sandbox Runner:
 * 1. Interrupt & Resume (stop after turn 1, resume cleanly without losing work)
 * 2. Force-Send / Mid-Flight Steering (inject new requirement mid-task)
 * 3. Concurrent Multi-Agent Isolation (two parallel tasks with separate sandboxes)
 */
import OpenAI from "openai"
import { createSandboxProject, cleanupSandbox, executeTool } from "./mock-tools"
import { kokoRiskEdgeCase, kokoEnvReloadBug } from "./scenarios-koko"

const FLOW_TOOLS = [
	{
		type: "function",
		function: {
			name: "read_file",
			description: "Read a file from the workspace",
			parameters: {
				type: "object",
				properties: { path: { type: "string" } },
				required: ["path"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "edit_file",
			description: "Edit a file using exact old_string/new_string replacement",
			parameters: {
				type: "object",
				properties: {
					file_path: { type: "string" },
					old_string: { type: "string" },
					new_string: { type: "string" },
				},
				required: ["file_path", "old_string", "new_string"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "write_to_file",
			description: "Write full content to a file",
			parameters: {
				type: "object",
				properties: { path: { type: "string" }, content: { type: "string" } },
				required: ["path", "content"],
			},
		},
	},
	{
		type: "function",
		function: {
			name: "attempt_completion",
			description: "Finish the task and summarize changes",
			parameters: {
				type: "object",
				properties: { result: { type: "string" } },
				required: ["result"],
			},
		},
	},
]

const API_KEY = process.env.API_KEY || ""
const BASE_URL = process.env.BASE_URL || "https://openrouter.ai/api/v1"
const MODEL = process.env.MODEL || "deepseek/deepseek-v4.1-flash"

if (!API_KEY) {
	console.error("Missing API_KEY")
	process.exit(1)
}

const client = new OpenAI({ baseURL: BASE_URL, apiKey: API_KEY })

const SYSTEM_PROMPT = `You are a concise coding assistant working in a sandbox workspace.
Use tools directly to read and edit files, keep diffs minimal, and call attempt_completion when done.`

async function runStep(
	messages: OpenAI.Chat.ChatCompletionMessageParam[],
	project: ReturnType<typeof createSandboxProject>,
	sessionId: string,
): Promise<{ toolNames: string[]; completed: boolean; inTok: number; outTok: number; cachedTok: number }> {
	const resp = await client.chat.completions.create({
		model: MODEL,
		messages,
		tools: FLOW_TOOLS as any,
		temperature: 0,
		max_tokens: 4096,
		extra_body: { reasoning: { effort: "low" }, prompt_cache_key: sessionId },
	} as any)
	const choice = resp.choices[0]
	const msg = choice.message
	messages.push(msg as any)

	const toolNames: string[] = []
	let completed = false
	for (const tc of (msg.tool_calls || []) as any[]) {
		const name = tc.function?.name
		toolNames.push(name)
		let args: Record<string, unknown> = {}
		try {
			args = JSON.parse(tc.function?.arguments || "{}")
		} catch {}
		if (name === "attempt_completion") {
			completed = true
			messages.push({ role: "tool", tool_call_id: tc.id, content: "[TASK_COMPLETED]" })
		} else {
			const inv = executeTool(name, args, project)
			messages.push({ role: "tool", tool_call_id: tc.id, content: inv.result })
		}
	}

	const u = resp.usage as any
	return {
		toolNames,
		completed,
		inTok: u?.prompt_tokens ?? 0,
		outTok: u?.completion_tokens ?? 0,
		cachedTok: u?.prompt_tokens_details?.cached_tokens ?? 0,
	}
}

async function testInterruptAndResume() {
	console.log("\n=== [1/3] Live Interrupt & Resume ===")
	const project = createSandboxProject(kokoRiskEdgeCase.files)
	const sessionId = `live-interrupt-${Date.now()}`
	const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
		{ role: "system", content: SYSTEM_PROMPT },
		{
			role: "user",
			content: `In server/risk.ts add 'cmd+shift+q': 'logs you out' to DANGER_KEYS. Then add a test for 'super+shift+q' in test/risk.test.ts.`,
		},
	]
	let inSum = 0
	let outSum = 0
	let cachedSum = 0
	let completed = false
	let turns = 0

	// Turn 1: run, then simulate user interrupt
	const t1 = await runStep(messages, project, sessionId)
	turns++
	inSum += t1.inTok
	outSum += t1.outTok
	cachedSum += t1.cachedTok
	console.log(`  T1 (pre-interrupt): tools=${JSON.stringify(t1.toolNames)} completed=${t1.completed}`)

	// Simulate user hitting Stop and then Continue / Resume
	messages.push({
		role: "user",
		content:
			"[INTERRUPTED BY USER] You were stopped mid-task. Resume from where you left off without redoing finished edits, and complete both server/risk.ts and test/risk.test.ts.",
	})

	for (let i = 0; i < 6 && !completed; i++) {
		const step = await runStep(messages, project, sessionId)
		turns++
		inSum += step.inTok
		outSum += step.outTok
		cachedSum += step.cachedTok
		completed = step.completed
		console.log(`  T${turns} (resumed): tools=${JSON.stringify(step.toolNames)} completed=${step.completed}`)
	}

	const hasRisk = (project.files["server/risk.ts"] || "").includes("cmd+shift+q")
	const hasTest = (project.files["test/risk.test.ts"] || "").includes("super+shift+q")
	const pass = completed && hasRisk && hasTest
	cleanupSandbox(project)
	console.log(
		`  => ${pass ? "PASS" : "FAIL"} | turns=${turns} in=${inSum} cached=${cachedSum} out=${outSum} hasRisk=${hasRisk} hasTest=${hasTest}`,
	)
	return { name: "interrupt_and_resume", pass, turns, inSum, cachedSum, outSum }
}

async function testForceSendSteering() {
	console.log("\n=== [2/3] Live Force-Send / Mid-Flight Steering ===")
	const project = createSandboxProject(kokoRiskEdgeCase.files)
	const sessionId = `live-steer-${Date.now()}`
	const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
		{ role: "system", content: SYSTEM_PROMPT },
		{
			role: "user",
			content: `Inspect server/risk.ts and prepare to add 'cmd+shift+q': 'logs you out' to DANGER_KEYS.`,
		},
	]
	let inSum = 0
	let outSum = 0
	let cachedSum = 0
	let completed = false
	let turns = 0

	// Turn 1
	const t1 = await runStep(messages, project, sessionId)
	turns++
	inSum += t1.inTok
	outSum += t1.outTok
	cachedSum += t1.cachedTok
	console.log(`  T1 (initial): tools=${JSON.stringify(t1.toolNames)}`)

	// Force-send steering message redirecting the task mid-flight
	messages.push({
		role: "user",
		content:
			"<user_message>\n[STEERING] Also trim whitespace around '+' in normKey in server/risk.ts, and skip editing test files for now. Finish both server/risk.ts changes and call attempt_completion.\n</user_message>",
	})

	for (let i = 0; i < 6 && !completed; i++) {
		const step = await runStep(messages, project, sessionId)
		turns++
		inSum += step.inTok
		outSum += step.outTok
		cachedSum += step.cachedTok
		completed = step.completed
		console.log(`  T${turns} (post-steer): tools=${JSON.stringify(step.toolNames)} completed=${step.completed}`)
	}

	const riskTs = project.files["server/risk.ts"] || ""
	const hasDangerKey = riskTs.includes("cmd+shift+q")
	const hasTrim = riskTs.includes(".trim()") || riskTs.includes("\\s")
	const skippedTests = project.files["test/risk.test.ts"] === kokoRiskEdgeCase.files["test/risk.test.ts"]
	const pass = completed && hasDangerKey && hasTrim && skippedTests
	cleanupSandbox(project)
	console.log(
		`  => ${pass ? "PASS" : "FAIL"} | turns=${turns} in=${inSum} cached=${cachedSum} out=${outSum} dangerKey=${hasDangerKey} trim=${hasTrim} skippedTests=${skippedTests}`,
	)
	return { name: "force_send_steering", pass, turns, inSum, cachedSum, outSum }
}

async function testConcurrentMultiAgent() {
	console.log("\n=== [3/3] Live Concurrent Multi-Agent Isolation ===")
	const projA = createSandboxProject(kokoRiskEdgeCase.files)
	const projB = createSandboxProject(kokoEnvReloadBug.files)
	const origEnvA = projA.files["server/env.ts"]
	const origRiskB = projB.files["server/risk.ts"]

	async function runAgent(
		label: string,
		project: ReturnType<typeof createSandboxProject>,
		prompt: string,
		sessionId: string,
	) {
		const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
			{ role: "system", content: SYSTEM_PROMPT },
			{ role: "user", content: prompt },
		]
		let inSum = 0
		let outSum = 0
		let cachedSum = 0
		let completed = false
		let turns = 0
		for (let i = 0; i < 7 && !completed; i++) {
			const step = await runStep(messages, project, sessionId)
			turns++
			inSum += step.inTok
			outSum += step.outTok
			cachedSum += step.cachedTok
			completed = step.completed
			console.log(`  [${label}] T${turns}: tools=${JSON.stringify(step.toolNames)} completed=${step.completed}`)
		}
		return { completed, turns, inSum, outSum, cachedSum }
	}

	const [resA, resB] = await Promise.all([
		runAgent(
			"Agent-A",
			projA,
			`Add 'cmd+shift+q': 'logs you out' to DANGER_KEYS in server/risk.ts and call attempt_completion.`,
			`live-agentA-${Date.now()}`,
		),
		runAgent(
			"Agent-B",
			projB,
			`In server/env.ts, track \`seen\` mtime and \`fromFile\` per resolved file path so calling loadEnv(fileA) then loadEnv(fileB) does not collide, then call attempt_completion.`,
			`live-agentB-${Date.now()}`,
		),
	])

	const aOk = resA.completed && (projA.files["server/risk.ts"] || "").includes("cmd+shift+q")
	const aIsolated = projA.files["server/env.ts"] === origEnvA
	const bOk =
		resB.completed &&
		((projB.files["server/env.ts"] || "").includes("Map") ||
			(projB.files["server/env.ts"] || "").includes("Record"))
	const bIsolated = projB.files["server/risk.ts"] === origRiskB
	const pass = aOk && aIsolated && bOk && bIsolated

	cleanupSandbox(projA)
	cleanupSandbox(projB)
	console.log(
		`  => ${pass ? "PASS" : "FAIL"} | A(turns=${resA.turns}, ok=${aOk}, isolated=${aIsolated}) B(turns=${resB.turns}, ok=${bOk}, isolated=${bIsolated})`,
	)
	return {
		name: "concurrent_multi_agent",
		pass,
		turns: resA.turns + resB.turns,
		inSum: resA.inSum + resB.inSum,
		cachedSum: resA.cachedSum + resB.cachedSum,
		outSum: resA.outSum + resB.outSum,
	}
}

async function main() {
	console.log(`Live Flows Test Suite — Model: ${MODEL}`)
	const r1 = await testInterruptAndResume()
	const r2 = await testForceSendSteering()
	const r3 = await testConcurrentMultiAgent()
	const results = [r1, r2, r3]
	const passed = results.filter((r) => r.pass).length
	console.log(`\n=== Summary: ${passed}/${results.length} PASSED ===`)
	for (const r of results) {
		const hit = r.inSum > 0 ? ((r.cachedSum / r.inSum) * 100).toFixed(1) : "0.0"
		console.log(
			`  ${r.pass ? "✅" : "❌"} ${r.name}: turns=${r.turns} in=${r.inSum} cached=${r.cachedSum} (${hit}%) out=${r.outSum}`,
		)
	}
	process.exit(passed === results.length ? 0 : 1)
}

main().catch((e) => {
	console.error(e)
	process.exit(1)
})
