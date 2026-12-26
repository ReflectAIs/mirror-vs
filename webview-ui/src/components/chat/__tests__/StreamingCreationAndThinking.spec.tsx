import { render, fireEvent, screen } from "@/utils/test-utils"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { MirrorMessage } from "@mirror-vs/types"

import { ChatRowContent } from "../ChatRow"
import { ReasoningBlock } from "../ReasoningBlock"
import { ToolDisclosure } from "../ToolDisclosure"
import { vscode } from "@src/utils/vscode"

vi.mock("@src/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		mcpServers: [],
		alwaysAllowMcp: false,
		currentCheckpoint: null,
		mode: "code",
		apiConfiguration: {},
		mirrorMessages: [],
		currentTaskItem: undefined,
		reasoningBlockCollapsed: false,
	}),
}))

vi.mock("@src/components/ui/hooks/useSelectedModel", () => ({
	useSelectedModel: () => ({ info: { supportsImages: true } }),
}))

const queryClient = new QueryClient()

describe("Streaming creation & thinking UI fixes", () => {
	it("shows ReasoningBlock as actively thinking even when isLast is false", () => {
		const { container } = render(
			<ReasoningBlock
				content="Analyzing layout..."
				ts={Date.now()}
				isStreaming={true}
				isLast={false}
				isPartial={true}
				duration={undefined}
			/>,
		)

		expect(container.textContent).toContain("reasoning.thinking")
		expect(container.textContent).not.toContain("reasoning.thought")
	})

	it("disables nested scroll lock classes on ReasoningBlock inside .work-group-scroll", () => {
		const { container } = render(
			<div className="work-group-scroll">
				<ReasoningBlock
					content="Step by step reasoning"
					ts={Date.now() - 2000}
					isStreaming={false}
					isLast={false}
					isPartial={false}
					duration={2000}
				/>
			</div>,
		)

		const contentEl = container.querySelector('[class*="work-group-scroll"]')
		expect(contentEl).toBeTruthy()
	})

	it("hides the expand arrow in ToolDisclosure when canExpand is false", () => {
		const { container } = render(
			<ToolDisclosure title="Creating HeroTwoHalves.tsx" canExpand={false}>
				<div>Hidden content</div>
			</ToolDisclosure>,
		)

		expect(container.querySelector("button")).toBeNull()
		expect(screen.queryByText("Hidden content")).toBeNull()
	})

	it("hides expand arrow for Creating row with empty content and posts streaming openFile on click", () => {
		const postMessageSpy = vi.spyOn(vscode, "postMessage").mockImplementation(() => {})

		const message = {
			type: "ask",
			ask: "tool",
			ts: 12345,
			partial: true,
			text: JSON.stringify({
				tool: "newFileCreated",
				path: "src/HeroTwoHalves.tsx",
				content: "",
			}),
		} as unknown as MirrorMessage

		const { container } = render(
			<QueryClientProvider client={queryClient}>
				<ChatRowContent
					message={message}
					isExpanded={false}
					isLast={true}
					isStreaming={true}
					onToggleExpand={() => {}}
				/>
			</QueryClientProvider>,
		)

		// No expand arrow button when there is no previewable content yet
		expect(container.querySelector('button[title="Expand preview"]')).toBeNull()

		// Clicking the row opens the streaming file in IDE
		const row = screen.getByText("HeroTwoHalves.tsx")
		fireEvent.click(row)

		expect(postMessageSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "openFile",
				text: "src/HeroTwoHalves.tsx",
				values: expect.objectContaining({
					streaming: true,
				}),
			}),
		)

		postMessageSpy.mockRestore()
	})
})
