# Change Log

All notable changes to the "Mirror VS" extension will be documented in this file.

## [1.1.2] - 2026-12-19

### New bundled skill: `immersive-section`

- Merges the `unslop` design pass and the `immersive-section` 3D build guide into one skill, shipped as a new predefined pack (`src/predefined-skills/immersive-section/`). The existing `unslop` pack is untouched.
- Part 1 builds a scroll-driven 3D section; Part 2 unslops an existing screen. Both share the same `references/` (signs, tokens, visuals, refs, rtl, cjk, effects) and `scripts/` (snapshot, story).
- Both upstream licenses and credits are kept (`LICENSE-UNSLOP-CC-BY-4.0`, `LICENSE-IMMERSIVE-SECTION`, `UPSTREAM.md`).

### Auto-condense on provider context-length errors

- **`context_length_exceeded` is now detected on any provider**: a custom OpenAI-compatible proxy wraps the upstream 400 into a plain `Error` and drops `.status`/`.code`, so the existing OpenAI/OpenRouter/Anthropic checks all missed it and the raw error was surfaced to the user. Detection now also matches the canonical `context_length_exceeded` code in the error message, regardless of nesting.
- **Forced context reduction actually reduces**: after a provider rejects a request for exceeding its context window, `manageContext` is called with `forceContextReduction: true`, bypassing the local token-estimate and threshold gates. Previously a proxy whose real limit is smaller than the configured `contextWindow` left the local estimate under every threshold, so the conversation was returned unchanged and the same oversized payload was retried three times.

### Harness fixes from a real session

- **Workspace file tree no longer dumps `node_modules/`**: ripgrep treats any positive glob as an include allowlist and the last matching glob wins, so the catch-all `**/*` pushed after the exclusions re-included `node_modules` and `dist` and pushed `src/` past the file limit. The catch-all now comes first, before every exclusion.
- **FINDINGS no longer records false "Command failed" entries**: failure detection now keys off the reported exit code when present, so a command that exited 0 is never recorded as failed just because its output mentions "error" (a log line, a grep match, `yarn-error.log`). Only strong diagnostic markers are used when no exit code is available.
- **`execute_command` no longer reports empty output**: when `onCompleted` fires with an empty string (shell-integration end marker arriving before the last chunk), the tool falls back to the output accumulated from `onLine`.
- **head/tail pipe guard scoped to long-running commands**: `cat file | head`, `grep ... | head`, and `cd src && grep ... | head` are allowed; only genuinely long-running producers (builds, tests) are blocked.
- **Verification budget guidance**: the prompt now tells the model to verify once with the cheapest check, stop iterating on a verification workaround that fails twice for environment reasons, and clean up temporary verification artifacts before completing.

### Faster path from reading to implementing

- **`code` mode instructions rewritten**: the rigid "review the Workspace Pulse before making changes" rule is replaced with guidance to orient from the Workspace Pulse and the request, gather only the context needed, reuse evidence already in the conversation, and move to implementation once the change point is clear — asking only when an unresolved decision would materially change the outcome.
- **`codebase_search` no longer forced first**: the "CRITICAL: you MUST use this tool FIRST" mandate is replaced with guidance to choose the search path that best fits the question (semantic search for conceptual work, direct search for a known symbol, filename, or exact string).
- **`read_file` description softened**: reuse content already in context and avoid overlapping reads unless the file may have changed or the missing section matters; move from inspection to editing as soon as the relevant change is clear.

### Chat scroll & panel fixes

- **Sent / queued message anchors on top reliably**: the send path no longer races the anchor with a scroll-to-bottom, and the anchor now routes through the scroll lifecycle's `navigateToIndex` so the navigation lock and `USER_BROWSING_HISTORY` phase stop `followOutput` from yanking the view back to the bottom while the response streams. Optimistic user messages now take a timestamp after the follow-up ask they answer, so the anchor lands correctly.
- **Thought / working panel no longer taller than its content**: the `ChatRow` default case no longer emits a `paddingTop: 10` spacer for empty or whitespace-only `say` messages (including streaming chunks), and empty rows collapse via `empty:hidden`, so long-running WorkGroupRow panels size to their content instead of accumulating blank space up to `max-h-72`.

### Tool fixes

- **`record_finding` now works**: the native tool-call parser had no `record_finding` case, so `nativeArgs` was never built and every call failed with "missing nativeArgs". Added the case to both the partial- and final-argument switches.
- **Removed the file-edit-while-command-running guard**: `BaseTool` no longer blocks file mutations while a terminal command is running; the command callback still wakes the task, and edits are no longer rejected pre-emptively.

## [1.1.1] - 2026-12-10

### Harness intelligence (from real-session analysis)

Two real sessions were analysed (`temp/mirror_task_dec-9-*.md`, `temp/mirror_task_dec-10-*.md`; the latter cost **$2.21**). The dominant failure was **re-derivation**: one conclusion ("customers.user_id is never set, so portal login is impossible") was independently re-derived ~35 times across 69k lines. Secondary failures: 279 `read_file` calls with one file read ~40 times, forced re-reads caused by the read-dedup notice returning no content, and turns spent guessing whether a "sanitized" diff had modified a file.

- **Findings scratchpad (`record_finding` tool)**: the model records a fact once and it is injected into every later turn under `FINDINGS (already established — do not re-derive)`. Deduplicated by key, capped at 20 entries, oldest dropped first.
- **Read-dedup returns a digest**: instead of a bare "superseded" notice, the folded result now carries line count, exported symbols, and key line anchors, so the model can decide whether a re-read is genuinely needed.
- **Read budget nudge**: after 3 reads of the same path, the tool result appends a nudge that the content is already in context.
- **Sanitized diff states the outcome explicitly**: a rejected diff now reports `THE FILE WAS NOT MODIFIED — '<path>' is unchanged on disk. Do not verify it.` The write path already returned before writing; the message was the problem.
- **Prompt rules**: no honorifics or flattery; answer question-shaped asks before implementing; ask one clarifying question when a request is materially ambiguous; no "Let me check…" narration; create a todo list before the third tool call; never re-read a file already read.

### Benchmarks

New `src/__tests__/sandbox/harness-sota.spec.ts` — 8 deterministic benchmarks against a mock model, no API cost. Report written to `src/__tests__/sandbox/output/harness-sota/report.md`.

| ID  | Benchmark                                 | Baseline | Improved | Target |
| --- | ----------------------------------------- | -------- | -------- | ------ |
| B1  | Re-derivation of established facts        | 36       | 3        | ≤3     |
| B2  | Re-reads after a dedup hit                | 2        | 1        | ≤1     |
| B3  | Corrupted files after a rejected diff     | 1        | 0        | 0      |
| B4  | Clarifying turns on a question-shaped ask | 0        | 1        | ≥1     |
| B5  | Honorifics and flattery                   | 8        | 0        | 0      |
| B6  | Reads of a single file                    | 40       | 5        | ≤5     |
| B7  | Tool calls before the todo list           | 50       | 2        | ≤3     |
| B8  | Reminder cost over 30 turns (chars)       | 24,270   | 1,737    | ≤4,854 |

### Safety

- **`autonomousAllowAllCommands` setting**: an explicit opt-in that lets autonomous mode auto-approve risky commands (history rewrites, force-push, hard reset, recursive deletes, writes inside VCS metadata) and git commands. Defaults to `false`, so destructive operations still require confirmation unless the user deliberately enables it. The toggle only appears in Settings when Autonomous Mode is on.

- **Risky-command classifier**: destructive commands are now classified by intent, not by exact string match, and always require explicit confirmation — including in autonomous mode. The rule set is data-driven and user-extensible via settings (`disabled` rule ids and `extra` rules), so equivalent commands cannot bypass a block. Covers history rewrites, force-push, hard reset, untracked-file cleaning, force branch delete, ref delete, reflog expiry, immediate prune, recursive deletes outside temp paths, writes inside VCS metadata, database drops, recursive permission changes, and raw disk writes.
- **Generic checkpoint before destructive actions**: before any risky command, a restorable checkpoint is captured (a verified bundle in a VCS repo, or a path/size snapshot otherwise). Afterwards the state is diffed and, on damage, a restore hint is surfaced. This replaces the previous single-tool-specific guard and works for any command.
- **Argument linter hook**: a data-driven validation layer catches generic argument-shape mistakes before execution — e.g. a flag that expects an inline expression being given a filesystem path, or a long command piped into `tail`/`head`. Rules can be disabled or extended.
- **Review-pass policy setting**: risky actions can be reviewed before execution according to a setting (`off` / `ask` / `always`) rather than hardcoded model names.

### Token reduction

- **Per-line preview cap**: terminal output previews cap each line at 300 characters (configurable) and annotate the truncation with the measured length. The cap applies to every long line regardless of content; the full output remains available in the artifact.
- **Reminders only when needed**: the full reminder table is sent only when it changed, after a resume, or after context condensation. Otherwise a single compact line is sent.
- **Section-level skill loading**: skill selection returns the preamble plus a heading index, and sections load on demand. Critical-rule sections (Golden Rules, Safety, Critical Rules, etc.) are always included in the summary regardless of position.
- **Findings-preserving compaction**: condensation now explicitly preserves identifiers, hashes, counts, backup locations, and decisions while dropping raw logs.

### Speed

- **Shell wrappers**: pipelines run with `pipefail` where supported so a failing stage is not masked, and non-interactive commands get `/dev/null` stdin so they fail fast instead of blocking.
- **Stall diagnostics**: a stalled command is diagnosed specifically — likely waiting for input, or a pipe deadlock — with the prompt text surfaced when present.
- **Shell detection**: the shell is detected once per session and described in the system prompt so the model writes compatible syntax.

### Removed

- The built-in `scan_repo` and `rewrite_history` tools and the hardcoded skill templates were removed from core. The scan workflow now ships as the `repo-content-scan` skill, and history rewrites are covered by the generic checkpoint and confirmation path.

### Measured impact

| Metric                         | Before                     | After                     |
| ------------------------------ | -------------------------- | ------------------------- |
| Base system prompt             | 19,851 chars (~4,963 tok)  | 19,272 chars (~4,818 tok) |
| Reminders over 30 turns        | 24,270 chars (~6,068 tok)  | 1,737 chars (~434 tok)    |
| Three 20 KB single-line dumps  | 60,000 chars (~15,000 tok) | 1,047 chars (~262 tok)    |
| 30-turn sample total           | ~21,068 tok                | ~696 tok                  |
| Classify + lint (100 runs)     | —                          | 2 ms                      |
| Checkpoint + diff (50 commits) | —                          | 135 ms                    |

## [1.0.7] - 2026-10-29

### Fixes & Enhancements

- **Model Vision Support Validation & Safe Fallback**:
    - Fixed provider metadata for DeepSeek-V4/V4.1, GLM, and MiMo models on Relace (`supportsImages: false`), preventing HTTP 400 Bad Request rejections during task execution and conversation condensing.
    - Added defense-in-depth sanitization in `BaseOpenAiCompatibleProvider` to convert any accidental image payloads to text placeholders for non-vision endpoints.
    - Added an inline warning badge in the chat input area when images are attached to a model that does not support images.
    - Added an interactive confirmation modal on send/enqueue: prompts the user if they wish to proceed without images or cancel to switch to a vision model, preserving input text and attachments on cancel.
- **Session History Single-Click & Ghost Session Deletion Fixes**:
    - Fixed double-click requirement and glitching on action buttons (New Tab, Delete Session, Delete Tab): completely decoupled the session expand/collapse trigger from the action button container and eliminated focus-cancelling `preventDefault` handlers and Virtuoso ResizeObserver hitbox desync.
    - Fixed empty "Session 1" resurrecting after deletion: blank/draft tasks with 0 user messages are no longer persisted to `taskHistoryStore`, and deleting all tasks in an active session cleans up `sessionNames` and resets chat state without creating ghost history entries.

## [1.0.6] - 2026-10-23

### Improvements & Cost Optimization

- **Dedicated Context Compression Provider & Model Routing**:
    - Users can now configure a dedicated, lightweight, and cost-effective provider and model (e.g. Relace `deepseek-flash`, Google `gemini-2.5-flash`, etc.) specifically for conversation context condensation and auto-compaction.
    - Preserves high-tier frontier model budget for active coding and reasoning while cutting context condensation latency and cost by up to 90%.
    - Fully configurable in Settings with automatic fallback to the active task provider/model if unconfigured.
- **Superseded Historical `read_file` Folding**:
    - Pruning logic automatically identifies historical `read_file` results that have been superseded by subsequent reads or file edits and folds them into minimal 1-line reference stubs within quantized blocks.
    - Strictly aligned with quantized block pruning (`pruneBlockSize = 6`) to preserve byte-for-byte prompt prefix caching across turns without incurring cache-write penalties.
- **Inference Providers Expansion & Dropdown UX**:
    - Added out-of-the-box support for Relace, Cohere, Hyperbolic, Nebius, Novita, Perplexity, Scaleway, SiliconFlow, Together, Upstage, and Yi providers.
    - Refined Settings UI model picker and fixed change detection / unsaved state tracking across all providers.

## [1.0.5] - 2026-10-16

### Improvements & Fixes

- **Chat Window Terminal Full Command Expansion**:
    - Clicking on terminal commands in the chat window expands them from a 1-liner (`truncate`) to the full multi-line wrapped command (`whitespace-pre-wrap break-all`).
    - Added an interactive shell header with prompt `~ $`, selectable text, and a 1-click copy button.
    - Updated `BatchCommandExecution` and `TerminalCallbackNudge` with matching full command view on click.
- **Terminal "Waiting for Callback" Indicators in Chat**:
    - When an execution moves to the background or the agent waits for a command callback, the chat window terminal displays an active `Waiting for callback...` state with pulsing amber indicators and an inline abort button instead of falsely showing `Ran`.
    - Integrated `WaitingForCallbackBanner` in the chat window above the prompt area with command display, 1-click full command expansion, and abort capability.
- **Background Editing Focus Isolation**:
    - Suppressed automatic diff review (`vscode.diff`) and notification popups during background edits (`PREVENT_FOCUS_DISRUPTION`), ensuring uninterrupted workflow without unexpected editor tabs opening.
- **Pluggable Core Agent Infrastructure**:
    - Enhanced `@mirror-vs/core` standalone packaging, exports, and module resolution for non-VSCode environments.
- **Protected Paths & Configuration Unblocking**:
    - Removed `.vscode/**` from `PROTECTED_PATTERNS` so developer configurations like `.vscode/settings.json`, `.vscode/launch.json`, and `.vscode/tasks.json` can be managed and edited without being blocked.
- **Terminal Callback Nudge & Parsing Robustness**:
    - Resolved duplicate command rendering in `TerminalCallbackNudge` by strictly enforcing single-line truncation in headers and scrollable expanded previews.
    - Upgraded parsing delimiters to support arbitrary quotes, subcommands, and pipes, and stripped internal system prompt instructions from user UI.
- **Queued Message Draining & Task Completion Safety**:
    - Resolved race condition where force-sent queued messages were ignored upon task completion; `AttemptCompletionTool` now drains in-between and queued messages before completing so all user instructions are executed.
    - Synchronized queue state with webview immediately upon force-sending.

## [1.0.4] - 2026-10-15

### Improvements & Fixes

- **Quantized Block Pruning for Prompt Caching**:
    - Replaced single-turn sliding cutoff in `pruneHistoricalToolResults` with quantized block pruning (`pruneBlockSize = 6`).
    - Keeps the historical conversation prefix byte-for-byte identical in cache across consecutive turns (turns 13–17, 19–23, etc.), preventing continuous cache eviction and the 1.25× cache write surcharge on every request after turn 12.
    - Slashes multi-turn input token costs by up to 80% while sustaining >90% prefix cache hit rates on Anthropic, Gemini, and OpenAI.
- **Multi-Tab Cache Isolation**:
    - De-volatilized sibling session context in `getEnvironmentDetails`: omitted from intermediate turns (turns 2..N) and stabilized on initial turns.
    - Concurrent tasks and background tabs can now stream or transition states without invalidating the prompt prefix cache of active tabs.
- **Active Sibling Tab Content Sharing & Deep Inspection**:
    - Enhanced `read_session_context` with `target_task_id` for deep inspection of any sibling tab (original prompt/goal, execution status, todo checklist, files modified, and latest findings/conclusions).
    - Added active knowledge broadcasting (`share_note`), allowing tabs to broadcast findings, decisions, and schema changes to all sibling tabs immediately without waiting for task completion or context condensing.
- **SSH Connection Multiplexing & Reconnection Stability**:
    - Resolved reconnection rate limiting with OpenSSH connection multiplexing (`ControlMaster`, `ControlPath`, `ControlPersist`) and socket keepalives.
    - Added stream degeneration detection to prevent repetitive diff degeneration and autoregressive context poisoning loops.

## [1.0.3] - 2026-10-14

### Improvements & Fixes

- **Multi-Tab Checkpoint Isolation**:
    - Scoped checkpoint saves, diffs, and restores to the specific files edited or created by the current task/tab.
    - Replaced global `git clean -df` and `git reset --hard` during checkpoint restore with per-file restore (`git checkout <commit> -- <file>`) and targeted deletion of files created after the checkpoint by the current task.
    - Changes made by other open tabs and untracked files from concurrent tasks are now completely preserved when restoring a checkpoint in any tab.
