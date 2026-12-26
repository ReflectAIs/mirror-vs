interface CheckpointWarningProps {
	warning: {
		type: "WAIT_TIMEOUT" | "INIT_TIMEOUT"
		timeout: number
	}
}

export const CheckpointWarning = (_props: CheckpointWarningProps) => {
	// Suppressed: the yellow checkpoint initialization timeout banner is intrusive
	// in multi-repo / nested-git workspaces and is no longer shown.
	return null
}
