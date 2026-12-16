import { CheckCircle2, Circle } from "lucide-react"
import { cn } from "@/lib/utils"

type TodoStatus = "completed" | "in_progress" | "pending"

interface TodoItem {
	id?: string
	content: string
	status?: TodoStatus | string
}

interface TodoChangeDisplayProps {
	previousTodos: TodoItem[]
	newTodos: TodoItem[]
}

function InProgressDotsIcon() {
	return (
		<svg
			viewBox="0 0 16 16"
			fill="currentColor"
			aria-hidden="true"
			className="size-3.5 shrink-0 text-vscode-foreground/75 animate-pulse">
			<circle cx="5.25" cy="5.25" r="1.45" />
			<circle cx="10.75" cy="5.25" r="1.45" />
			<circle cx="5.25" cy="10.75" r="1.45" />
			<circle cx="10.75" cy="10.75" r="1.45" />
		</svg>
	)
}

function getTodoIcon(status: TodoStatus) {
	switch (status) {
		case "completed":
			return <CheckCircle2 className="size-3.5 shrink-0 text-emerald-400/80" />
		case "in_progress":
			return <InProgressDotsIcon />
		default:
			return <Circle className="size-3.5 shrink-0 text-vscode-descriptionForeground/45" />
	}
}

export function TodoChangeDisplay({ newTodos }: TodoChangeDisplayProps) {
	if (!newTodos || newTodos.length === 0) {
		return null
	}

	return (
		<div
			data-todo-changes
			className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-3.5 py-2.5 my-1 overflow-hidden">
			<ul className="list-none m-0 p-0 flex flex-col gap-1.5">
				{newTodos.map((todo) => {
					const status = (todo.status || "pending") as TodoStatus
					return (
						<li
							key={todo.id || todo.content}
							className="flex flex-row gap-2.5 items-center text-[13px] leading-snug">
							{getTodoIcon(status)}
							<span
								className={cn(
									status === "in_progress" && "text-vscode-foreground",
									status === "completed" && "text-vscode-descriptionForeground/60 line-through",
									status !== "in_progress" && status !== "completed" && "text-vscode-foreground/85",
								)}>
								{todo.content}
							</span>
						</li>
					)
				})}
			</ul>
		</div>
	)
}