- **Prefix KV Cache Immutability & OpenRouter Sticky Routing**:
    - Gated intermediate environment details to omit unchanging static blocks (`Current Mode`, `Visible Files`, `Open Tabs`, `Current Time`), preserving prompt prefix byte-for-byte across turns.
    - Transmitted `session_id: metadata.taskId` to OpenRouter to enable provider sticky routing, unlocking up to 92.7% turn-over-turn cache hit rates and 90% input token cost reduction.
    - Expanded model prefix caching detection across all date-stamped and provider-prefixed model IDs (`anthropic/*`, `google/*`, `deepseek/*`, `openai/*`).
- **SOTA Frontier Benchmark Suite**:
    - Added high-difficulty real-world stress test scenarios: `long_log_diagnostics` (1,000+ line compilation log), `massive_multi_module_migration` (8-file architectural refactor), `complex_state_machine_audit` (concurrency races & timer leaks), and `long_output_generator` (exhaustive protocol test suite).
    - Added automated SOTA grading (A+ / Frontier A / Competent B) and cache economy metrics to sandbox analysis and HTML reporting.
- **Anti-Looping Engine & Active Memory Retention**:
    - Expanded active turn retention in `pruneHistoricalToolResults` from 3 to 12 turns, preventing premature file folding during multi-file exploration.
    - Removed loop-inducing prompts (`"Call tool again"`) from historical folded outputs.
    - Upgraded `ToolRepetitionDetector` to track cyclic loops across periods 2 through 8 (catching 5-step alternating cycles on turn 2 of the repeat) with an expanded 64-call buffer.
    - Neutralized false failure flags in `SwitchModeTool` when switching to the already active mode, preventing model regression into re-reading.
    - Added explicit anti-re-reading and loop prevention rules to the system prompt.
- **Keyboard Shortcut Refinement**:
    - Disabled `Ctrl+Shift+N` / `Cmd+Shift+N` for new session so it no longer hijacks or conflicts with VS Code's native New Window shortcut. (Use `Ctrl/Cmd+N` or `Ctrl/Cmd+T` for new tabs, or the Command Palette for new sessions).

## [1.0.2] - 2026-10-13

### Improvements & Fixes

- **Marketplace Compliance**:
    - Resized all extension icons and logos to 512x512 pixels to comply with Visual Studio Marketplace max 1024x1024 dimension requirement.
- **Model Efficiency & Token Transfer**:
    - Enhanced agent prompt efficiency rules (`ACTION-FIRST`, `NO VERIFICATION READS`, `IMMEDIATE COMPLETION`) to prevent preliminary conversational rambling, redundant file re-reads, and unnecessary post-edit verification reads.
    - Slashed turn counts and token spend for small/fast models by over 90% without compromising execution accuracy.
- **Terminal & Background Stability**:
    - Stabilized background terminal tracking and execution callbacks across active sessions.

## [1.0.1] - 2026-10-12

### Improvements & Fixes

- **Multi-Tab Stream Stability**:
    - Fixed stream cut-offs when working across multiple tabs simultaneously: backgrounded active tasks are parked instead of aborted during tab switches.
    - Scoped `cancelTask` requests to target specific task IDs instead of terminating whichever task is currently active on top of the stack.
    - Isolated terminal instances per task to prevent concurrent tasks from claiming or hijacking each other's terminals.
    - Added retry resiliency for transient socket drops (`socket hang up`, `ECONNRESET`, `premature close`, `fetch failed`) during concurrent multi-tab model streaming.
- **Terminal Fallback & Progress Tracking**:
    - Added a 90-second fallback progress notice for long-running terminal executions that haven't returned a callback, alerting the model with runtime duration, line/byte counts, and output status.
    - Continuous terminal log persistence (`storageDir/cmd-${executionId}.txt`) so full logs can be inspected via `read_command_output` with `artifact_id` without re-running commands.
    - Live progress details formatted in terminal callbacks and expandable within the webview UI.

## [1.0.0] - 2026-10-07

### Official 1.0.0 Public Release

- **Ultra-Compact Action Rows & Modern IDE UI**:
    - Re-engineered chat rows into streamlined, single-line collapsible action items (`Explored N files >`, `Edited TS file.ts +X -Y`, `Ran command >`).
    - Added dedicated file extension badges (`TS`, `JS`, `JSON`, `PY`, etc.) with real-time green/red git diff statistics.
    - Sleek dark terminal box container for terminal command output with copy and expand/collapse support.
    - Compacted padding, margins, and message bubbles across the entire webview to eliminate wasted vertical scroll space.
- **Collapsible Chat History & Sticky Prompt HUD**:
    - Multi-paragraph user messages in chat history collapse into compact 3-line previews with a click-to-expand toggle, keeping threads scannable.
    - Context-aware sticky HUD: pinned active prompt header at top and instant "Next prompt" jump pill at bottom.
- **Unified Action Dock & Clean Controls**:
    - Contextual action dock cleanly presenting "Start New Task", "Resume Task", and "Terminate" when appropriate without duplicating floating scroll controls.
    - Streamlined floating HUD with "Jump to bottom" and "Checkpoint" shortcuts.
- **Accurate File Changes Panel & Diff Review**:
    - Precise file change tracking and intuitive "Accept All" and "Reject All" controls with verified file content diffs.
- **Thinking Loop Watchdog & Stream Safeguards**:
    - Real-time sentence repetition detection wired directly into model reasoning / thinking streams (`reasoningMessage`).
    - Added a 120-second continuous reasoning watchdog that gracefully interrupts runaway model monologues and prompts immediate tool execution.
- **Generalized N-Step Tool Repetition Detector**:
    - Expanded cycle detector to identify 2-step (`A→B`), 3-step (`A→B→C`), and 4-step (`A→B→C→D`) tool loops with a 16-call history buffer.
- **Enterprise & Marketplace Compliance**:
    - Comprehensive audit of all manifest dependencies, security configurations, telemetry disclosures, and licenses for public marketplace readiness.

## [0.9.10] - 2026-10-06

### Session Tab Isolation & Welcome UX

- **Session Isolation & Tab Stacking Fix**:
    - Ensured closing tabs or switching sessions properly cleans up in-memory tasks (`clearOtherSessionTasks`), preventing tasks from previous sessions from lingering or stacking.
    - Preserved browser-like 0-tab behavior within the current active session without accidentally jumping to older sessions when closing the last tab.
- **Empty State "Start a New Chat" Action**:
    - Added an intuitive "Start a New Chat" welcome card with a "New Tab" button in `ChatWelcomeContent` for empty session states.
- **Release Announcement**:
    - Updated announcement popup trigger (`oct-2026-v0-9-10`).

## [0.9.9] - 2026-10-01

### Anti-Repetition & Infinite Loop Protection

- **Provider Stream-Level Token Degeneration Detection**:
    - Integrated `StreamDegenerationDetector` into the OpenRouter streaming loop to catch single-token and short n-gram runaway loops immediately at the stream layer, gracefully terminating repetitive output before wasting tokens and context window.
- **Broader Open-Source Model Penalty Tuning**:
    - Expanded `frequency_penalty` (0.1–0.15) and `presence_penalty` (0.1) across all repetition-vulnerable open-source models (DeepSeek, Llama, Qwen, Mistral, Gemma, etc.) in both `createMessage` and `completePrompt`.
- **OpenRouter DeepSeek Model Stabilization**:
    - Automatically applies `defaultTemperature: 0.3` (instead of 0) and `frequency_penalty: 0.15` + `presence_penalty: 0.1` to all DeepSeek models (`deepseek/deepseek-v4-flash-0731`, `deepseek-chat`, `deepseek-v3`, etc.) on OpenRouter, preventing greedy sampling degeneration into infinite text and tool loops.
- **In-Stream Sentence Repetition Detection**:
    - Real-time sentence and line repetition watchdog in `TaskMainLoop` that monitors assistant streaming output.
    - Gracefully halts runaway text loops and prompts the user or model to proceed with the next step or attempt completion.
    - **Markdown Tables & Formatting Exemption**:
        - Strictly exempts markdown table rows and headers (`|`), table creation formatting (`------`), ASCII borders (`+---+`), divider lines (`---`, `===`, `***`), and code blocks to avoid false positives during legitimate tabular outputs.
- **Parallel Read Batching Repetition Guard**:
    - Integrated tool repetition validation into `executeReadBatch` so batched read tools (`read_file`, `search_files`, `list_files`) cannot loop on repeated identical operations.
- **Alternating Tool Loop Detection**:
    - Enhanced `ToolRepetitionDetector` to detect 2-step alternating cycles (A ➔ B ➔ A ➔ B ➔ A ➔ B) across turns, preventing cyclic tool execution loops.
- **Release Announcement**:
    - Refreshed announcement popup trigger (`oct-2026-v0-9-9`) to highlight new stability protections.

## [0.9.8] - 2026-09-30

### Settings Page Revamp & Responsive Layout

- **Three Distinct Settings Modes**:
    - **⚡ Free Mode**: Clean, streamlined view for zero-cost AI models. Features a compact Provider API Keys section with auto-save and masked inputs, followed by a dynamic, collapsible Model Pool grouped by provider. Completely eliminated redundant duplicate model selection dropdowns.
    - **Simple Mode**: Redesigned essential settings view (renamed from "Normal") focusing purely on daily driver essentials — primary API keys, default model choice, sound effects, and telemetry — without visual overwhelm.
    - **Advanced Mode**: Full granular control across all 16 configuration sections (Telemetry, System Prompts, Context, Terminal, Features, Browser, etc.).
- **Header & Responsive Sidebar Improvements**:
    - Clean, modern header with a sleek 3-way segmented mode switch (⚡ Free | Simple | Advanced) and prominent Done/Save actions.
    - Responsive Advanced sidebar: smoothly collapses to an icon-only navigation bar with native tooltip labels when panel width is narrow (< 320px), preventing text wrapping or layout overflow.
    - Improved responsive padding and layout resilience for narrow panels across all three modes.

## [0.9.7] - 2026-09-29

### Free Models Resilient Auto-Failover & Multi-Provider Routing

- **True Multi-Provider Free Routing & Dynamic Failover**:
    - Upgraded `FreeRouterHandler` from single-provider OpenRouter routing to true cross-provider multi-model routing. Dynamically detects and incorporates free models from all configured free providers:
        - **Groq** (`llama-3.3-70b-versatile`, `deepseek-r1-distill-llama-70b`, `llama-3.1-8b-instant`)
        - **Cerebras** (`llama-3.3-70b`, `llama3.1-8b`)
        - **NVIDIA NIM** (`meta/llama-3.3-70b-instruct`, `deepseek-ai/deepseek-r1`, `nvidia/llama-3.1-nemotron-70b-instruct`)
        - **SambaNova** (`Meta-Llama-3.3-70B-Instruct`, `DeepSeek-R1-Distill-Llama-70B`)
        - **Google Gemini** (`gemini-2.5-flash`, `gemini-2.0-flash`)
        - **OpenRouter Free Tier** (10 curated zero-cost models)
    - If any provider encounters rate-limiting (429), quota exhaustion (402), or network hangs, the router automatically fails over to the next provider and model in the pool seamlessly.
- **Selective Free Models Pool & Filtered Chat Dropdown**:
    - Settings now dynamically displays only models whose provider API key is added (Groq, Cerebras, NVIDIA NIM, SambaNova, Gemini, OpenRouter).
    - Added checkboxes to select or deselect any model with instant "Select All" and "Deselect All" controls.
    - The chat model selector dropdown strictly displays only user-selected models, removing unselected or deselected models from view.
    - Free Auto-Router strictly routes requests exclusively across the user-selected models.
- **Automatic Failover for Hangs & Timeouts**:
    - Added an initial connection watchdog (25s) and per-chunk watchdog (35s) that monitors streaming models. If a free-tier model stops responding or hangs indefinitely, the router immediately catches the timeout, places the failing model into circuit-breaker cooldown, and automatically routes to the next healthy candidate in the free pool without failing the task.
- **Pre-Token Chunk Buffering & Clean Recovery**:
    - Buffers initial stream chunks until substantive content or reasoning is generated. If an upstream error (HTTP 429, 402, 404, 500, 502, 503, 504, 520–529, empty response, or streaming error chunk) occurs before content is yielded, the router catches it cleanly and fails over to the next candidate model invisibly.
- **HTTP 410 / Account Permission Failover & Provider-Wide Cooldown**:
    - Added detection for HTTP 410 Gone (missing Public API Endpoints permission or unverified developer accounts, common on NVIDIA NIM), 403 Forbidden, and endpoint errors.
    - When an account-level entitlement error occurs on a provider, Free Router cools down all models associated with that provider prefix to eliminate round-trip latency and seamlessly auto-routes to the next free provider (Groq, Cerebras, SambaNova, Gemini, OpenRouter).
    - Enriched NVIDIA NIM error messaging to provide actionable resolution steps (account verification on build.nvidia.com) while keeping Free Auto-Router fully resilient.
- **Usage-Only / Empty Response Detection & Main Loop Auto-Reroute**:
    - Fixed stream completion checking to guarantee failover when a model produces 0 substantive text/tool tokens (even if usage metadata was emitted by the provider), preventing `MODEL_NO_ASSISTANT_MESSAGES` retry loops.
    - Added defense-in-depth in `TaskMainLoop`: if an empty response or stream failure occurs under Free Router, the failing model is immediately placed into cooldown so that any task-level retry automatically reroutes to a working free model.
- **Verified 100% Free Model Pool**:
    - Live verified all models in the Free Router pool against OpenRouter specifications to ensure $0 prompt and $0 completion pricing.
    - Updated pool with active models: `google/gemma-4-31b-it:free`, `google/gemma-4-26b-a4b-it:free`, `qwen/qwen3.8-27b:free`, `cohere/north-mini-code:free`, `nvidia/nemotron-3-ultra-550b-a55b:free`, `nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, `nvidia/nemotron-3-super-120b-a12b:free`, `thinkingmachines/inkling:free`, and `poolside/laguna-s-2.1:free`.
    - Removed decommissioned models (`z-ai/glm-5.2:free`, `nex-agi/nex-n2.5-pro:free`) that triggered 404 endpoint errors.

### Dedicated `⚡ Free` Mode in Settings & Chat

- **Dedicated Free Mode in Settings (`⚡ Free`)**:
    - Added a dedicated Free Mode in Settings accessible via the header switcher pill (`[ ⚡ Free | Normal | Advanced ]`).
    - In Free Mode, all free-tier providers are displayed in a clean, unified view:
        - Quick links to generate free API keys (Groq, Cerebras, NVIDIA NIM, Gemini, SambaNova, OpenRouter).
        - API key inputs with show/hide password toggles that securely store keys in `SecretStorage`.
        - Model selection dropdowns for each provider's free models.
        - One-click "Start Using" buttons to immediately activate that provider and model.
        - Integrated "Start Using Auto-Router" button for multi-provider automatic failover across all entered keys.
- **Built-in Free Chat Mode (`DEFAULT_MODES`)**:
    - Introduced a dedicated `⚡ Free` mode equipped with full coding capabilities (`read`, `edit`, `command`, `browser`, `mcp`) that operates strictly on zero-cost models and free-tier providers.
- **Automatic Free Profile Activation**:
    - Switching to `⚡ Free` mode automatically provisions and activates a `Free Models (Auto-Router)` profile if no free provider is already configured.

### NVIDIA NIM, Groq & Cerebras Free-Tier Providers

- **NVIDIA NIM Provider (`build.nvidia.com`)**:
    - Added native NVIDIA provider with free trial credits/access to open models including Nemotron 70B, Llama 3.3 70B, DeepSeek R1, and Mistral Large.
- **Groq Provider (`console.groq.com`)**:
    - Integrated Groq with high-speed LPU free tier for Llama 3.3 70B, Llama 3.1 8B, and DeepSeek R1 Distill.
- **Cerebras Provider (`cloud.cerebras.ai`)**:
    - Integrated Cerebras Cloud free tier providing ultra-fast inference on wafer-scale hardware for Llama 3.3 70B and Llama 3.1 8B.
- **Secure Key Storage**:
    - Registered `nvidiaApiKey`, `groqApiKey`, and `cerebrasApiKey` in `SECRET_STATE_KEYS` with VS Code `SecretStorage`.

## [0.9.6] - 2026-09-25

### OpenRouter App Attribution

- **Standardized Attribution Headers**:
    - Added compliant OpenRouter app attribution headers (`HTTP-Referer: https://github.com/ReflectAIs/mirror-vs`, `X-OpenRouter-Title: Mirror VS`, and `X-OpenRouter-Categories: ide-extension,cli-agent`) across all OpenRouter API requests, embedders, image generation, and cloud runtimes while preserving `X-Title` for backward compatibility.
    - Enables accurate tracking in OpenRouter public rankings, model app leaderboards, and developer analytics.

### Free Router Dropdown Selection & Persistence Fix

- **Instant Model Switching from Input Dropdown**:
    - Fixed model resolution in `FreeRouterHandler.getModel()` to prioritize the user's selected `apiModelId` over cached runtime models, allowing seamless model changes directly from the prompt input dropdown without having to navigate to Settings.
    - Fixed an issue where `this.options.apiModelId` was inadvertently overwritten during message streaming, corrupting the user's selected model preference.
- **Backend Configuration Persistence**:
    - Ensured `handleModelChange` persists settings to profile storage and syncs mode config even when `currentApiConfigName` is initially unset (defaulting to `"default"`).
    - Kept active task sticky profile in sync upon model changes to prevent task restarts or mode switching from resetting the chosen model.
