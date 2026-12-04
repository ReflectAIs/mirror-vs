<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=dipeshmajithia.mirror-vs"><img src="https://img.shields.io/badge/VS_Code_Marketplace-v1.1.1-007ACC?style=flat&logo=visualstudiocode&logoColor=white" alt="VS Code Marketplace"></a>
  <a href="https://open-vsx.org/extension/DipeshMajithia/mirror-vs"><img src="https://img.shields.io/badge/Open_VSX-9146FF?style=flat&logo=open-vsx&logoColor=white" alt="Open VSX"></a>
</p>

<h1 align="center">Mirror VS</h1>

<p align="center">
  <strong>An autonomous coding agent for VS Code.</strong>
</p>

<p align="center">
  Read, edit, run commands, debug, and manage multi-tab tasks directly inside your editor using your own API keys or local models.
</p>

<details>
  <summary>🌐 Available languages</summary>

- [English](README.md)
- [Català](locales/ca/README.md)
- [Deutsch](locales/de/README.md)
- [Español](locales/es/README.md)
- [Français](locales/fr/README.md)
- [हिंदी](locales/hi/README.md)
- [Bahasa Indonesia](locales/id/README.md)
- [Italiano](locales/it/README.md)
- [日本語](locales/ja/README.md)
- [한국어](locales/ko/README.md)
- [Nederlands](locales/nl/README.md)
- [Polski](locales/pl/README.md)
- [Português (BR)](locales/pt-BR/README.md)
- [Русский](locales/ru/README.md)
- [Türkçe](locales/tr/README.md)
- [Tiếng Việt](locales/vi/README.md)
- [简体中文](locales/zh-CN/README.md)
- [繁體中文](locales/zh-TW/README.md)

</details>

---

## What is Mirror VS?

Mirror VS (v1.1.1) is a VS Code extension for agentic coding, codebase exploration, and command execution. You bring your own API keys or local models, choose how much autonomy to grant, and review changes before or after they land in your workspace.

> 📖 Documentation: **[reflectai.in](https://www.reflectai.in/)**

---

## Core capabilities

- **Multi-tab task sessions** — Run and switch between multiple tasks in tabs, queue follow-up messages while a task is working, or steer an active run mid-flight
- **File editing & review** — Inspect diffs, review modified files from the file-changes panel, and revert messages (with workspace rollback via checkpoints)
- **Terminal integration** — Run shell commands with output truncation, background command tracking, and inline error explanations
- **Git worktrees & rules** — Work in isolated git worktrees and apply project-level instructions via `AGENTS.md` and `.mirrorignore`
- **Codebase indexing** — Optional semantic indexing for context-aware file retrieval using your configured embedding provider
- **MCP server support** — Connect local (Stdio) or remote (SSE) Model Context Protocol servers
- **Persistent SSH sessions** — Reuse a single remote SSH connection across multiple commands
- **Context management** — Automatic and manual context condensation, with optional routing to a cheaper/faster model for compression
- **Local image generation** — Optional ComfyUI workflow integration for generating and previewing assets

---

## Built-in modes

Mirror VS includes built-in modes tailored to different workflows, and each mode remembers its own provider/model profile:

| Mode                                              | Purpose                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| **💻 Code**                                       | Reading, writing, and editing files, running commands            |
| **🏗️ Architect**                                  | Planning, specs, system design, and technical documentation      |
| **❓ Ask**                                        | Questions, explanations, and read-only codebase Q&A              |
| **🪲 Debug**                                      | Investigating bugs, tracing logs, and diagnosing root causes     |
| **🪃 Orchestrator**                               | Breaking larger tasks into delegated subtasks across modes       |
| **🌐 Browser Tester**                             | Interactive browser testing and UI verification                  |
| **⚡ Free**                                       | Lightweight general-purpose mode using free-tier router defaults |
| **🖥️ Control Device (Live · Experimental)**       | Interactive desktop/device control with live visual feedback     |
| **🕵️ Control Device (Background · Experimental)** | Experimental background device automation                        |
| **✨ Custom Modes**                               | User-defined modes via `.mirrormodes` or extension settings      |

---

## Getting started

### 1. Install

Install from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=dipeshmajithia.mirror-vs) or [Open VSX](https://open-vsx.org/extension/DipeshMajithia/mirror-vs).

### 2. Connect an AI provider

On first launch, the onboarding flow walks you through configuring a provider. Mirror VS supports:

- **Cloud APIs**: OpenRouter, Anthropic, OpenAI, Google Gemini, AWS Bedrock, DeepSeek, Groq, Mistral, Cohere, Together, Fireworks, Perplexity, xAI, and more
- **Local / Self-hosted**: Ollama, LM Studio, and any OpenAI-compatible endpoint

You can save multiple provider profiles and assign different models per mode or dedicate a lightweight model to context compression.

### 3. Start a task

Open Mirror VS from the activity bar or run **Mirror VS: Start New Task** from the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`).

### 4. Slash commands

- `/code` — Switch to Code mode
- `/architect` — Switch to Architect mode
- `/ask` — Switch to Ask mode
- `/debug` — Switch to Debug mode
- `/todo` — Show or update the task todo list
- `/clear` — Clear the current task

---

## Custom modes

Define project-specific or personal modes using `.mirrormodes` in your workspace root or in **Mirror VS > Custom Modes**:

```json
{
	"customModes": [
		{
			"slug": "reviewer",
			"name": "Code Reviewer",
			"roleDefinition": "You are a code reviewer. Focus on correctness, security, and maintainability.",
			"groups": ["read", ["edit", { "fileRegex": "*.ts", "description": "TypeScript files only" }]]
		}
	]
}
```

---

## MCP Server integration

Configure external tools via **Settings > MCP Servers** using either **Stdio** (local) or **SSE** (remote) transports:

```json
{
	"mcpServers": {
		"filesystem": {
			"command": "npx",
			"args": ["-y", "@modelcontextprotocol/server-filesystem", "/path/to/allowed/dir"],
			"disabled": false,
			"autoApprove": []
		}
	}
}
```

> 🔗 [Official MCP specification](https://modelcontextprotocol.io)

---

## Code indexing & semantic search

When enabled in **Settings > Code Indexing**, Mirror VS builds embeddings for your workspace files to support semantic search. Supports OpenAI, Gemini, Ollama, Mistral, AWS Bedrock, OpenRouter, and compatible providers.

---

## License

[Apache 2.0 © 2026 ReflectAI](./LICENSE)
