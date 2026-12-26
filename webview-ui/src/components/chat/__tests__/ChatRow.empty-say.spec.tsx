import { render } from "@/utils/test-utils"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import type { MirrorMessage } from "@mirror-vs/types"

import { ChatRowContent } from "../ChatRow"

vi.mock("@src/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		mcpServers: [],
		alwaysAllowMcp: false,
		currentCheckpoint: null,
		mode: "code",
		apiConfiguration: {},
		mirrorMessages: [],
		currentTaskItem: undefined,
	}),
}))
vi.mock("@src/components/ui/hooks/useSelectedModel", () => ({
	useSelectedModel: () => ({ info: { supportsImages: true } }),
}))

const queryClient = new QueryClient()

function renderSay(say: string, text: string) {
	const message = { type: "say", say, ts: 1, text } as unknown as MirrorMessage
	return render(
		<QueryClientProvider client={queryClient}>
			<ChatRowContent
				message={message}
				isExpanded={false}
				isLast={false}
				isStreaming={false}
				onToggleExpand={() => {}}
			/>
		</QueryClientProvider>,
	)
}

describe("ChatRow - unhandled say with empty text", () => {
	it("renders no spacer/blank for an unhandled say with empty text", () => {
		const { container } = renderSay("command_output", "")
		// The old default case always emitted a <div style={{ paddingTop: 10 }}> spacer,
		// which stacked into blank space inside the WorkGroupRow panel.
		expect(container.querySelector('[style*="padding-top: 10px"]')).toBeNull()
		expect(container.textContent).toBe("")
	})

	it("still renders the text for an unhandled say with content", () => {
		const { container } = renderSay("command_output", "hello world")
		expect(container.textContent).toContain("hello world")
	})

	it("renders nothing for whitespace-only text (streaming chunks)", () => {
		const { container } = renderSay("command_output", "\n\n   ")
		expect(container.querySelector('[style*="padding-top: 10px"]')).toBeNull()
	})
})