- **Frontend Dropdown Sync & Stable Auto-Router Label**:
    - Bound prompt selector directly to active model ID state and stabilized the default option label (`Auto-Router: <Default Model>`) to prevent the auto-router option label from dynamically mirroring selected models.

### File Changes Panel Redesign & Compact Layout

- **Compact Bottom Accessory Placement**:
    - Relocated the file changes review panel from spanning full width across the chat view to a compact pill button aligned directly alongside the `WorktreeSelector` right above the prompt textarea.
    - Uses the same refined glass/pill aesthetic as other bottom accessories, showing the changed file count, `+added -removed` stats badge, and chevron indicator.
- **Compact Floating Review Card & Legibility Fixes**:
    - When expanded, renders as a clean, constrained card (`max-w-[420px]` with max height `240px` and custom scrollbar) rather than taking over the entire bottom viewport.
    - Includes a streamlined header with quick-action "Accept All" button when reviews are active.
    - Added an instant search filter to quickly find modified files across large changesets.
    - Fixed file rows becoming compressed into bare lines when many files are changed, ensuring file names, paths, and status badges remain fully legible.

### Auto-Router Active Model Visibility & Quick Change

- **Quick Change Model Selector in Chat Toolbar**:
    - The chat toolbar's Auto-Router indicator now features an interactive quick-change dropdown (`⚡ Auto-Router: <Model>`), allowing instantaneous switching between free models (Gemma 4 31B, Qwen 3.8 27B, Cohere North Mini Code, Nemotron 3 Ultra, etc.) or pure Auto failover right from the prompt bar without opening settings.
- **Quick Change & Primary Model Control in Settings**:
    - Added a "Quick Change / Preferred Model" dropdown in the Auto-Router settings card, plus one-click "Use Now" and "Reset Auto" buttons on every model in the failover pool table.
    - `FreeRouterHandler` prioritizes user-selected models as first in the pool while seamlessly retaining automatic circuit-breaker failover if the selected model encounters 429/404/503 limits.
- **Live Active Model Display in Chat Toolbar**:
    - The chat toolbar's Auto-Router badge dynamically reflects the exact model actively serving requests, with a rich hover tooltip displaying full model ID and circuit-breaker behavior.
- **Active Model Status & Failover Pool Highlighting in Settings**:
    - The Auto-Router settings view displays an `⚡ Active: <Model Name>` status badge alongside the active model ID.
    - The currently utilized model in the failover pool is highlighted with a gold accent border and a `⚡ Currently in Use` tag.
- **Runtime Active Model Tracking**:
    - `FreeRouterHandler` dynamically tracks active streaming models and candidate switchovers across requests.

### Free Router API Key Persistence Fix

- **SecretStorage Registration for `freeRouterApiKey`**:
    - Fixed an issue where entering a Free Router API key caused it to disappear upon VS Code reload or window refresh. Registered `freeRouterApiKey` in `SECRET_STATE_KEYS` so it is securely persisted in VS Code's `SecretStorage` alongside other provider API keys.

### Terminal Execution & Callback Reliability

- **Unclosed Stream & Piped Command Hang Resolution**:
    - Fixed an issue where commands with pipes (e.g. `cmd | tail`), subshells, or commands lacking VS Code end markers caused terminal processes to hang indefinitely waiting for unclosed streams.
    - Stream iteration in both `TerminalProcess` (VS Code Shell Integration) and `ExecaTerminalProcess` (Background execution) now races stream reading with process exit and execution completion events, ensuring the process always breaks out and completes after a brief drain window.
- **Non-blocking Async Generator Teardown**:
    - Replaced blocking `await asyncIterator.return?.()` with non-blocking cleanup, preventing suspended async generator iterators from deadlocking process termination when streams hang.
- **Split Escape Sequence Detection**:
    - Enhanced VS Code shell integration start marker detection to match against accumulated `preOutput` across chunk boundaries rather than isolated single chunks, preventing false "markers not found" errors when escape sequences arrive split across stream chunks.
- **Shell Integration Timeout Resolution**:
    - Fixed `Terminal.runCommand()` shell integration timeout handling where timed-out terminal instances failed to resolve promises or emit completion events, leaving the UI stuck in the "Running" state.
- **Background & Foreground Callback Watchdog**:
    - Hardened `ExecuteCommandTool` background notification dispatch and completion tracking to trigger reliably when either `completed` or `exitDetails` are available.
    - Added an automatic 2-second completion fallback watchdog following shell execution completion to guarantee callbacks are always returned to the model and UI even if output queuing stalls.

## [0.9.5] - 2026-09-25

### Free Models Auto-Router

