import { VSCodeCheckbox } from "@vscode/webview-ui-toolkit/react"
import { useCallback, useEffect, useRef, useState } from "react"
import { useAppTranslation } from "@/i18n/TranslationContext"

import { Slider } from "@/components/ui"

interface TemperatureControlProps {
	value: number | undefined | null
	onChange: (value: number | undefined | null) => void
	maxValue?: number // Some providers like OpenAI use 0-2 range.
	defaultValue?: number // Default temperature from model configuration
}

export const TemperatureControl = ({ value, onChange, maxValue = 1, defaultValue }: TemperatureControlProps) => {
	const { t } = useAppTranslation()
	const [isCustomTemperature, setIsCustomTemperature] = useState(value !== undefined && value !== null)
	const [inputValue, setInputValue] = useState(value)

	const onChangeRef = useRef(onChange)
	onChangeRef.current = onChange

	const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const lastEmittedValueRef = useRef<number | undefined | null>(value)
	const prevPropValueRef = useRef<number | undefined | null>(value)

	const emitChange = useCallback((nextValue: number | undefined | null) => {
		lastEmittedValueRef.current = nextValue
		onChangeRef.current(nextValue)
	}, [])

	const scheduleSliderChange = useCallback(
		(nextValue: number) => {
			if (debounceTimerRef.current !== null) {
				clearTimeout(debounceTimerRef.current)
			}
			debounceTimerRef.current = setTimeout(() => {
				debounceTimerRef.current = null
				emitChange(nextValue)
			}, 50)
		},
		[emitChange],
	)

	useEffect(() => {
		return () => {
			if (debounceTimerRef.current !== null) {
				clearTimeout(debounceTimerRef.current)
			}
		}
	}, [])

	// Sync internal state only when `value` changes externally (e.g. profile switch),
	// never overwriting an active slider drag or echoing our own emitted value.
	useEffect(() => {
		if (prevPropValueRef.current === value) {
			return
		}
		prevPropValueRef.current = value

		if (debounceTimerRef.current !== null || value === lastEmittedValueRef.current) {
			return
		}

		const hasCustomTemperature = value !== undefined && value !== null
		setIsCustomTemperature(hasCustomTemperature)
		setInputValue(value)
	}, [value])

	return (
		<>
			<div>
				<VSCodeCheckbox
					checked={isCustomTemperature}
					onChange={(e: any) => {
						const isChecked = e.target.checked
						setIsCustomTemperature(isChecked)

						if (debounceTimerRef.current !== null) {
							clearTimeout(debounceTimerRef.current)
							debounceTimerRef.current = null
						}

						if (!isChecked) {
							setInputValue(null) // Unset the temperature, note that undefined is unserializable.
							emitChange(null)
						} else {
							// Use the value from apiConfiguration, or fallback to model's defaultTemperature, or finally to 0
							const nextVal = value ?? defaultValue ?? 0
							setInputValue(nextVal)
							emitChange(nextVal)
						}
					}}>
					<label className="block font-medium mb-1">{t("settings:temperature.useCustom")}</label>
				</VSCodeCheckbox>
				<div className="text-sm text-vscode-descriptionForeground mt-1">
					{t("settings:temperature.description")}
				</div>
			</div>

			{isCustomTemperature && (
				<div className="flex flex-col gap-3 pl-3 border-l-2 border-vscode-button-background">
					<div>
						<div className="flex items-center gap-2">
							<Slider
								min={0}
								max={maxValue}
								step={0.01}
								value={[inputValue ?? 0]}
								onValueChange={([nextVal]) => {
									setInputValue(nextVal)
									scheduleSliderChange(nextVal)
								}}
							/>
							<span className="w-10">{inputValue}</span>
						</div>
						<div className="text-vscode-descriptionForeground text-sm mt-1">
							{t("settings:temperature.rangeDescription")}
						</div>
					</div>
				</div>
			)}
		</>
	)
}