- **Automated Free Models Router (`free-router`)**:
    - Introduced a dedicated **"Free Models (Auto-Router)"** provider that dynamically routes tasks across high-capability free-tier models via OpenRouter (`google/gemma-4-31b-it:free`, `qwen/qwen3.8-27b:free`, `cohere/north-mini-code:free`, `nvidia/nemotron-3-ultra-550b-a55b:free`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`, `z-ai/glm-5.2:free`, `nex-agi/nex-n2.5-pro:free`, `thinkingmachines/inkling:free`).
    - **Circuit-Breaker & Real-time Cooldown**: Detects rate limits (HTTP 429), quota limits (HTTP 402), endpoint downtime (HTTP 404 "No endpoints found"), and server outages (HTTP 502/503/504), placing exhausted models into temporary cooldown (configurable, default: 10m) with exponential backoff on repeated failures.
    - **Seamless Task Failover**: If an endpoint is offline or exhausts quota, the router transparently switches to the next healthy candidate in the pool without aborting the task or breaking token streaming.
    - **Automated Routing Enforcement**: Disabled manual model selection in Settings and the Chat input bar when Auto-Router is active, showing a live `⚡ Auto-Router (Free)` status badge instead.

### Performance & Reliability

- **Long Chat Gray Screen Fix (Streaming Render Isolation)**:
    - Decoupled individual `ChatRowContent` components from the global `mirrorMessages` stream, computing row metadata at the virtualized list level in `ChatView`. Historical message rows no longer re-render on incoming streaming tokens, eliminating gray screen freezes and latency spikes in long conversations.
- **Historical Environment Details Folding**:

    - Replaces stale `<environment_details>` blocks in historical conversation turns with lightweight 1-line tombstones, preserving prompt cache continuity while stopping prompt bloat across extended tasks.

- **Parallel Tool Execution**:
    - Enabled concurrent parallel read tool execution (`read_file`, `search_files`, `list_files`, `list_code_definition_names`) reducing multi-read tool latency by ~80%.
- **Token Counter Worker Pool Self-Healing**:
    - Fixed worker recreation bug where worker crashes set pool to `null` and lazy recreation checked `undefined`, permanently disabling parallel token counting.
- **Deterministic Tool Ordering for Prompt Caching**:
    - Alphabetically sorted tool declarations ensuring 100% stable schema serialization and eliminating cache busts across conversational turns.
- **Observation Masking & Historical Tool Result Folding**:
    - Automatically folds stale tool results (>1,200 chars) older than 3 turns into compact line-count tombstones on API projections, slashing conversation token consumption by up to 96% while preserving errors and active turns.
- **Context Condensing Safety Ceiling**:
    - Introduced absolute token cap (`maxContextTokensBeforeCondense`) to prevent context blowouts before condensation triggers.
- **Active Terminal Safety Clamp**:
    - Capped active/busy terminal outputs in environment details to 2,000 characters to match inactive terminals and prevent prompt overflow.
- **Custom Model Manager**:
    - Added "Clear All" custom models action in Settings under the Custom Model Manager.
- **Environment Details — Workspace Pulse Recent Changes Fix**:
    - Fixed a double destructive read of recently-modified files that caused the Workspace Pulse "Recent Changes" diff section to always be empty when full file details were included.
    - Recently-modified files are now read once and shared with the Workspace Pulse.
    - Deduplicated `getGitStatus` calls: git status is now fetched once per turn and shared between the architect-mode pulse and the volatile Git Status block.
- **Context Condensing**:
    - Wired up `deduplicateExploratoryTools` so redundant failed `search_files` → empty-result pairs are stripped from the summarizer input, reducing condensing token usage and improving summary quality.
- **Prompt Cache Strategy**:
    - Made `applyCachePoints` pure (no in-place mutation of message content) and reduced its complexity from O(n·m) to O(n+m).
    - Replaced repeated per-message token re-estimation in multi-point cache placement with O(1) prefix sums, removing an O(n²) hot path on long conversations.
- **System Prompt Caching**:
    - Memoized system prompt generation with a comprehensive input signature; the prompt is now built once per API request and reused across `attemptApiRequest` and context condensing, instead of being rebuilt 2–3 times per turn. The cache is invalidated at the start of each request so external file changes are always picked up.

## [0.9.4] - 2026-09-17

### Fixed & Improved

- **Git Commit Search & Webview Crash Fix**:
    - Fixed webview crash (`Uncaught TypeError: Cannot read properties of undefined (reading 'map')`) in `ChatTextArea` when typing `@` followed by hexadecimal characters or searching Git commits.
    - Added safe fallbacks (`message.commits || message.results || []`) in webview message handling.
    - Corrected inverted parameters in `searchCommits(query, cwd)` in extension backend and ensured both `commits` and `results` are provided in the payload.
- **Web Search Tool Enhancements**:
    - Improved web search tool with DuckDuckGo title extraction, content enrichment, and clean formatted output.
- **Terminal Execution Stability**:
    - Prevented command completion hangs on lingering pipes and missing shell integration markers.
- **Webview Tab Recovery**:
    - Automatically open in new tab and resume active task on webview reload.

## [0.9.3] - 2026-09-15

### Fixed & Improved

- **Webview HMR Resilience & Automatic Production Fallback**:
    - Added automatic fallback to the production bundle when Vite HMR fails to hydrate within 3.5 seconds.
    - Updated `reloadWebview` to automatically force the production bundle if a previous HMR session remained unhydrated, eliminating the stuck gray screen cycle on reload.
    - Added automatic new tab recovery on reload: clicking the reload button (`$(refresh)`) in the sidebar or requesting a reload now automatically creates and focuses a fresh editor tab webview and transfers the active task, instantly bypassing crashed or frozen Chromium sidebar webview processes across all environments.
    - Added multi-burst state hydration broadcasts (`100ms`, `300ms`, `700ms`, `1500ms`) to ensure reliable state delivery regardless of webview mount timing.
    - Added a 1000ms timeout safeguard on `taskHistoryStore.initialized` in `getStateToPostToWebview()` using `Promise.race` to prevent slow disk I/O from stalling state pushes.
    - Wrapped `postStateToWebview()` in a `try ... catch` block with logging to ensure unhandled state assembly exceptions are captured and logged.
    - Added visual status bar feedback (`$(refresh) Mirror VS opened in new tab`) when triggering the reload command.
    - Configured `server.origin` in Vite config to resolve absolute URLs for HMR modules.

## [0.9.2] - 2026-09-14

### Fixed & Improved

- **Webview Gray Screen & Reload Stability**:
    - Fixed an issue causing a persistent blank/gray screen on startup due to CSP `strict-dynamic` blocking dynamically code-split Vite chunks in production.
    - Eliminated race condition in webview message listener registration where `webviewDidLaunch` could be dropped before the listener was attached.
    - Replaced initial hydration `null` return in React with an active loading spinner and connection retry/reload controls.
    - Added instant workspace state hydration on launch without blocking on asynchronous disk or SQLite tab restoration.
    - Added self-contained fallback error UI and hardened `reloadWebview` command with multi-stage fallback.
    - Added 1500ms timeout to Vite dev server check to prevent startup hangs when dev port is unresponsive.
- **Message Edit & Checkpoint Restoration Replacement**:
    - Fixed an issue where editing a message and selecting "Restore to Checkpoint" preserved the previous message in conversation history and appended the new message instead of replacing it.
    - Checkpoint restore now properly excludes the target message from the conversation rewind for edit operations and suppresses redundant deleted-metrics messages.
    - Added immediate on-disk synchronization of truncated messages prior to task rehydration.
    - Hardened pending edit resumption with fallback index and timestamp resolution, ensuring trailing resume requests are cleaned up and the edited message cleanly replaces the original user turn.
- **Code Highlighting on File Click**:
    - Removed line glow decorations when clicking file tools, keeping only clean line selection in the active editor.

## [0.9.1] - 2026-09-12

### Fixed & Improved

- **SSH Session Auto-Recovery & Error Isolation**:
    - Fixed an issue where non-filesystem tools (`ssh_session`, `execute_command`) encountering remote command errors containing `ENOENT` or `no such file or directory` triggered local `file_not_found` auto-recovery.
    - Restricted `file_not_found` auto-recovery strictly to filesystem tools (`read_file`, `write_to_file`, `apply_diff`, `list_files`, etc.) with non-empty paths, preventing bogus `[Auto-Recovery] File "" not found. Found files in "."` directory scans and subsequent false recovery escalations.
- **Interactive Terminal Prompt Streaming & Input Handling**:
    - Resolved issue where terminal prompts without trailing newlines (`read -p "Enter name: "`, `input()`, `[y/n]? `) were blocked from streaming by switching to unbuffered stream iteration on `subprocess.all`.
    - Typed user input sent via `sendTerminalInput` is now immediately echoed to `fullOutput` and emitted via `line` events, rendering typed responses directly in the terminal output display.
    - Added `terminalId` to `CommandExecutionStatus` to ensure input commands route directly to the exact executing terminal.
    - Broadened prompt detection heuristics to identify prompts asking for `name:`, `email:`, `option:`, choice brackets, and trailing `?`/`:`, while keeping input controls accessible whenever a command is running and expanded.
    - Removed `CI: "true"` and `DEBIAN_FRONTEND: "noninteractive"` environment flags that caused CLI programs to suppress interactive prompts.
- **Accurate Model & Provider Tracking in Error Details**:
    - Resolved bug where `ErrorRow` details modal, clipboard metadata, and diagnostics download displayed the global workspace profile (e.g. Fireworks / DeepSeek V3) rather than the model that actually executed the request (e.g. Gemini Flash).
    - `MirrorApiReqInfo` and `mirrorMessageSchema` now record the active `apiProvider` and `modelId` directly on task messages and API requests.
    - `ErrorRow` and `ChatRow` now pass and display the turn's true executing provider and model identity.
- **Provider Models Modernization & Deprecation Pruning**:
    - Updated default models across Anthropic and OpenRouter to `claude-sonnet-4-6`.
    - Marked discontinued legacy models as `deprecated: true` across Anthropic (Claude 3 Opus, Claude 3 Haiku), OpenAI (o1-preview, o1-mini), Google Gemini (early 2.5 preview checkpoints), AWS Bedrock, Vertex AI, and xAI (Grok 3 series).
    - Expanded OpenRouter prompt caching and reasoning budget sets to include `gemini-3.1-pro-preview`, `gemini-3-flash-preview`, `gpt-5.4`, `gpt-5.4-mini`, and `deepseek-v4-flash`.
- **Editor Code Highlighting on Click**:
    - Clicking on files viewed or analyzed by the model in the chat webview now reliably reveals and highlights the specific lines in the active VS Code editor with full line selection and a temporary glowing decoration.
    - Resolved intermittent highlighting failures when viewing files from line 1 or without explicit offsets.
    - Extended line range parsing to support multi-file batch explorations (`batchFiles`) and codebase search results.
    - Added active editor cursor and selection synchronization so highlighting triggers even when the target tab is already visible.
    - Automatically open markdown files in the text editor (with highlight) when specific lines are targeted instead of rendered preview.
- **Terminal Callbacks & Latency Stalls**:
    - Resolved model loop pauses (up to 5-second stalls in `getEnvironmentDetails`) caused by unreset busy/hot flags on background terminal processes (`ExecaTerminal`).
    - Fixed `terminal_callback` background notices mistakenly answering interactive ask promises as user input.
    - Ensured pending `command_output` asks are superseded promptly upon command completion.
- **Grouped Terminal UI Polish**:
    - All commands in grouped/batch runs now render interactive collapsible chevron arrows to view output and status regardless of whether output was empty or streaming.

## [0.9.0] - 2026-09-11

### Added & Improved

- **Minimalist File Operations Tree**:
    - Replaced bulky tool cards and nested borders with a compact tree layout featuring `ToolDisclosure` and `FileOperationItem`.
    - Integrated language-specific file icons, line ranges, and clean action verbs (`Analyzed`, `Read`, `Edited`, `Searched`).
    - Streamlined multi-file displays for file explorations, batch search results, and batch diff approvals into clean inline listings.
- **Unified Dynamic Edit Headers**:
    - Consolidated separate action verbs and duplicate filenames into a single dynamic title (`Editing <filename>` while in progress, `Edited <filename>` on completion).
    - Status indicators (`✓ Applied`, `Running...`) and diff stats (`+added -removed`) sit neatly in the disclosure status area.
- **Default-Collapsed Diff Review Windows**:
    - Single-file edits and diff review accordions are collapsed by default in the chat window, preventing visual clutter while remaining one-click expandable for inspection.
- **Batch Command Execution UI**:
    - Added `BatchCommandExecution` component rendering grouped command batches as a single collapsible disclosure with per-command streaming output, status, and interactive input support.
    - Extended the message schema to persist `batchCommands` so batch executions survive history reloads.
- **Auto-Open Running Terminals**:
    - Terminal execution blocks in the chat webview now expand automatically when a command starts or streams output, while keeping completed commands neatly collapsed.
    - Integrated VS Code terminal auto-reveals on command execution to give immediate visibility into running processes without stealing focus.
- **Session Knowledge Management**:
    - Added delete controls in the Shared Context dialog: remove individual knowledge notes or clear all, backed by a new `deleteSessionKnowledge` message routed through `SessionContextManager.deleteKnowledgeNote`.
- **Checkpoint Row & Menu Polish**:
    - Restyled checkpoint rows with a subtle vertical commit icon, muted label, and a thin gradient divider that brightens on hover or when the menu is open.
    - Compact 6×6 icon-only checkpoint menu buttons (view diff, restore, jump to previous, more) with toolbar hover backgrounds for a tighter row layout.
- **Scroll Stuttering & ResizeObserver Optimization**:
    - Debounced height change notifications and eliminated layout thrashing from continuous observers on historical messages, preventing webview gray-screen crashes.
- **Input & Navigation Refinements**:
    - Relaxed Virtuoso item wrapper to `min-w-0 max-w-full` (dropped `overflow-hidden`) so hover actions and popovers render unclipped inside chat rows.
- **Agent Sandbox Harness**:
    - Added a self-hosted sandbox runner (`src/__tests__/sandbox`) with tagged scenarios (basic, advanced, mirror-vs, bugfix, security) and per-scenario markdown/JSON trace reports under `output/`, runnable via new `sandbox*` scripts.
    - Pinned image attachment button to the bottom-right corner of the chat input box without floating drift during multi-line input.
    - Simplified new tab vs new session actions with clear, minimal tooltips.
    - Click-to-open file navigation on edit disclosure headers; immediate webview state sync after message edits to remove stale rows.
    - Horizontal overflow fixes in chat view, markdown, and file operation rows (`min-w-0`/`overflow-x-hidden`); smooth height transition for collapsible command output.
    - Restyled checkpoint restore dialog with full-width stacked action buttons and a subtle cancel option.

## [0.8.5] - 2026-09-11

### Added

- **Interactive Terminal Prompt Bridge (3.3)**:
    - Added one-click **Terminal** focus action in command execution cards and callback nudges to instantly reveal and focus the native VS Code integrated terminal tab.
    - Added inline interactive quick-response bar with instant `y`, `n`, `↵ Enter` buttons and text input in terminal callback nudges, allowing users to answer interactive CLI prompts (`[y/N]`, confirmations, inputs) directly from the chat UI without switching windows.
    - Integrated extension backend bridge via `TerminalRegistry.showTerminal` and `TerminalRegistry.sendInputToTerminal` for both native VS Code terminals and background child processes.
- **Floating Sticky Chat HUD (3.1)**:
    - Integrated modern glassmorphic floating HUD overlaying the lower chat viewport.
    - Displays live reasoning duration (`💡 Thinking 12s...`) or live tool progress (`⚙ Working...`) in sync with model activity.
    - Includes integrated smooth **Jump to bottom** action with chevron icon that only appears when scrolled up.
- **Performance & Smooth Scrolling Optimizations (2.1 & 2.3)**:
    - **Terminal Streaming Throttling**: Added tail-window streaming compression in `ExecuteCommandTool` and display windowing in `TerminalOutput` for large outputs (>40,000 characters), preventing regex bottlenecks and DOM bloat while preserving 60fps UI responsiveness.
    - **Lazy Diff Syntax Highlighting**: Integrated `IntersectionObserver` into `DiffView` to defer CPU-heavy Shiki AST highlighting until diff cards enter the viewport (with 300px preload margin), eliminating scroll lag when rendering multi-file diff batches.
- **Workspace Pulse & Directory In-Memory Cache (2.2)**:
    - Added short-lived TTL in-memory caching to `listFiles` (10s TTL) and `workspacePulse` (5s TTL) with path invalidation, eliminating redundant `git rev-parse`, `git status`, and filesystem scan subprocesses across consecutive turns.

## [0.8.4] - 2026-09-10

### Added

- **Chat Window Aesthetic Revamp**:
    - Redesigned thinking/reasoning blocks into an ultra-compact micro-pill (`h-6`, subtle border, gentle amber pulse) with contained, collapsible markdown.
    - Fixed thinking seconds timer continuously increasing after model stopped thinking by introducing idle-stream detection and strict active-phase guards.
    - Sleek frosted bubble styling for user messages with rounded corners, subtle "YOU" author badge, and quiet micro-actions on hover.
    - Modernized codebase search results into an integrated card layout, eliminating awkward negative margins and raw bordered boxes.
    - Redesigned in-progress API streaming indicators to a quiet pulsing pill (`• Working...`) and eliminated empty ghost rows when completed requests have no cost or errors.
- **Cost Reduction & Prefix Cache Optimization**:
    - Stabilized `# Current Time` to date + timezone and omitted volatile `# Current Cost` from environment details, eliminating prefix cache invalidation between user turns.
    - Superseded read file compaction: compacted historic raw file reads for files subsequently modified into deterministic references, saving thousands of context tokens without affecting prefix cache hits.
    - Capped large inline terminal output to head & tail windows with artifact retrieval hints to prevent context bloat.
    - Enforced zero-preamble directives in system prompt to eliminate conversational token overhead.
- **Grouped Search & Edit Tool Rows**: Consolidated consecutive codebase search and file edit operations into compact, collapsible grouped cards matching batch file reads and directory listings.
- **Informational Terminal Progress for Long Commands**: Added system prompt directives and `execute_command` tool guidelines instructing the model to keep visible progress indicators (progress bars, step banners) active during long-running commands purely for user info without impacting automated callbacks.

### Fixed

- **Scroll Drift & Stutter Elimination**:
    - Removed intrusive requestAnimationFrame DOM anchor polling in `useScrollLifecycle.ts`, enabling smooth 60fps native momentum scrolling when browsing chat history without drift, jitter, or scroll fight.
    - Fixed autoscroll re-pinning so reaching the bottom immediately re-engages pinned streaming mode and hides the scroll-to-bottom button.
- **Header API Cost & Session Statistics Cleanup**:
    - Completely removed the API Cost and Cost Breakdown table rows from the Session Statistics popover drawer when cost is $0.000 or unmetered.
    - Replaced persistent `$0.000` text in the header with a clean session stats button for free/unmetered models.
- **Stable Prefix Caching**: Decoupled dynamic multi-tab sibling context from the system prompt into static session directives, preventing sibling tab updates from invalidating 100% of prefix caches on OpenAI, DeepSeek, Fireworks, and vLLM. Live sibling status is now streamed at the tail of user turns via environment details.
- **OpenAI & Custom Proxy Cache Tracking**: Fixed `OpenAiHandler` streaming responses dropping `cacheReadTokens` and ignoring `prompt_tokens_details.cached_tokens`. Cached tokens are now accurately reported in the UI and discounted in cost calculations.
- **Redundant File Tree Elimination**: Stopped re-dumping the recursive 200-file workspace tree on user follow-up messages, saving 1,000–3,000 input tokens per follow-up interaction.
- **Anthropic Tool Cache Breakpoint**: Attached ephemeral prompt cache breakpoints to the native tool catalog, ensuring 4,000–6,000 tokens of tool schemas are cached across requests.
- **Chat Window Alignment**: Fixed asymmetrical horizontal padding across message rows, tool cards, and queued messages to align symmetrically with the toolbar, status badges, and text input box.

## [0.8.3] - 2026-09-10

### Added

- **Collapsible Grouped Batch Tool Rows**: Grouped sequential file reads, directory listings, and diffs into compact, collapsible grouped cards before thinking/reasoning blocks, keeping chat timelines clean, organized, and scannable.
- **Custom Image Pipeline Management & Provider Selection**: Enhanced pipeline settings with persistent default pipeline selection across sessions, complete pipeline deletion across all directories, and preventing fallback to OpenRouter when API keys are not configured.

### Fixed

- **Message Swallowing & Delayed Task Execution**: Fixed a critical bug where sending a message after a task became idle resulted in the message being swallowed without starting the task loop, requiring a second message to trigger execution. Introduced explicit `isWaitingOnAsk` tracking so user messages immediately initiate the task loop.
- **Duplicate User Message After Edit + Checkpoint Restore**: Fixed editing a user message with "restore to checkpoint" showing two user messages (the old one and the edited one). The pending-edit processor now waits for the resumed task's `resume_task` ask to appear before slicing off the old message and resolving the resume with the edited text, giving a deterministic sync point between the rewind and the re-init.
- **Rate-Limit Spinner Persisting After Limit Cleared**: Fixed the rate-limit countdown spinner continuing to rotate after the wait was over and queued turns had executed. Stale partial `api_req_rate_limit_wait` rows are now hidden once newer messages exist, the partial row is finalized (best-effort) even when the task is aborted mid-wait, and the cross-tab request gate always returns its release handle even if the countdown is interrupted.
- **Static "Worked" Icon on Completed API Requests**: Removed the static pulse icon left on finished `api_req_started` rows — it read as a stuck spinner. The live spinner still shows while a request is actually in progress; completed rows are marked by their cost badge.

## [0.8.2] - 2026-09-09

### Added

- **Mascot Theme Setting**: Added a new "Mascot Theme" setting with four visual styles for the AI helper mascot — Cyberpunk Neon, Retro Monochrome, Synthwave Sunset, and Solar Flare.
- **Sound Theme Setting**: Added a `soundTheme` preference (defaults to `classic`) persisted with the other notification settings.
- **Image Generation Provider Badges in Chat**: `generate_image` tool results now display a provider badge (🖥 ComfyUI, ☁️ OpenRouter, ☁️ Comfy Cloud, 🌐 Atlas Cloud) alongside the pipeline name, and render even when only the provider is known.
- **Multi-Root Workspace Awareness**: System prompt now lists all workspace folders when a multi-root workspace is open, instructing the agent to locate and operate on files in the correct folder instead of assuming everything belongs to the primary one.

### Changed

- **Graduated Experiments to Always-On Defaults**: "Native LSP Code Graph" and "Git Worktree Isolated Sandboxing" are no longer experimental toggles — both are now enabled by default and removed from the Experimental settings tab, the Worktrees settings view, the worktree selector popover, and the normal settings view. A startup migration resets any previously persisted `false` values so existing users get the features enabled.
- **Local-First Image Generation Default**: New users now default to the local ComfyUI image provider (existing users with a configured model keep OpenRouter), matching the settings UI default.

### Fixed

- **Save Button Always Enabled in Settings**: Fixed a regression where opening the settings view immediately flagged unsaved changes. Mount-time initialization effects (e.g. ThinkingBudget defaulting `enableReasoningEffort`) no longer mark the form dirty — only explicit user actions do.
- **Pipeline Type Normalization**: Legacy pipeline type labels (`txt2img` → `generate`, `img2img` → `edit`) are now normalized during discovery so pipelines group under the channels the UI filters by, and persisted default pipeline aliases are restored correctly on startup.
- **Pipeline Cleanup Across Directories**: Pipeline deletion now checks all candidate directories (ComfyUI, project, and global pipelines dirs) so files are removed regardless of where they were imported.
- **Settings Sync for Generation Providers & Pipelines**: Saving settings now registers newly selected generation providers, re-initializes image providers when the OpenRouter image API key changes, restores persisted ComfyUI default pipelines, and refreshes the pipeline list after default changes.

## [0.8.1] - 2026-09-04

### Added (Experimental)

- **Native LSP Code Graph Navigation (`code_graph`)**: Added experimental support for deterministic, zero-token-waste code navigation powered by VS Code's Language Server Protocol:
    - `workspace_symbols`: Global symbol resolution across TypeScript, Python, Rust, Go, Java, and C#.
    - `find_definitions`: Direct jump to symbol definitions without regex guessing.
    - `find_references`: Comprehensive workspace call-site and reference discovery.
    - Gated behind the `LSP_CODE_GRAPH` (`"lspCodeGraph"`) experiment flag in Settings.
- **Git Worktree Isolated Sandboxing (`gitWorktreeSandbox`)**: Added experimental support for sandboxed execution in an isolated git worktree:
    - Runs tasks inside `.mirror-vs/worktrees/<task-id>` on dedicated ephemeral branch `mirror-sandbox/<task-id>`.
    - Automatically isolates working tree changes so user's dirty working directory and active branch remain completely untouched.
    - Transparent merge guidance and status summary upon task completion.
    - Gated behind the `GIT_WORKTREE_SANDBOX` (`"gitWorktreeSandbox"`) experiment flag in Settings.

### Fixed

- **Repetitive Token Loop on Markdown Tables**: Fixed false-positive trigger in `StreamDegenerationDetector` where Markdown table delimiters (`|`, `-`, `:`, spaces) were wrongly identified as degenerative token loops and abruptly halted generation.
- **Cross-Tab Provider Rate Limiting**: Added global promise-chain request gate enforcement of `rateLimitSeconds` across all open tabs, with live countdown display (`api_req_rate_limit_wait`) while queued.
- **Auto-Scroll to Task Complete Card**: Added staggered scroll layout passes in `ChatView` when task reaches `completion_result`, ensuring the completion card is fully visible without manual scrolling.

## [0.8.0] - 2026-09-02

### Added & Improved

- **Interactive Thinking Mode Selector & Universal Reasoning Engine**: Added real-time thinking / reasoning effort selection (`Low`, `Medium`, `High`) directly in the chat control bar. Native reasoning models (Claude 3.7, o1/o3, DeepSeek R1, Gemini) use API token budgets, while custom/non-native models (Ollama, LM Studio, OpenAI Compatible, Fireworks AI, Mistral, Llama, Qwen) use dynamic prompt directives steering chain-of-thought depth across Low, Medium, and High.
- **Thinking State Persistence**: Fixed level selection state persistence directly to active provider profiles.
- **Startup Tab Optimization**: Prevented automatic extra empty tab creation on webview launch.
- **Non-Blocking Background Context Summarizer**: Implemented non-blocking background context condensation at 75% threshold to pre-summarize older history without stalling active user turns.
- **Message Edit Conversation Preservation**: Fixed root task prompt editing (`say: "text"`) and intermediate user message rewinding to prevent deleting conversation history or dropping messages to `[]`.
- **Ask Callback Watchdog Guards**: Added non-blocking watchdog timeouts and cancellation cleanup to `ask()` and `pWaitFor` so task loop execution never hangs.
- **Terminal Focus & Auto-Popup Removal**: Eliminated intrusive terminal panel auto-popups during command execution and default-enabled inline background execution (`ExecaTerminal`).
- **Fuzzy Diff Matcher with Trimmed-Line Fallback**: Upgraded `MultiSearchReplaceDiffStrategy` with normalized whitespace and trimmed-line fallback matching.
- **Anti-Verification Optimization Directives**: Added prompt-level directives preventing models from executing redundant post-edit verification reads.
- **Aggressive Parallel Read Batching**: Optimized tool-use guidelines directing models to batch multiple read-only operations together in a single turn.
- **Real-Time Sandboxed Performance Test Suite**: Introduced an automated live benchmark harness for real-time model evaluation, token profiling, and latency tracking.

### Fixed

- **Instant Tab Switching**: Removed a synchronous `extractKnowledgeFromTask` loop (disk I/O per task) that was blocking the extension event loop on every tab switch. Knowledge extraction now only runs on task completion and context condensation, where it belongs. Tab switches also no longer re-serialize the full `taskHistory` payload over the IPC bridge.
- **Terminal Running Message Send (Single Click)**: Fixed a bug where sending a message while a terminal command was running required two clicks. The first click queued the message instead of answering the active `command_output` ask — now correctly sends an `askResponse` on the first press, unblocking `ExecuteCommandTool` immediately.
- **Unified First User Message Row**: Removed the separate `TaskHeader` rendering branch for the first user message; all messages now render uniformly through `ChatRow`.
- **Scroll Navigation State Skip**: Fixed `scrollPhaseRef` premature assignment in `useScrollLifecycle` that caused the first click on a message link to jump out of follow-mode without navigating, requiring a second click.
- **Below-Threshold MatchIndex Propagation**: Resolved an issue where below-threshold fuzzy matches could retain invalid line indices, ensuring strict validation before applying multi-search replacements.
- **Duplicate / Concurrent Context Compressions**: Fixed race conditions between background condensation and pre-request context management that caused multiple compressions to fire together. Added mutex lock / promise sharing to `TaskContextManagement`, ensured context checks strictly honor user-configured context thresholds, and made pre-request context management sequentially await in-flight condensations.
- **Background Terminal Execution & Lingering Terminal Cleanup**: Enforced pure background execution (`ExecaTerminal`) for assistant tool commands, completely preventing VS Code from opening or revealing integrated terminal tabs. Added automatic cleanup of lingering "Mirror VS" terminals upon extension startup, task abort, and task release.

## [0.7.9] - 2026-08-26

### Added & Improved

- **Non-Blocking Background Context Compression Engine**: Transformed context summarization into a non-blocking background worker that runs asynchronously when thresholds are reached, eliminating turn latency for active model requests while preserving 95%+ prompt cache hit rates.
- **Directory Path Standardization**: Standardized all global and workspace configuration, skills, and rules paths to `.mirror-vs` across the extension.
- **Tool Output ANSI Cleaning**: Automatically strip terminal ANSI control codes and escape sequences prior to tool result summarization.
- **One-Click Local Codebase Indexing Setup**: Added a single-button auto-setup flow that checks for Ollama, starts it if installed, pulls `nomic-embed-text`, downloads and launches a local Qdrant vector database, and persists all configuration — zero manual configuration required. Supports Windows and macOS.
- **Setup Progress Bar**: Live animated progress bar in the codebase index popover shows real-time status during setup and redo, with per-stage labels (Ollama, model pull %, Qdrant download %, config save), green on completion, red on error, and auto-dismiss.
- **Redo Setup Button**: Added a small "Redo" button next to the "Setup is complete" badge so users can re-run the one-click setup at any time without manually clearing settings.

### Fixed

- **Stop Button Loop & Ask Unblock**: Fixed model cancellation so that clicking the Stop button instantly aborts in-progress HTTP streams, rejects waiting `ask()` prompts with `AskIgnoredError`, and breaks out of the `TaskMainLoop` immediately. Active terminal commands are now aborted during task disposal.
- **Stop Button UI State Transformation**: Fixed chat input send button not updating from the Stop icon back to the Send arrow after model cancellation. `isStreaming` now monitors `didClickCancel` state and checks active tab status from the backend to ensure immediate UI feedback.
- **Message Edit Old Message Persistence**: Fixed a bug where editing or deleting a message in history left the old/deleted message visible in the UI alongside the newly submitted prompt. `mergeExtensionState` now only preserves active partial streaming messages (`m.partial === true`) during background state broadcasts, allowing completed, deleted, or rewound messages to be cleanly removed from webview state.
- **Approved File Edit Status**: Fixed file edit cells showing "Running..." when another file was being edited; only the active streaming cell now displays "Running..." while previous ones show "✓ Approved".
- **Message Edit Resumption**: Fixed chat vanishing when a message in history was edited by correctly appending the edited content and restarting the inactive task loop.
- **Stopped Chat Resumption**: Fixed requiring two clicks of the Send button to continue after stopping execution by resetting task abort/stream statuses immediately on any new user message send.

## [0.7.8] - 2026-08-25

### Fixed

- **Model Selection & Fireworks Fix**: Fixed model picker selection snap-back in settings, synchronized settings-configured model changes to the chat input dropdown selector, and fixed 404 Model Not Found errors on Fireworks AI by preserving custom/user-selected model IDs.
- **Git Auto-Approval Settings Integration**: Wired git auto-approval toggle in extension settings to the chat input auto-approve dropdown.
- **Tab Mascot State & Designs**: Fixed completed task mascot status so it transitions immediately from the working/streaming state to completed, and updated kaomojis/styles with modern expressive designs (`(★‿★)✨` for completed, `(•̀ω•́)⚡` for streaming/working, `(◕ᴗ◕✿)?` for user interaction).
- **Session Deletion Confirmation**: Added confirmation popup dialogs when deleting an entire session from history, warning that all associated tabs and subtasks will be closed/deleted, and fixed left-aligned spacing/gaps in batch deletion warning text.

## [0.7.7] - 2026-08-25

### Fixed

- **Question Ask & Queued Message Fix**: Fixed an issue where answering follow-up questions erroneously queued the user's message instead of immediately responding to the ask, and resolved duplicate message injection when force-sending.
- **Terminal Send Button State**: Fixed chat send button incorrectly showing active streaming state while background terminal commands were running.
- **Startup Lifecycle & Tab Restoration**: Replaced automatic background tab preloading on launch with clean lazy restoration so extensions initialize immediately without locking state broadcasts.
- **Task Instance Deduplication**: Fixed duplicate task instances causing users to have to click close multiple times; `closeTask` now disposes and cleans all instances of a closed task ID in a single pass.
- **Chat Queue Alignment**: Fixed a false-positive queue condition that erroneously marked user messages in idle tasks as "Queued Messages", and added automatic optimistic queue clearing when user feedback messages are rendered in the conversation.
- **Empty Path Protection Guard**: Resolved `TypeError: path must not be empty` in `MirrorProtectedController` when checking protection rules for root or empty path expressions.
- **History Workspace Normalization**: Tolerant path matching in the History panel prevents sessions and tasks from disappearing due to trailing slashes or workspace metadata differences.

## [0.7.6] - 2026-08-25

### Added

- **Fireworks AI Model Suite**: Added modern models to Fireworks AI provider configuration including DeepSeek-V3, DeepSeek-R1, Qwen 2.5 Coder, Llama 3.3 70B, and updated provider endpoints with smooth tool-calling support.

### Fixed

- **Streaming Messages Glitching & Disappearing**: Fixed a bug where partial streaming chunks (reasoning, tool executions, text) overwrote preceding messages in-place in the webview state, causing messages to blink or vanish. Messages are now strictly indexed by timestamp and cleanly appended.
- **Restored Tab Streaming & Auto-Scroll**: Fixed an issue where restored tabs loaded from history remained anchored to old messages in browsing mode during new streaming sessions; the viewport now automatically anchors and follows active streaming tokens and tool calls.
- **Terminal Callback Width Bounds**: Resolved terminal background callback prompt width escaping the viewport with responsive truncation and max-width clamping.
- **Loaded Tab Input Responsiveness**: Pre-emptively unblocked input acceptance and state reconciliation when resuming restored tabs or continuing approval requests.
- **Terminal Background Steering Fix**: Fixed an issue where sending messages while a terminal process was running in the background would be silently dropped or ignored by the model. Messages sent without an active pending ask are now automatically injected as in-between steering feedback so the model processes them immediately.

## [0.7.5] - 2026-08-24

### Added

- **Sleek Compact Terminal Nudge with Jump-to-Command**: Redesigned the terminal background completion nudge into a modern, 30px compact status bar with status pills, copyable collapsible preview, and direct click-to-scroll navigation to the terminal command in chat.
- **Active Terminals Navigation**: Clicking any running terminal in the Active Terminals popover automatically scrolls the chat to that command's location with a highlight pulse.

### Changed

- **Smart Nudge Filtering & Background Health-Check**: Synchronous commands no longer produce intrusive callback nudges. Long-running background processes trigger recurring 5-minute health check reminders so the model never gets stuck without polling.
- **CPU & IPC Stream Throttling**: Terminal line output compression and webview status broadcasting are throttled to 150ms windows, eliminating CPU spikes during high-volume stdout logging.
- **Model Autonomy Prompt**: Enhanced tool instructions informing the model that backgrounded processes do not block execution and it can continue other tasks or complete turns peacefully without polling.

### Fixed

- **Tab Switching Queue Fix**: Fixed an issue where switching to a newly created empty tab while another task was active in a different tab would incorrectly route messages to the queue instead of sending them as a new task.
- **Model Infinite Loop on Background Commands & Conversational Answers**: Fixed an issue where the model would go into an infinite loop of `noToolsUsed` errors when replying with pure conversational text or when background terminal processes were active.
- **Immediate Single-Enter Send During Terminal Execution**: Fixed the issue where users had to send messages twice when a terminal command was running (due to `command_output` being improperly excluded from active ask responses).

## [0.7.4] - 2026-08-21

### Added

- **One-Step Ollama Auto-Setup**: Automatically downloads and pulls the required embedding model (`nomic-embed-text`) via the local Ollama instance during One-Click Auto-Setup if not already installed, complete with VS Code progress status.
- **10-Minute Background Process Alert**: Automatically wakes up the model with a progress notice if a long-running detached background terminal process continues running past 10 minutes.

### Fixed

- **Vision Input Crashes on Non-Vision Custom Models**: Automatically detects non-vision models (such as `deepseek-v4-flash-0731`, `llama-3.1`, `qwen2.5-coder`) when using the Custom/OpenAI-compatible provider and safely filters image blocks into descriptive text placeholders to prevent 400 Bad Request errors.

## [0.7.3] - 2026-08-21

### Added

- **One-Click Codebase Indexing Auto-Setup**: Clicking the ⚡ One-Click Auto-Setup button in the Code Index panel now automatically downloads and starts the local Qdrant vector database with zero manual prerequisites — the local DB is bootstrapped on demand and the index begins immediately.

### Fixed

- **Code Index Startup Crash (`fd: null` stdio)**: Fixed a crash that occurred during codebase indexing initialization where spawning the local Qdrant process with a `WriteStream` whose file descriptor was still `null` (not yet opened) caused `TypeError: The argument 'stdio' is invalid`. The fix awaits the stream's `open` event before spawning so the fd is always valid; falls back to `"ignore"` if the log file can't be created.
- **Missing `nativeArgs` for Parameter-less Tools**: Tools that take no required parameters (`get_workspace_file_tree`, `get_workspace_pulse`) and tools with all-optional parameters (`get_git_status`, `read_session_context`, `search_mcp_tools`) were incorrectly failing with `Invalid tool call: missing nativeArgs` when called by some LLMs (e.g. Fireworks DeepSeek) that stream empty argument payloads. Added explicit parser cases in `NativeToolCallParser` for all six affected tools so they default to `{}` instead of crashing.
- **First Message Edit via Enter Key**: Fixed the first-message edit mode in `TaskHeader` where pressing Enter did not submit — only clicking the send button did. Added an explicit early-return for `isEditMode` in the `handleKeyDown` handler.
- **Message Queue During Tool Execution**: Fixed a race condition where messages typed while the model was executing a tool call (reading files, running commands) would bypass the queue and interrupt the active tool instead of being deferred. Messages are now always queued when `isStreaming` is `true`.

## [0.7.2] - 2026-08-21

### Added

- **Automatic Visual Diff Review Tab**: Integrated automatic visual diff editor (`vscode.diff`) for proposed file modifications so deletions and additions are cleanly rendered in side-by-side / inline red and green views without overlapping or offset text decorations.

### Fixed

- **Sidebar Live Run/Deny Button Visibility**: Synchronized `activeTerminals` execution state with deep-compare effect dependencies in `useChatMessages` to ensure interactive terminal buttons disappear immediately when autonomous commands start executing.
- **Startup Blank Chat View on Session Restore**: Awaited `task.startRestoredTask()` before webview state posting to resolve intermittent blank chat panel loading on extension restart.
- **Diff Editor Line Alignment**: Cleaned up inline file review decorations to eliminate spurious red background tinting across unaffected code lines.

## [0.7.1] - 2026-08-20

### Added

- **Cross-Workspace Sessions & Chat Branching**: Users can now branch/fork an active chat or past history item into another workspace folder seamlessly without losing valuable architectural and conversation context, with an interactive choice prompt in Task History.
- **Reactive Terminal Background Completion**: Added automatic background process completion callbacks to wake up the model via `task.injectInBetweenMessage()` when long-running terminal processes exit.
- **Fireworks AI Token Loop Breaker**: Real-time `StreamDegenerationDetector` that intercepts infinite single-token and n-gram phrase repetition loops during streaming, plus frequency and presence penalties for Fireworks inference.
- **Session Tutorial & Shared Context Inspector**: Interactive tutorial modal on how Sessions and SubSession Tabs work, plus an Inspector dialog showing shared notes and sibling tab summaries.
- **In-Between Message Steering**: When tasks are streaming, queued messages can be force-sent to steer the model mid-execution.
- **Super-Cute Mascot Expressions & Polish**: Expanded lively Kaomoji micro-expressions, reactive animations, and developer humor across status modes.
- **Firebase & CLI Loop Breakers**: Enhanced repetition detector and execution prompt to prevent models from looping on repeated failing or interactive CLI commands like Firebase, with exemptions for polling utilities (`sleep`, `echo`, `cat`, `ps`).
- **ComfyUI Server Startup & Copy Tools**: Added a **Start ComfyUI Server** button and browser link to launch ComfyUI directly from the Workflow Browser, along with an error copy action button with checkmark status feedback.

### Fixed

- **Session Tab Isolation & Dynamic Header Title**: Fixed TabBar scoping so switching sessions cleanly isolates tabs to the active session and dynamically updates the session header title in the chat toolbar.
- **Terminal Run/Deny Button Suppression**: Suppressed unnecessary Run/Deny action buttons when a terminal command has already started running and is streaming output.
- **File Changes Panel Height & Scroll**: Added a `max-h-[300px]` height boundary with vertical scroll in the file changes panel to prevent expanded diffs from taking up the entire screen.
- **ComfyUI Auto-Setup Duplicate Runs**: Added a backend execution mutex lock and persistent extension state synchronization to prevent concurrent setups and retain progress indicators when switching settings tabs.
- **Mascot Speech Bubble Clipping & Layering**: Increased quote speech bubble z-index to `z-[99999]` and adjusted container overflow rules to prevent the mascot text from getting hidden or clipped behind windows on Windows.
- **Restoration of Previous Active Tab**: Prevented automatically spawning blank new tabs on startup, ensuring the last active task tab is properly restored instead.

### Changed

- **Destructive Command Rules**: Permitted safe deletion of temporary files/directories (`/tmp`, `os.tmpdir()`, `scratch/`, build caches) while preserving safeguards against root and system deletions.
- **Git Diff Visuals**: Upgraded unified diffs with high-contrast vivid green background/borders for additions and vivid red for removals across both dark and light themes.
- **Modernized Fireworks AI**: Integrated dynamic model discovery and updated default model to `kimi-k2p5`.
- **Force Process Tree Termination**: Guaranteed robust cleanup of hung child processes and terminals using comprehensive process-tree termination.
- **Default Multi-Tab UI Interface**: Promoted the `multiTab` experiment to core features; enabled it by default and added a global setting checkbox to let users "Disable multi-tab interface".
- **Tab Terminology Update**: Rebranded destructive prompts and buttons from "Delete Session" to "Delete Tab" to match the actual tabbed chat interface.
- **Mascot Speech Bubble Hover Duration**: Increased Click Quote persistence duration from `1400ms` to `4500ms` to let users read mascot comments comfortably.

## [0.7.0] - 2026-08-17

### Added

- **DeepInfra Provider**: New chat provider using Anthropic's compatible endpoint (`https://api.deepinfra.com/anthropic`) with prompt-cache-hit support. Sends `cache_control` on the system prompt and last two user messages, parses `cache_creation`/`cache_read` input tokens, and computes cost via `calculateApiCostAnthropic`. Registered across the types package, API factory, [`ProfileValidator`](src/shared/ProfileValidator.ts), webview settings (constants, provider component, ApiOptions, useSelectedModel), and all 18 i18n locales (reactivated from the retired list). Backed by [`deepinfra.ts`](src/api/providers/deepinfra.ts) and [`DeepInfra.tsx`](webview-ui/src/components/settings/providers/DeepInfra.tsx).
- **Session Context Sharing**: New [`SessionContextManager`](src/core/session/SessionContextManager.ts) that persists a compact summary per `sessionId` and exposes it to sibling sessions via the `read_session_context` tool, giving the model awareness of sibling sessions when context is shared.
- **Inline Free-Form Model Selection**: Added a free-form model selection input near the chat text area for the Custom API provider, letting users type any model name without opening settings in [`ChatTextArea.tsx`](webview-ui/src/components/chat/ChatTextArea.tsx).
- **Marketing Page**: Added the Mirror VS product advertising page under [`marketing/mirror-vs-product-advertising.md`](marketing/mirror-vs-product-advertising.md).

### Fixed

- **Complete Translations Across All Locales**: Finished translations for every locale file and removed unused files — all locales now carry the full key set (including DeepInfra entries and missing settings keys).

### Changed

- **Full Test Suite Green**: Made the complete test suite pass (5687 passing, 0 failures), including new coverage for DeepInfra and the inline model selector.

## [0.6.10] - 2026-08-16

### Fixed

- **DeepSeek Thinking Mode Lost on Resume**: Fixed serialization of DeepSeek `reasoning_content` when rebuilding the conversation history on task resume. The thinking blocks are now preserved for assistant messages in [`TaskApiRequest`](src/core/task/TaskApiRequest.ts:972), so DeepSeek reasoning is restored correctly after a resume.

## [0.6.8] - 2026-08-07

### Added

- **Brain Explorer Panel**: New "Brain" view (database icon in the chat toolbar) that shows every file the AI currently holds in active memory. Files can be toggled to **Cold Storage** to exclude them from prompt contexts (saving tokens) or forgotten entirely. Backed by new `hot`/`cold` `storage_tier` on context metadata, new `forgetContextFile` / `toggleContextFileStorageTier` webview messages, and [`FileContextTracker.forgetFile()`](src/core/context-tracking/FileContextTracker.ts:267) / [`FileContextTracker.toggleFileStorageTier()`](src/core/context-tracking/FileContextTracker.ts:284). Cold-tier files are skipped when building the prompt context in [`FileContextTracker`](src/core/context-tracking/FileContextTracker.ts:230).
- **Session Analytics Panel**: New "Analytics" view (graph icon in the chat toolbar) that aggregates task history into total cost, total tokens, and per-model/per-mode breakdowns, computed from [`AnalyticsView`](webview-ui/src/components/analytics/AnalyticsView.tsx:9).
- **Concise-Thinking Prompt Rule**: Added a rule instructing the model to keep `<thinking>`/planning blocks to 1–2 minimal sentences for speed and token efficiency in [`rules.ts`](src/core/prompts/sections/rules.ts:89).
- **Mascot Badge Interactions**: The mascot badge now cycles expressions/quotes on click with a bounce animation and shows a hover tooltip with the current quote in [`MascotBadge`](webview-ui/src/components/chat/MascotBadge.tsx:90).

### Changed

- **CLI Formatting**: Prettier-normalized object/expression formatting across [`extension-host.ts`](apps/cli/src/agent/extension-host.ts:234) and [`run.ts`](apps/cli/src/commands/cli/run.ts:56) (no behavior change).

## [0.6.7] - 2026-07-29

### Fixed

- **Blank Page on Extension Startup**: Removed the [`restoreSessionTabs()`](src/core/webview/MirrorProvider.ts:1643) call from [`handleWebviewDidLaunch()`](src/core/webview/handlers/taskHandler.ts:13). Previously, it created an idle `Task` (`startTask: false`) from the newest history item, which produced a tab with no conversation loaded — just a blank page. With session-based history grouping, users load specific tasks by clicking session groups in the history view, or create fresh tabs via the "+" button (which generates a new session). The persisted session ID is still restored via `getOrCreateSession()` so new tasks inherit the correct `sessionId` for grouping.

- **Git Auto-Approval Bypassing Disabled Setting**: Moved git command check **before** autonomous mode check in [`checkAutoApproval()`](src/core/auto-approval/index.ts:69). Previously, `autonomousMode === true` returned `{ decision: "approve" }` for ALL commands at line 71-73, completely bypassing the `alwaysAllowGitCommit` toggle. Git operations (commit, push, add, pull, merge, rebase, etc.) now always respect the explicit `alwaysAllowGitCommit` setting — even in autonomous mode, git is never silently auto-approved unless the user has explicitly enabled it. The duplicate dead git check in the old `ask === "command"` block was removed.

- **TabBar "+" Button Not Creating a New Session**: Fixed [`handleNewTask()`](src/core/webview/handlers/taskHandler.ts:97) to detect when the TabBar "+" button is clicked with empty text and no images. The handler now calls `provider.createSession()` to generate a fresh `sessionId` before creating the idle task, ensuring the new tab appears as its own session in history instead of being absorbed into the current session.

- **Legacy Tasks Invisible After Session Grouping Migration**: Fixed [`buildSessionGroups()`](webview-ui/src/components/history/useGroupedTasks.ts:28) which had `if (!sid) continue` dropping all pre-existing history tasks that lack a `sessionId`. Each legacy task now gets a `__legacy__<id>` synthetic session ID, creating singleton sessions that display the task text as their session name.

- **Session Restore Restoring All Historical Tabs**: Fixed [`restoreSessionTabs()`](src/core/webview/MirrorProvider.ts:1638) which was restoring ALL historical session tabs into the tab bar instead of only the newest/focused tab. Now only the single focused tab is restored on session load.

- **SSH Hanging on Authentication Failure**: Added password caching in [`SshSessionRegistry`](src/core/tools/helpers/SshSessionRegistry.ts:216) — passwords are now cached per `host:port` key on first connect and automatically reused on reconnect, preventing SSH from entering a non-interactive password prompt loop (which would hang forever since stdin is `/dev/null`). Also added [auth failure detection](src/core/tools/helpers/SshSessionRegistry.ts:136) that monitors stdout/stderr for patterns like `"Permission denied"`, `"authentication failed"`, and `"connection refused"`, immediately rejecting the connection promise instead of waiting for the 10-second timeout.

- **SSH Output Flooding Context Window**: Integrated [`OutputInterceptor`](src/integrations/terminal/OutputInterceptor.ts:58) into [`SshSessionTool`](src/core/tools/SshSessionTool.ts:67) — large SSH command outputs are now truncated using the same head/tail preview buffer strategy as `execute_command`. The first 50% of the preview budget shows the beginning of output, the last 50% shows the end, and the middle is dropped. Full output is spilled to a persisted artifact file (`{taskDir}/command-output/cmd-{executionId}.txt`) accessible via the [`read_command_output`](src/core/tools/ReadCommandOutputTool.ts:85) tool with offset/limit/search support. Also fixed a TypeScript type error where `let toolResponse: string` was incompatible with the `ToolResponse` return type of `formatResponse.toolResult()`.

- **PARALLEL_TOOL_READS Experiment Not Showing in Settings UI**: Fixed locale key mismatch across all 18 locale files — the settings JSON keys used `CONCURRENT_FILE_READS` but the code constant in [`experiments.ts`](src/shared/experiments.ts:16) is `PARALLEL_TOOL_READS`. The `ExperimentalFeature` component looks up translations dynamically via `settings.experimental.{experimentKey}.{name,description}`, so the stale key caused the parallel tool reads toggle to render without any visible name or description. Updated English title to _"Parallel tool reads (experimental)"_ with a proper description explaining the performance impact.

- **Keyboard Shortcuts Not Firing While Mirror VS Is Focused**: VS Code's `when`-clause keybindings (`activeWebviewPanelId` / `focusedView`) do NOT reliably match when focus is inside a webview iframe (microsoft/vscode#61762), so `Ctrl+N` / `Ctrl+Shift+N` / `Ctrl+W` were still handled by VS Code (New File / New Window / Close Editor). Added a webview-level `keydown` listener in [`useShortcutKeys()`](webview-ui/src/hooks/useShortcutKeys.ts:1) mounted from [`App.tsx`](webview-ui/src/App.tsx:53) that intercepts these combos while Mirror VS is focused, calls `preventDefault()` so the native VS Code action never runs, and posts the equivalent `WebviewMessage` (`newTask` / `clearTask` / `closeTaskTab`). Shortcuts: `Ctrl/Cmd+N` or `Ctrl/Cmd+T` new tab, `Ctrl/Cmd+Shift+N` new session, `Ctrl/Cmd+W` close active tab. The commands (`mirror-vs.newTab`, `mirror-vs.newSession`, `mirror-vs.closeTab`) registered in [`registerCommands.ts`](src/activate/registerCommands.ts:126) and contributed in [`src/package.json`](src/package.json:49) remain available as backup for users who rebind them via the Keyboard Shortcuts editor.

- **Closing a Tab Does Not Activate Its Previous Tab**: When closing the active tab (via the tab bar X or `Ctrl/Cmd+W`), the extension relied on whatever task happened to end up at the top of the mirror stack after the pop, which is not guaranteed to be the closed tab's predecessor (tasks can be parked in `backgroundTasks` mid-stream, and tabs are ordered by `createdAt`). Updated [`closeTask()`](src/core/webview/MirrorProvider.ts:660) to capture the tab-bar order before removal, determine the closed tab's position, and — when closing the active tab — explicitly focus its previous tab (falling back to the next tab when closing the first one) via [`switchToTask()`](src/core/webview/MirrorProvider.ts:599). This gives browser-like behavior: closing a tab activates the tab immediately before it. Closing a non-active tab leaves the active tab unchanged.

- **Concurrent Tabs Failing With "The provider couldn't process the request as made"**: When 2-3 tabs ran simultaneously, every tab transmitted its streaming request at the same instant, tripping the provider's overload protection (Anthropic HTTP 529 `overloaded_error`). Added a global cross-tab request gate in [`Task.acquireGlobalRequestGate()`](src/core/task/Task.ts:328) that serializes request _transmission_ across all tabs: each [`attemptApiRequest()`](src/core/task/TaskApiRequest.ts:316) acquires the gate and holds it until the provider accepts the request (first chunk) or it fails, so tabs queue instead of firing together — then streaming continues fully in parallel. Also made transient provider capacity errors (529 overloaded, 429 rate limit, 503 unavailable) auto-retry with exponential backoff via [`isTransientProviderError()`](src/core/task/transient-error.ts:10) even when auto-approval is disabled, in both the first-chunk path ([`attemptApiRequest()`](src/core/task/TaskApiRequest.ts:705)) and the mid-stream path ([`recursivelyMakeMirrorRequests()`](src/core/task/TaskMainLoop.ts:870)), so concurrent multi-tab use no longer dumps the raw error on the user.

### Changed

- **SSH Tool Documentation Updated**: The [`ssh_session`](src/core/prompts/tools/native-tools/ssh_session.ts) tool prompt now documents password caching behavior (the model no longer needs to pass the password on reconnect) and the output truncation pattern with artifact_id for `read_command_output` access.

## [0.6.6] - 2026-07-22

### Fixed

- **SSH Session Disconnecting Immediately After Connect**: Removed stale `SshSessionRegistry.removeSession()` calls from `close`/`error` event handlers in [`SshSessionRegistry.ts`](src/core/tools/helpers/SshSessionRegistry.ts:73). When `handleKillTerminal` killed an old session and deleted its map entry, the old session's asynchronous `close` event would fire later and call `removeSession(this.host, this.port)` — which operates by host:port key, not object reference — accidentally finding and killing any new session created at the same host:port. The `isDead` flag is sufficient for all cleanup; `getOrCreateSession()` and `getSessions()` already check it.

- **ANSI Escape Sequences Bleeding Into SSH Output**: Added [`stripAnsi()`](src/core/tools/helpers/SshSessionRegistry.ts:4) to strip CSI sequences (e.g. cursor show/hide `?25h`, cursor up `?251A`), OSC sequences, and control characters from SSH stdout/stderr output so command results are cleanly parseable by the model.

### Changed

- **SSH Tool Description Warns Against Never-Exiting Commands**: Added prominent rule #2 in the [`ssh_session`](src/core/prompts/tools/native-tools/ssh_session.ts:3) tool description warning the model to NEVER run foreground processes that run indefinitely (e.g. `docker compose up` without `-d`, `tail -f`, `ping`, `watch`), with explicit guidance to use detached/one-shot alternatives instead.

## [0.6.5] - 2026-07-22

### Fixed

- **SSH Kill Terminal Not Unblocking the Model**: Killing an SSH session via the terminal badge now properly aborts the current task's terminal process. Previously, [`handleKillTerminal`](src/core/webview/handlers/taskHandler.ts:156) called [`SshSessionRegistry.removeSession()`](src/core/tools/helpers/SshSessionRegistry.ts:172) → `session.close()` → `child.kill()` (SIGTERM), but never resolved the `abortPromise` in [`Promise.race`](src/core/tools/SshSessionTool.ts:125). Since the kill handler now also calls `task.handleTerminalOperation("abort")` → `sshProcess.abort()` → `triggerAbort()` → the `abortPromise` resolves, allowing the model to unblock with `"[Command execution aborted by user]"` instead of hanging forever.

### Added

- **Screenshots Saved to Disk with URL Labels**: Both [`BrowserScreenshotTool`](src/core/tools/BrowserTools.ts:232) and [`RenderPreviewTool`](src/core/tools/BrowserTools.ts:401) now save screenshots to `.mirror-vs/screenshots/` with URL-derived filenames via the existing [`saveScreenshot()`](src/core/tools/BrowserTools.ts:97) utility (updated to accept an optional `label` parameter). Added [`BrowserService.getCurrentUrl()`](src/services/browser-service.ts:425) to retrieve the page URL for labeling. The tool result includes the saved file path so the model can reference screenshots by filename when creating documents.

## [0.6.4] - 2026-07-21

### Fixed

- **`alwaysAllowBrowser` not persisting after refresh**: Added `alwaysAllowBrowser` to the destructuring in `getStateToPostToWebview()` in [`MirrorProviderState.ts`](src/core/webview/MirrorProviderState.ts:159) — it was present in the return object but never extracted from global state.
- **Global auto-approval On/Off toggle could never enable**: The message router at [`messageRouter.ts`](src/core/webview/messageRouter.ts:390) was calling `handleAutoApprovalEnabled(provider)` without passing `message.bool`, so the handler always received `undefined` → defaulted to `false`, making it impossible to turn auto-approval back on after disabling it.

### Changed

- **AutoApproveDropdown redesign**: Compact chip layout with slim header, inline On/Off pill, Settings button, and flex-wrap chip grid. Removed separate footer bar with Select All/None buttons.

## [0.6.3] - 2026-07-21

### Added

- **Kill Running Terminals & SSH Sessions**: Added kill buttons (OctagonX icon, hidden until hover) to each terminal row in the [`TerminalStatusBadge`](webview-ui/src/components/chat/TerminalStatusBadge.tsx:125) popover. SSH sessions now appear in the active terminals list (Server icon) alongside VSCode terminals (Terminal icon). New [`handleKillTerminal`](src/core/webview/handlers/taskHandler.ts:156) backend handler routes kills to [`TerminalRegistry.killTerminal()`](src/integrations/terminal/TerminalRegistry.ts:330) or [`SshSessionRegistry.removeSession()`](src/core/tools/helpers/SshSessionRegistry.ts:172) using deterministic negative IDs from host:port hashes. Added [`SshSessionRegistry.getSessions()`](src/core/tools/helpers/SshSessionRegistry.ts:181) to expose live SSH sessions. Added `type`, `host`, `port` fields to [`TerminalInfo`](packages/types/src/vscode-extension-host.ts:286), `"killTerminal"` to [`WebviewMessage.type`](packages/types/src/vscode-extension-host.ts:481), and `terminalId`/`terminalType` payload fields. Badge always visible now — shows "—" when no terminals active.

- **Browser Tool Chat Rendering**: Added 8 browser tool rendering cases to [`ChatRow.tsx`](webview-ui/src/components/chat/ChatRow.tsx:1062) — `browserNavigate`, `browserClick`, `browserType`, `browserScreenshot`, `browserScroll`, `browserSelect`, `browserEvaluate`, and `renderPreview`. Each renders a header with tool-specific icon (globe, debug, edit, camera, move, check, terminal, preview) and relevant parameters. Previously all browser tool calls fell through to `default: return null` and were invisible in the chat history.

- **Browser Tool Approvals in MirrorSayTool**: Added all 8 browser tool names (`browserNavigate`, `browserClick`, `browserType`, `browserScreenshot`, `browserScroll`, `browserSelect`, `browserEvaluate`, `renderPreview`) to the [`MirrorSayTool`](packages/types/src/vscode-extension-host.ts:819) `tool` union type, with browser-specific properties (`url`, `selector`, `text`, `direction`, `amount`, `value`, `script`, `width`, `height`).

- **Browser Tool Auto-Approval**: Added `alwaysAllowBrowser` toggle throughout the full auto-approval chain — [`GlobalSettings`](packages/types/src/global-settings.ts:114) schema, [`ExtensionState`](webview-ui/src/context/ExtensionStateContext.tsx:31) context, [`AutoApproveToggle`](webview-ui/src/components/settings/AutoApproveToggle.tsx:7) config, [`AutoApproveDropdown`](webview-ui/src/components/chat/AutoApproveDropdown.tsx:21) popover, [`AutoApproveSettings`](webview-ui/src/components/settings/AutoApproveSettings.tsx:21) props, and [`useAutoApprovalToggles`](webview-ui/src/hooks/useAutoApprovalToggles.ts:8) / [`useAutoApprovalState`](webview-ui/src/hooks/useAutoApprovalState.ts:3) hooks. Includes English i18n keys under `settings.autoApprove.browser` and `chat.browser.*` namespaces.

- **Browser Chat Translation Keys**: Added 16 translation keys under the `browser` namespace in [`en/chat.json`](webview-ui/src/i18n/locales/en/chat.json:487) — `wantsTo*` and `did*` variants for each of the 8 browser tools.

- **Persistent SSH Session Tool (`ssh_session`)**: New native persistent shell process channel supporting `connect`, `execute`, and `disconnect` actions. Maintains remote connections alive across turns to prevent SSH rate-limiting or firewall blocks caused by repeated authentication attempts. Includes a stdout completion sentinel (`__SSH_COMMAND_FINISHED__ $?`) to securely capture output and return codes without closing the connection. Integrated into `NativeToolCallParser` for native streaming and validation.

### Changed

- **Auto-Approve Popover Design**: Redesigned [`AutoApproveDropdown`](webview-ui/src/components/chat/AutoApproveDropdown.tsx:152) with proper VS Code theme colors — `bg-vscode-dropdown-background`, `border-vscode-dropdown-border`, `text-vscode-foreground`. Reduced popover width to `w-[min(400px,calc(100vw-2rem))]`, improved spacing and typography with section headers, centered icon layout, and border separator between settings and global toggle.

- **Auto-Approve Toggle Design**: Replaced [`AutoApproveToggle`](webview-ui/src/components/settings/AutoApproveToggle.tsx:92) Button `variant` prop with manual `className`-based styling. Enabled state: `bg-vscode-button-background text-vscode-button-foreground shadow-sm border`. Disabled state: `bg-transparent text-vscode-foreground border border-vscode-dropdown-border/40`. Icon opacity: 100% (enabled) vs 60% (disabled) for clearer visual state differentiation.

- **Browser Navigation Timeouts**: Reduced [`browser-service.ts`](src/services/browser-service.ts:239) navigate timeout from 30s to 10s (`page.goto` timeout) and hard wait from 10s to 3s, preventing 40-second hangs on connection failures.

### Fixed

- **Tesseract.js OCR Bundling & Extension Host Fallback**: Fixed Tesseract worker and WASM core module bundling in [`packages/build/src/esbuild.ts`](packages/build/src/esbuild.ts:138) to copy full `tesseract.js/src`, `tesseract.js-core`, and runtime dependencies (`regenerator-runtime`, `wasm-feature-detect`, `zlibjs`, `bmp-js`, `is-url`) into `src/dist/tesseract-worker` and `src/dist/node_modules/`. Resolved runtime `MODULE_NOT_FOUND` worker crashes in VS Code Extension Host. Lowered extracted text length filter threshold from `> 20` to `> 0` in [`image-cleaning.ts`](src/api/transform/image-cleaning.ts:120) to retain short UI text and labels.

- **Interactive SSH Command Hanging & SIGINT Abort Support**: Updated `SshSessionRegistry.ts` command execution format from multiline `{ command } </dev/null` to single-line subshell `(command) </dev/null` to prevent interactive SSH shell sessions from hanging at secondary `>` prompts. Implemented `session.abort()` sending `\x03` (Ctrl+C / SIGINT) to `stdin` and registered `SshTerminalProcess` on `task.terminalProcess` to enable instant UI termination of active SSH commands.

- **Terminal Command UI Stop Button**: Updated `ChatView.tsx` to set `isStreaming={isStreaming || mirrorAsk === "command_output"}` on `ChatTextArea`, ensuring the UI Send/Stop button morphs to a functional Stop button whenever background or terminal tool commands are executing.

- **Screenshots Not Sent to Vision Model**: Fixed both [`BrowserScreenshotTool`](src/core/tools/BrowserTools.ts:198) and [`RenderPreviewTool`](src/core/tools/BrowserTools.ts:335) passing base64 screenshot data as plain text embedded in a string literal — despite claiming "(Base64 data hidden from output but sent to vision model)". `pushToolResult` only extracts image blocks from `Array<Anthropic.ImageBlockParam>` entries; plain strings produce zero image blocks. Now passes proper `{ type: "image", source: { type: "base64", media_type: "image/png", data } }` blocks alongside text blocks, so screenshots actually reach the model's vision system.

- **Auto-Approval Not Persisting After Browser Toggle**: Fixed root cause in [`MirrorProviderState.getState()`](src/core/webview/MirrorProviderState.ts:366) missing `alwaysAllowBrowser` in its return object. All other `alwaysAllow*` fields (ReadOnly, Write, Execute, Mcp, ModeSwitch, Subtasks, FollowupQuestions) were present, but `alwaysAllowBrowser` was omitted. The value WAS being saved to VS Code global state via `handleUpdateSettings`, but `getState()` never returned it → `checkAutoApproval()` always saw `undefined` → defaulted to `false`.

- **ERR_CONNECTION_REFUSED Browser Hangs**: Added specific [`ERR_CONNECTION_REFUSED`](src/services/browser-service.ts:256) error handling in browser navigation, providing a clear, actionable error message instead of a generic timeout when the target server isn't running.

- **Non-Vision Model Safety**: Confirmed [`maybeRemoveImageBlocks`](src/api/transform/image-cleaning.ts:6) properly strips image blocks for models without vision support (e.g. DeepSeek has `supportsImages: false`), converting them to `"[Referenced image in conversation]"` text placeholders before API requests.

- **Orchestrator Hangs When Sending Images to Non-Vision Models**: Fixed a critical ordering bug in [`TaskApiRequest.ts`](src/core/task/TaskApiRequest.ts:527) where the `AbortController` was created 72 lines _after_ `maybeRemoveImageBlocks()` — meaning Tesseract.js OCR could hang indefinitely on large user-attached images with no way for the user to cancel. The abort controller is now created _before_ `maybeRemoveImageBlocks`, and the OCR call is wrapped in a `Promise.race` with the abort signal so `cancelTask` actually works during OCR. Additionally added a 30-second timeout to the Tesseract.js `recognize()` call in [`image-cleaning.ts`](src/api/transform/image-cleaning.ts:82) so that even without user cancellation, a stuck OCR worker won't block the API request forever — it gracefully falls back to a text reference on timeout.

### Changed

- **Image Attach/Paste Unlocked for Non-Vision Models**: [`shouldDisableImages`](webview-ui/src/components/chat/hooks/useChatMessages.tsx:964) no longer gates on `!model?.supportsImages` — the OCR fallback for non-vision models already handles images at API-request time. Users can now attach (via the Image icon button at the bottom-right of the textarea) and paste (via clipboard paste handler in [`ChatTextArea.tsx`](webview-ui/src/components/chat/ChatTextArea.tsx:688)) images regardless of model vision capability. Also fixed the same guard in edit mode [`ChatRow.tsx`](webview-ui/src/components/chat/ChatRow.tsx:1529) inline editing. The max images per message limit (20) is still enforced.

### Added

- **DOM Page Text in Browser Screenshots**: Both [`BrowserScreenshotTool`](src/core/tools/BrowserTools.ts:222) and [`RenderPreviewTool`](src/core/tools/BrowserTools.ts:393) now include the page's DOM `textContent` in the tool result text block (under `--- Page Text Content ---`), giving the model readable page content alongside the screenshot image. Extracted from Puppeteer's `document.body.innerText` — no additional overhead.

- **Lightweight OCR Fallback for Non-Vision Models**: [`maybeRemoveImageBlocks`](src/api/transform/image-cleaning.ts:40) is now `async` and uses [Tesseract.js](https://github.com/naptha/tesseract.js) to OCR screenshots when the model doesn't support images. When DOM page text is present and substantive (≥50 chars), the image is replaced with a brief text reference. When DOM text is empty or insufficient (e.g. canvas/iframe-heavy pages), OCR extracts text from the base64 screenshot data. Vision models pass through completely unaffected — zero OCR cost. OCR errors are caught gracefully with fallback text. Both call sites ([`TaskApiRequest.ts:526`](src/core/task/TaskApiRequest.ts:526), [`condense/index.ts:308`](src/core/condense/index.ts:308)) have `await` added.

### Changed

- **`maybeRemoveImageBlocks` is Now Async**: Signature changed from `function maybeRemoveImageBlocks(...): ApiMessage[]` to `async function maybeRemoveImageBlocks(...): Promise<ApiMessage[]>`. Added lazy OCR via Tesseract.js at API-request time, so vision models never pay OCR latency. Added 4 new unit tests covering OCR success, empty OCR result, OCR error, and short-DOM-text-with-OCR-fallback scenarios.

## [0.6.2] - 2026-07-19

### Added

- **Persistent SSH Session Tool (`ssh_session`)**: Introduced a native persistent shell process channel supporting `connect`, `execute`, and `disconnect` actions. Maintains remote connections alive across turns to prevent SSH rate-limiting or firewall blocks caused by repeated authentication attempts. Includes a stdout completion sentinel (`__SSH_COMMAND_FINISHED__ $?`) to securely capture output and return codes without closing the connection. Integrated into `NativeToolCallParser` for native streaming and validation.

- **Multi-Anchor Visual Tracking**: New scroll anchoring system that tracks ALL rendered `[data-index]` elements' visual positions each frame via RAF polling loop. Compensates for content growth below the viewport during streaming by accumulating sub-pixel drift across frames (∼0.033px/frame) and applying scroll compensation when the accumulator crosses ±1px. Anti-oscillation ensures post-compensation positions become the next frame's baseline. Includes a drift accumulator (`driftAccumulatorRef`) that prevents sub-pixel drift from silently accumulating without ever triggering compensation.

- **`data-ts` Attribute for Stable Element Keying**: Added `data-ts={message.ts}` to [`ChatRow`](webview-ui/src/components/chat/ChatRow.tsx:144) and `data-ts={task.ts}` to [`TaskHeader`](webview-ui/src/components/chat/TaskHeader.tsx:39). The anchor system now prefers `data-ts` keys (timestamps) over Virtuoso's recycled `data-index` keys, providing stable identity across DOM node recycling.

- **User Scroll Intent Detection**: All scroll input handlers (wheel, pointer drag, keyboard) now timestamp a shared `lastUserScrollInputRef` on ANY scroll motion in ANY direction. The RAF loop uses a 150ms grace period after the last input timestamp to detect active user scrolling and pause compensation, preventing the system from fighting user-initiated scrolling.

- **`overflow-anchor: none` CSS**: Added [`overflow-anchor: none`](webview-ui/src/index.css:624) to scrollable containers to disable the browser's native scroll anchoring, which was competing with the custom implementation.

- **Scroll-to-Bottom Click Guard**: Added `isClickingScrollToBottomRef` to prevent spurious `atBottomStateChange(false)` signals during the scroll-to-bottom button click sequence from triggering unintended phase transitions.

### Changed

- **`handleRowHeightChange` Always Pins in Anchored Follow**: Removed the `isStreaming` gate from the force-pin condition — when in `ANCHORED_FOLLOWING` phase, row height changes now always trigger a scroll-to-bottom, regardless of streaming state.

- **`atBottomStateChangeCallback` Logic Restructured**: Merged pointer-scroll and isStreaming branches into a unified `!isAtBottom` handling path. Removed `isStreaming` dependency from the callback, preventing stale closure issues. Early return added for `isClickingScrollToBottomRef` to avoid racing with button-initiated scroll-to-bottom.

- **Removed `rangeChanged` from Virtuoso Props**: Deleted the unused [`rangeChanged={handleRangeChanged}`](webview-ui/src/components/chat/ChatView.tsx:371) prop from the Virtuoso component, cleaning up a stale callback reference.

### Fixed

- **Content Shifting Up During Streaming**: Multi-Anchor Visual Tracking with drift accumulator compensates for content growth below the viewport in real time, preventing the visual content shift (Bug 2). The drift accumulator solves the sub-pixel problem where individual per-frame deltas (∼0.033px) are too small for a raw threshold but accumulate significantly over 30+ frames.

- **Scroll Lock During Downward Scrolling**: Previously, only upward scroll events timestamped `lastUserScrollInputRef`, causing the RAF loop to fight downward scrolling. All handlers now timestamp any scroll motion, allowing the 150ms grace period to suppress compensation during active scrolling.

- **Keyboard Scroll Not Recognized**: The keyboard handler now includes `PageDown` and `ArrowDown` in its scroll-intent detection, ensuring downward keyboard scrolling also timestamps `lastUserScrollInputRef`.

## [0.6.1] - 2026-07-18

### Added

- **MirrorHero Mascot Upgrade**: Enhanced the welcome screen mascot with 3 new moods — `silly` (wink + tongue out), `love` (heart eyes with floating hearts), and `surprised` (wide O mouth with shake animation). Added pupil tracking that follows cursor position on hover. Introduced auto-blink every 3-4 seconds and a double-click celebration animation with sparkle bursts. The mood cycle now rotates through all 7 moods instead of 4.

- **New Chat UI Components**: Extracted [`ChatActionBar`](webview-ui/src/components/chat/ChatActionBar.tsx) and [`ChatToolbar`](webview-ui/src/components/chat/ChatToolbar.tsx) as standalone components from the monolithic [`ChatView`](webview-ui/src/components/chat/ChatView.tsx). Added [`ChatWelcomeContent`](webview-ui/src/components/chat/ChatWelcomeContent.tsx) for the empty-state welcome screen. Chat message logic extracted into the [`useChatMessages`](webview-ui/src/components/chat/hooks/useChatMessages.tsx) hook with 1,872 lines of dedicated message orchestration.

### Changed

- **Massive Task & Provider Refactor**: Decomposed the monolithic [`Task`](src/core/task/Task.ts) (3,730→~300 lines) and [`MirrorProvider`](src/core/webview/MirrorProvider.ts) (2,035→~300 lines) classes into 17 modular domain-specific service files. New modules include [`TaskApiRequest`](src/core/task/TaskApiRequest.ts), [`TaskLifecycle`](src/core/task/TaskLifecycle.ts), [`TaskMainLoop`](src/core/task/TaskMainLoop.ts), [`TaskUserInteraction`](src/core/task/TaskUserInteraction.ts), [`TaskConversationHistory`](src/core/task/TaskConversationHistory.ts), [`TaskContextManagement`](src/core/task/TaskContextManagement.ts), [`TaskGetters`](src/core/task/TaskGetters.ts), [`TaskToolTracking`](src/core/task/TaskToolTracking.ts), [`TaskMirrorMessages`](src/core/task/TaskMirrorMessages.ts). Webview side decomposed into [`MirrorProviderDelegation`](src/core/webview/MirrorProviderDelegation.ts), [`MirrorProviderState`](src/core/webview/MirrorProviderState.ts), [`MirrorProviderHelpers`](src/core/webview/MirrorProviderHelpers.ts), [`MirrorProviderProfileManager`](src/core/webview/MirrorProviderProfileManager.ts), [`MirrorProviderSessions`](src/core/webview/MirrorProviderSessions.ts), [`MirrorProviderTaskHistory`](src/core/webview/MirrorProviderTaskHistory.ts), [`MirrorProviderTaskLifecycle`](src/core/webview/MirrorProviderTaskLifecycle.ts), and [`MirrorProviderWebview`](src/core/webview/MirrorProviderWebview.ts). Across 24 files: ~9,600 insertions, ~7,500 deletions (+2,100 net lines).

### Fixed

- **Double-send bug**: Messages responding to interactive asks (`followup`, `tool`, etc.) were both queued on the frontend and auto-drained by the extension, causing the same message to appear in both the chat and the queue. Fixed in 3 places: (1) [`handleSendMessage`](webview-ui/src/components/chat/hooks/useChatMessages.tsx:746) queue guard — restored `isRespondingToAsk` exclusion so non-terminal asks bypass the queue; (2) [`messageWillQueue`](webview-ui/src/components/chat/hooks/useChatMessages.tsx:654) — same logic for UI indicator; (3) [`tryDrainQueuedMessage`](src/core/task/TaskUserInteraction.ts:366) — restricted auto-drain to only `completion_result`/`resume_completed_task` (terminal asks); interactive asks never auto-drain. Terminal commands (`command`, `command_output`) still queue messages as expected.
- **Newline at EOF in [`package.json`](src/package.json)**: Added missing trailing newline for POSIX compliance.

## [0.6.0] - 2026-07-16

### Added

- **Pipeline System for ComfyUI Workflows**: Introduced a full pipeline architecture for image generation. Pipelines are discoverable from built-in, global (`~/.mirror/pipelines/`), and project (`.mirror/pipelines/`) sources via a new `PipelineRegistry`. Supports 7 pipeline types: txt2img, txt2img-flash, img2img, inpaint, outpaint, upscale, and remove-bg. Includes auto-selection with user override through `GenerateImageParams.pipeline`.
- **Pipeline Settings UI**: New `PipelineSettings` component in Settings > Experimental > Image Generation for browsing, importing, deleting, and setting default pipelines.
- **Workflow Format Normalization**: `WorkflowEngine.normalizeWorkflow()` handles both legacy (array-based) and modern (object-based) ComfyUI workflow formats with format-aware prompt injection.
- **WorkflowEngine Refactoring**: All 6 task methods (`generate`, `img2img`, `inpaint`, `outpaint`, `upscale`, `removeBg`) use `PipelineRegistry.resolve()` instead of hardcoded `loadWorkflowSync()`.
- **Pipeline Webview Handlers**: New `pipelineMessageHandler` with `requestPipelines`, `importPipeline`, `deletePipeline`, `setDefaultPipeline` operations, wired into the message router.
- **Audio & Video Workflow Support**: Added `txt2audio.json` and `txt2video.json` built-in workflows. Updated `pipeline-meta.json` with audio and video pipeline definitions. Extended `HardwareDetector` with audio/video hardware requirements and detection logic.
- **Per-Pipeline Experiments**: Added 8 new experiment types (`TXT2IMG`, `IMG2IMG`, `INPAINT`, `OUTPAINT`, `UPSCALE`, `REMOVE_BG`, `TXT2AUDIO`, `TXT2VIDEO`) replacing the single `IMAGE_GENERATION` toggle. Each pipeline type can be independently enabled/disabled via the experiment system.
- **OpenRouter Cloud Generation**: New `OpenRouterRuntime` class supporting cloud-based generation for all pipeline types (txt2img, img2img, inpaint, outpaint, upscale, remove-bg, txt2audio, txt2video). Integrated into the message router with secure API key storage.
- **Per-Type Provider Selection**: Each pipeline channel now has its own provider dropdown (Local ComfyUI / Cloud OpenRouter) and model/pipeline selector, enabling mixed configurations (e.g., txt2img via OpenRouter, img2img via ComfyUI).

### Changed

- **ImageGenerationSettings UI Redesign**: Overhauled the settings page with an info guide section, logical grouping into Image Pipelines (6 types) and Media Pipelines (2 types), inline pipeline import dialog (AlertDialog with Textarea), and per-channel descriptions for clearer understanding. Each channel card now has an "Import" link and button, eliminating the need to switch to the Pipelines tab.
- **Translation System Update**: Added 13 new i18n keys for guide text, pipeline group labels, and import dialog. Updated locale file structure with new `imageGeneration` and `experimental.*` entries.

### Fixed

- **Connection-Based Prompt Injection for ComfyUI Workflows**: Fixed the "hands" bug where image generation always produced hand-related artifacts regardless of the prompt. [`injectPrompt`](src/services/image-runtime/workflows/engine.ts:438) and [`injectNegativePrompt`](src/services/image-runtime/workflows/engine.ts:482) now trace KSampler/SamplerCustom `positive`/`negative` connections instead of relying on `_meta.title` labels. User-imported pipelines from ComfyUI may have CLIPTextEncode node titles that don't match their wiring — this caused the negative prompt text (`"deformed, extra fingers"`) to be used as positive conditioning, making the model generate hand artifacts. Connection-based lookup follows the actual data flow, matching how ComfyUI processes prompts.

- **Missing Experiment Translation Keys**: Added 8 missing translation entries (`TXT2IMG` through `TXT2VIDEO`) with `name` and `description` fields to the English locale. Previously, the `ExperimentalFeature` component rendered raw translation keys as UI text because these keys were absent from all 18 locale files.

- **LLM Model Picker Snap-Back**: Fixed the native `<select>` dropdown for DeepSeek/Claude/Ollama models near the chat input jumping back to the previous selection immediately after choosing a new model. The root cause was `handleModelChange` calling `postStateToWebview()`, which pushed the full extension state back to the webview. `setProviderSettings()` cleared all non-secret ProviderSettings keys first, then applied only the partial modelChange fields — `mergeExtensionState()` replaced the webview's complete `apiConfiguration` with this partial version, causing `useSelectedModel()` to recompute and the controlled `<select>` to snap back. Fix: removed the `postStateToWebview()` call since the webview already has the correct local value.

- **VSCodeDropdown Race Condition in Image Gen Settings**: Fixed a FAST web component race condition where the image generation model dropdown would sometimes reset to a stale value. Applied a local buffer state + key remount pattern to isolate the dropdown from live prop updates.

- **Text-to-Audio Pipeline Not Exposed to LLM**: Fixed the `generate_image` tool definition and capabilities section omitting audio generation from the LLM's tool schema. The tool description now explicitly mentions "generate audio clips from text descriptions", with a `"txt2audio"` pipeline example. `capabilities.ts` updated to mention audio generation alongside image generation.

- **ComfyUI Audio Output Handling**: Fixed `ComfyUIProvider.pollForResult()` only reading `output.images` but not `output.audio` from ComfyUI history responses. `SaveAudio` nodes return audio under `output.audio` with `{ filename, subfolder, type }`. The poller now iterates audio outputs, fetches via `/view` endpoint, and returns `data:audio/wav;base64,...` data URLs.

- **GenerateImageTool Audio Support**: Fixed `GenerateImageTool.ts` rejecting `data:audio/...` data URLs. Added `audioMatch` regex alongside `imageMatch`, proper audio file extension handling (`.wav`, `.mp3`, `.flac`, `.ogg`, `.aac`, `.m4a`, `.webm`), and text-based reporting for audio results (since audio can't be rendered in an image viewer).

- **Generate-then-Edit Model Confusion**: Fixed the LLM creating a completely new image instead of editing the previously-generated one when the user asks to modify it (e.g. "make it a sketch"). Added a `CRITICAL` section to the `generate_image` tool description with explicit instructions and 3 concrete examples demonstrating the generate → edit chaining pattern. Updated `capabilities.ts` with a bold callout about requiring the `image` parameter for edits, and added `"img2img"` to the listed available pipelines.

- **Pipeline Badge in Frontend Chat Messages**: Added `pipeline` and `inputImage` fields to the `MirrorSayTool` interface in `vscode-extension-host.ts`. The `GenerateImageTool` approval message now includes `pipeline: pipelineType` (with value `"img2img"`, `"txt2img"`, etc.) and `inputImage` path when editing. `ChatRow.tsx` renders a styled pipeline badge and input image indicator in both the approval prompt and the completed/done message.

- **ComfyUI Error Categorization**: Added `prompt_outputs_failed_validation` error pattern to `comfyui-errors.ts` with `workflow_validation` category and actionable suggestion. Fixed JSON error parser to handle flat `{type, message}` error objects from ComfyUI (previously only handled nested `{error: ...}` responses).

- **False-Positive SIGTERM Error Suppression**: Fixed `RuntimeManager` emitting "Process exited with code null (signal SIGTERM)" errors on every intentional ComfyUI shutdown. Changed exit code check from `code !== 0` to `code !== null && code !== 0`, so signal-based kills (clean shutdown) no longer trigger error events.

- **Failed Pipeline Model Identification**: When a pipeline fails during image generation, the error message and structured LLM payload now include the pipeline slug and model name (e.g. `Pipeline "txt2img-flash" with model "sd_xl_turbo" failed: ...`), so users know exactly which pipeline configuration to fix in ComfyUI.

- **Model-Aware Pipeline Auto-Select for Turbo Models**: Fixed `PipelineRegistry.autoSelect()` only checking prompt keywords (e.g. "fast") when auto-selecting a pipeline, completely ignoring the model name. When a turbo model (e.g. `sd_xl_turbo`, `sdxl_turbo`) is selected, the system now automatically picks a compatible pipeline (e.g. `txt2img-flash` with SamplerCustom + SDTurboScheduler) instead of the standard `txt2img` pipeline (KSampler), preventing `prompt_outputs_failed_validation` errors. Threaded the model name through `resolveWorkflow()` in both `ComfyUIProvider` and `ComfyCloudProvider`.

### Removed

- **Global Pipeline Allowlist**: Removed the global pipeline allowlist UI section, security tokens section, and per-model pipeline assignment from experimental settings. Users now import pipelines per-channel and manage them independently.

- **Builtin Pipelines**: Removed all default (builtin) pipeline discovery (`discoverBuiltin()` no longer loads from workflows directory). Pipelines must be explicitly imported by the user. Updated `pipeline-registry` tests to reflect zero builtins on initialization.

### Added

- **Active Terminal Popover**: The terminal status badge next to session artifacts is now clickable and opens a popover listing all actively running terminals, showing terminal ID, current command, working directory, and task association. Added `TerminalInfo` interface and `activeTerminals` state to `ExtensionState`.

- **Per-Pipeline Delete Buttons**: Added delete button per pipeline in each channel section of `ImageGenerationSettings`, allowing users to remove imported pipelines directly from the channel card without switching to the Pipelines tab.

### Changed

- **PipelineImport Behavior**: `importPipeline()` no longer auto-selects the imported pipeline as the user default. The user must explicitly set a default per channel if desired.

## [0.5.6] - 2026-07-12

### Changed

- **Documentation Tone Overhaul**: Rewrote all provider and available-tools documentation with a friendlier, more approachable tone — balancing clarity with personality.
- **Branding Consistency**: Updated naming and references across documentation, locale README files, test snapshots, and internal scripts for consistent branding.
- **Publish Script Branch Naming**: Updated branch name prefix in the types package publish script to match current naming conventions.

### Removed

- **Deprecated Image Assets**: Removed stale image files and references from the MCP documentation that were no longer in use.

## [0.5.3] - 2026-07-10

### Added

- **Web Search Tool**: Added a new `web_search` native tool enabling the assistant to perform live web searches via DuckDuckGo HTML endpoint. The tool parses result snippets and returns the top 5 results with URLs, giving the assistant real-time web access during task execution. Includes a new `WebSearchTool` class, prompt registration under `native-tools`, proper tool-use type definitions, and integration with `MirrorProvider` and `webviewMessageHandler`.
- **Web Search Type Definitions**: Added `web_search` to the shared tool types (`tools.ts`), `task.ts`, and `mode.ts` type systems to ensure proper tool routing and validation.
- **modelChange Message Type**: Added a new `modelChange` message type to the `WebviewMessage` interface in `vscode-extension-host.ts`, with handler support in `webviewMessageHandler.ts` and `ChatView.tsx` for seamless model switching updates from the webview.
- **Cancel Button on Auto-Approve Countdown Timer**: Added a visible Cancel (XCircle icon) button on the follow-up auto-approve countdown timer bar in `FollowUpSuggest`. Users can now manually cancel the auto-approve countdown via click, which triggers `cancelAutoApprovalTimeout()` to clear the pending timeout. Includes i18n support with a `cancelTimer` translation key.
- **Queued Message Auto-Processing After Task Completion**: Added automatic processing of queued messages after each task loop completes. When `didEndLoop` is detected in `initiateTaskLoop()`, one queued message is dequeued and submitted as user feedback wrapped in `<user_message>` tags, enabling sequential queue draining without blocking.
- **Session Rename in Chat Header**: Added inline session rename directly in the ChatView header. Click the session name (or "Unnamed session") next to the Mirror VS branding to edit it inline — Enter to save, Escape to cancel.
- **i18n Keys for Session Rename**: Added `namePlaceholder`, `renameTooltip`, and `unnamed` translation keys under the `chat:task` namespace.

### Removed

- **Conversation Mode**: Removed the `💬 Conversation` mode definition from `packages/types/src/mode.ts`, the special `alwaysAvailable` bypass in `src/core/tools/validateToolUse.ts`, and all associated test cases from both `modes.spec.ts` and `validateToolUse.spec.ts`.
- **Session Grouping from History View**: Removed `SessionGroupItem` and the `SessionGroup` abstraction entirely. History tasks are now rendered directly as `TaskGroupItem` lists without session wrapping, matching the correct architecture where sessions are individual entities containing sequential tasks.

### Changed

- **Approve/Reject Preserve Input Text**: Approve and Reject buttons now preserve the user's input text in the text area after clicking, allowing users to continue editing and send it later via Enter or the Send button instead of losing their draft.
- **HistoryView Simplified**: Removed `useExtensionState`, `vscode`, `SessionGroup` type, and `SessionGroupItem` imports. Removed `handleRenameSession`, `sessionGroupsWithSelection`, and `toggleSessionExpand` logic. Tasks render directly via `TaskGroupItem` from `useGroupedTasks().groups`.
- **useGroupedTasks Cleaned**: Removed `buildSessionGroups()`, `collectAllSubtasks()`, `expandedSessionIds` state, `sessionNames` parameter, and `toggleSessionExpand` callback.
- `useGroupedTasks()` now returns only `{ groups, flatTasks, toggleExpand, isSearchMode }`.
- **Code Cleanup**: Minor cleanup across task services and webview message handling, removing unused `MessageQueueService` imports and streamlining type references.

### Fixed

- **UI Grayed-Out After Idle/Inactive Time**: Fixed the model input area getting stuck in a disabled state after webview suspension or extended idle periods. `sendingDisabled` now resets via a sync `useEffect` when streaming stops (`isStreaming` → `false`) and via the `didBecomeVisible` handler on webview visibility restoration, ensuring the chat input reliably returns to an active state.
- **Approve/Reject Buttons Sending Input Text**: Fixed Approve and Reject buttons no longer bundling the input box text with the button response. Button responses are now sent independently without touching the input buffer.

## [0.5.2] - 2026-07-09

### Added

- **Custom API Provider Model Resolution**: The `useSelectedModel` hook now properly resolves model ID and info for the custom API provider, enabling seamless UI integration for custom OpenAI-compatible providers.
- **Custom API Key Secrecy**: `customApiKey` is now included in the secret state keys list, ensuring it's handled securely across all state persistence operations.
- **Custom Provider Config Detection**: `checkExistApiConfig` now correctly detects `customBaseUrl` and `customModelId` as valid configuration values, preventing false "not configured" warnings.

### Changed

- **Simplified Task Header**: Heavily streamlined the task header component by removing the statistics panel, context window progress bar, cache metrics, cost breakdown, condensed context button, model activity indicator, and todo list display. The header now focuses on task metadata and navigation controls only.
- **Model Selector in Chat Footer**: Replaced the full ModelPicker popover (with search, pricing, and custom model management) with a compact native `<select>` dropdown in the ChatTextArea footer bar, directly replacing the old ApiConfigSelector popup for quicker model switching.
- **Todo Button Always Visible**: The todo list button in the header is now unconditionally rendered, giving users constant access to view active todos even when none have been set yet.
- **Task Queue Drain Simplification**: Removed the automatic message queue draining during ask/tool approval states in `Task.ts`, simplifying the flow-control logic and preventing unintended auto-responses to queued messages.

### Fixed

- **Custom Models in Dropdown**: The model dropdown now reads both custom models and deleted default models from `localStorage` (keys used by the old ModelPicker), ensuring custom models appear and deleted models are correctly filtered out.
- **Sticky Message Overlap**: Fixed overlapping sticky messages by implementing scroll-position-based tracking with a memoized Virtuoso Item component. Only one message can be sticky at a time, anchored to the last user message at the current scroll position.

## [0.5.1] - 2026-07-08

### Added

- **Custom API Provider**: Added support for fully custom OpenAI-compatible API providers, supporting custom base URLs, API keys, and model IDs.

### Revamped

- **UX Layout Refinement**: Redesigned the "You Said" feedback bubbles and batch file permissions into unified card components. Relocated action buttons (revert, edit, delete) to the card headers to prevent layout shifting and scrollbar overlap issues.

## [0.5.0] - 2026-07-07

### Revamped

- **Major Engine & Architecture Overhaul**: Re-architected the Mirror VS core execution engine and configuration pipeline from the ground up. Restructured all state management, custom mode capabilities, and schemas while delivering a completely revamped, cybernetic blue-to-cyan premium user interface.

## [0.4.2] - 2025-07-22

### Added

- **Browser Tools Config Gate**: Browser navigation tools are now conditionally available based on the `browserToolsEnabled` configuration flag. When disabled, tool schemas are stripped from the LLM's function declarations at the prompt level and intercepted at runtime with a clear system error, preventing wasted tokens and guiding the model toward alternative approaches (file/terminal tools).
- **Abort Signal Support for Parallel Tool Execution**: Orchestrator's `_executeToolsInParallel` now uses `Promise.race` with an abort signal handler, allowing clean task cancellation when the user triggers a stop.
- **Infinite Scroll End Detection**: The `history-loading-trigger` element is now removed once all chat history has been loaded, preventing unnecessary observer cycles.

### Changed

- **Orchestrator Action Count Accuracy**: The sidebar's worked-accordion action count now reads from actual DOM `.tool-card` elements via `querySelectorAll`, ensuring the count matches what's visually rendered rather than relying on a separate counter.
- **Infinite Scroll Scroll-Protection**: A `preserveScroll` flag now disables smooth scroll behavior during history insertion to prevent jarring viewport jumps. A programmatic-scroll sentinel flag (`isProgrammaticScroll`) prevents recursive loading when `scrollTop` is set programmatically.
- **Empty Assistant Response Handling**: When the orchestrator receives an empty assistant response, a system notice is now pushed to history reminding the model to either output a walkthrough summary (if done) or invoke a tool (if still working), along with an early save of the chat history before the continue loop resumes.

### Fixed

- **IntersectionObserver Registration Timing**: The history-loading observer is now registered with a 150ms delay after DOM rebuild, ensuring layout has fully stabilized before observing triggers.

## [0.4.1] - 2025-07-22

### Added

- **New Agent Tools**: Added `run_script` and `run_server` tool support in `agent-parser.ts`, enabling the agent to execute arbitrary scripts and launch long-running servers through dedicated tool call tags with optional terminal naming.
- **Agent Parser Enhancement**: `read_terminal` now accepts `terminal_name` as an optional (rather than required) attribute, defaulting to an empty string if omitted.
- **Agent Parser Flexibility**: `run_command` tool calls now support an optional `terminal_name` attribute for named terminal targeting.

### Changed

- **Welcome Card Redesign**: Simplified the welcome screen with a cleaner, more focused layout — removed feature boxes and decorative glow effects for a minimal, centered design with a beta notice and streamlined messaging.
- **CSS Color System Refinement**: Updated the dark theme color palette with deeper backgrounds (`--bg-deep: #030305`, `--bg-surface: #07070b`), softer blue-primary gradient (`#2563eb → #38bdf8`), and reduced-contrast text hierarchy for improved readability and reduced eye strain.
- **Border & Glass Effects**: Reduced border opacity and glow intensity across all glass-morphism elements for a more subtle, premium appearance.
- **Scroll Behavior**: All `scrollChatToBottom()` calls now pass `true` to force-smooth scroll on message arrival, eliminating jarring jumps during streaming updates.

### Removed

- **Welcome Card Features Section**: Removed the three-feature item list (Context-Aware, Apply Code Instantly, Dual Provider) from the welcome card to reduce clutter and focus on the core value proposition.
- **Welcome Card Glow Animation**: Removed the `welcome-glow` rotating radial gradient element and its associated keyframe animation, simplifying the welcome animation to a clean fade-in-slide-up.

## [0.4.0] - 2025-07-18

### Added

- **Smart Quote & Unquoted Attribute Parsing**: `agent-parser.ts` now handles curly/smart double quotes (`"..."`), curly single quotes (`'...'`), and unquoted values in tool call attributes, improving compatibility with LLM outputs that use typographic quotes.
- **Loop Action Tracking for Repetition Detection**: `orchestrator.ts` now registers tool action keys (name + target) with the loop detector, enabling earlier detection of repetitive tool call patterns.
- **Context Compaction Strategy 5**: Added intelligent summarization of older conversation history when approaching the budget threshold, preserving high-signal content while trimming low-value exchanges.
- **Intermediate Assistant Annotations in UI**: `05-message-handlers.js` now renders intermediate assistant commentary (non-tool-call text between tool calls) as styled annotation blocks inside the Worked accordion, showing the agent's reasoning inline.
- **Tool Card Duration Display**: Historical tool cards in the sidebar now show duration and action count labels (e.g., "Worked (3 actions) in 4.2s", "Failed (1 action)").
- **Structured Agent Memory Output**: Agent memory service now returns memories as structured JSON (`getPersistentMemoryObject()`) with categorized lists (conventions, architectureDecisions, knownPatterns, userPreferences, notes) for clearer LLM consumption.
- **Contextual Memory Goal**: `getContextString()` now accepts an optional `currentGoal` parameter, injecting it into memory context.
- **Streaming Suppression for Tool Loops**: `agent-completer.ts` suppresses intermediate streaming chunks for subsequent tool-loop turns.
