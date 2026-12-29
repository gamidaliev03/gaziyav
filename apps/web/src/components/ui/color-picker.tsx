import { type ComponentProps, forwardRef, useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/utils/ui";
import { Input } from "./input";
import {
	Popover,
	PopoverClose,
	PopoverContent,
	PopoverTrigger,
} from "./popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "./select";
import { Button } from "./button";
import { Cancel01Icon, ColorPickerIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	type ColorFormat,
	appendAlpha,
	extractColorFromText,
	formatColorValue,
	hexToHsv,
	hsvToHex,
	parseColorInput,
	parseHexAlpha,
} from "@/utils/color";

/** Same colour and opacity, whatever the spelling ("FFF", "ffffff", "FFFFFFFF"). */
export function isSameColor({ a, b }: { a: string; b: string }): boolean {
	const left = parseHexAlpha({ hex: a.replace(/^#/, "") });
	const right = parseHexAlpha({ hex: b.replace(/^#/, "") });
	return left.rgb === right.rgb && Math.abs(left.alpha - right.alpha) < 1 / 510;
}

/**
 * What a typed or pasted colour should do: `null` when it can't be read (the field goes back to the current
 * colour) or when it is the current colour (nothing to commit: every commit is an undo step, and an empty one
 * made ⌘Z look broken). Otherwise the hex to apply.
 */
export function resolveTypedColor({
	input,
	format,
	current,
	alpha,
	allowSameColor = false,
}: {
	input: string;
	format: ColorFormat;
	current: string;
	alpha: number;
	/** A deliberate edit of Mixed clips may choose the first clip's existing colour. */
	allowSameColor?: boolean;
}): string | null {
	const parsed = parseColorInput({ input, format });
	let next: string | null = parsed ? (parsed.length === 8 ? parsed : appendAlpha({ rgbHex: parsed, alpha })) : null;
	if (!next) {
		const extracted = extractColorFromText({ text: input });
		if (extracted) {
			next = extracted.length > 6 ? extracted : appendAlpha({ rgbHex: extracted, alpha });
		}
	}
	if (!next || (!allowSameColor && isSameColor({ a: next, b: current }))) return null;
	return next;
}

const CHECKERBOARD_STYLE = {
	backgroundImage: `
    linear-gradient(45deg, rgba(0,0,0,0.1) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(0,0,0,0.1) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(0,0,0,0.1) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(0,0,0,0.1) 75%)
  `,
	backgroundSize: "8px 8px",
	backgroundPosition: "0 0, 0 4px, 4px -4px, -4px 0px",
	backgroundColor: "#fff",
} as const;

/** Hue/opacity thumbs travel from half their diameter inside each edge: both the
 * bars (h-4) and their thumbs (size-4) are one rem tall. Pointer mapping must
 * use that same inset rather than the whole bar, including on the first click. */
function colorBarFraction(clientX: number, rect: Pick<DOMRect, "left" | "width" | "height">): number {
	const inset = Math.min(rect.height / 2, rect.width / 2);
	const travel = rect.width - 2 * inset;
	const value = travel > 0 ? (clientX - rect.left - inset) / travel : (clientX - rect.left) / Math.max(1, rect.width);
	return Math.max(0, Math.min(1, value));
}

interface ColorPickerContentProps {
	value?: string;
	mixed?: boolean;
	onChange?: (value: string) => void;
	onChangeEnd?: (value: string) => void;
	/** Reversible live previews may be discarded on Escape, without a commit. */
	onDragCancel?: () => void;
	allowAlpha?: boolean;
	side?: ComponentProps<typeof PopoverContent>["side"];
	align?: ComponentProps<typeof PopoverContent>["align"];
}

function ColorPickerContent({
	value = "FFFFFF",
	mixed = false,
	onChange,
	onChangeEnd,
	onDragCancel,
	allowAlpha = true,
	side = "left",
	align = "center",
}: ColorPickerContentProps) {
	const [isDragging, setIsDragging] = useState<
		"saturation" | "hue" | "opacity" | null
	>(null);
	const [internalHue, setInternalHue] = useState(0);
	const [inputValue, setInputValue] = useState(value);
	const inputEdited = useRef(false);
	const [colorFormat, setColorFormat] = useState<ColorFormat>("hex");

	const saturationRef = useRef<HTMLButtonElement>(null);
	const hueRef = useRef<HTMLButtonElement>(null);
	const opacityRef = useRef<HTMLButtonElement>(null);
	const latestDragColorRef = useRef<string | null>(null);
	// One press-drag-release on the square or a bar. A click that lands on the current colour (the knob) changes
	// nothing, so it must not preview or commit: each commit is an undo step.
	const gestureRef = useRef<{ start: string; startHue: number; changed: boolean } | null>(null);
	const emitDragColor = useCallback(
		(nextHex: string) => {
			const gesture = gestureRef.current;
			if (!gesture) return; // a late pointer event after Escape/release cannot restart a discarded edit
			latestDragColorRef.current = nextHex;
			if (!mixed && !gesture.changed && isSameColor({ a: nextHex, b: gesture.start })) return;
			gesture.changed = true;
			onChange?.(nextHex);
		},
		[onChange, mixed],
	);

	const isEyeDropperSupported =
		typeof window !== "undefined" && "EyeDropper" in window;

	const { rgb: rgbValue, alpha } = parseHexAlpha({ hex: value });
	const [h, s, v] = hexToHsv({ hex: rgbValue });

	const hueDiff = Math.abs(h - internalHue);
	const isSameHueWrapped = hueDiff < 1 || Math.abs(hueDiff - 360) < 1;
	const displayHue = s === 0 || isSameHueWrapped ? internalHue : h;

	useEffect(() => {
		setInputValue(formatColorValue({ hex: value, format: colorFormat }));
		inputEdited.current = false;
	}, [value, colorFormat, mixed]);

	useEffect(() => {
		const handleMouseMove = (event: MouseEvent) => {
			if (!isDragging || !gestureRef.current) return;

			if (isDragging === "saturation" && saturationRef.current) {
				const rect = saturationRef.current.getBoundingClientRect();
				const x = Math.max(
					0,
					Math.min(1, (event.clientX - rect.left) / rect.width),
				);
				const y = Math.max(
					0,
					Math.min(1, (event.clientY - rect.top) / rect.height),
				);
				const newHex = appendAlpha({
					rgbHex: hsvToHex({ h: displayHue, s: x, v: 1 - y }),
					alpha,
				});
				emitDragColor(newHex);
			}

			if (isDragging === "hue" && hueRef.current) {
				const rect = hueRef.current.getBoundingClientRect();
				const x = colorBarFraction(event.clientX, rect);
				const newH = x * 360;
				setInternalHue(newH);
				if (s > 0) {
					const newHex = appendAlpha({
						rgbHex: hsvToHex({ h: newH, s, v }),
						alpha,
					});
					emitDragColor(newHex);
				}
			}

			if (isDragging === "opacity" && opacityRef.current) {
				const rect = opacityRef.current.getBoundingClientRect();
				const x = colorBarFraction(event.clientX, rect);
				const newHex = appendAlpha({ rgbHex: rgbValue, alpha: x });
				emitDragColor(newHex);
			}
		};

		const handleMouseUp = () => {
			const gesture = gestureRef.current;
			const color = latestDragColorRef.current;
			latestDragColorRef.current = null;
			gestureRef.current = null;
			setIsDragging(null);
			if (gesture?.changed && color !== null) onChangeEnd?.(color);
		};

		if (isDragging) {
			document.addEventListener("mousemove", handleMouseMove);
			document.addEventListener("mouseup", handleMouseUp);
			return () => {
				document.removeEventListener("mousemove", handleMouseMove);
				document.removeEventListener("mouseup", handleMouseUp);
			};
		}
	}, [isDragging, displayHue, s, v, alpha, rgbValue, onChangeEnd, emitDragColor]);

	const handleEyeDropper = async () => {
		if (!isEyeDropperSupported || !EyeDropper) return;
		try {
			const dropper = new EyeDropper();
			const result = await dropper.open();
			const hex = result.sRGBHex.replace("#", "").toLowerCase();
			const finalHex = appendAlpha({ rgbHex: hex, alpha });
			if (!mixed && isSameColor({ a: finalHex, b: value })) return;
			onChange?.(finalHex);
			onChangeEnd?.(finalHex);
		} catch {
			// user cancelled the picker
		}
	};

	const handleSaturationMouseDown = (event: React.MouseEvent) => {
		event.preventDefault();
		const saturationElement = saturationRef.current;
		if (!saturationElement) return;
		setIsDragging("saturation");
		gestureRef.current = { start: value, startHue: internalHue, changed: false };
		const rect = saturationElement.getBoundingClientRect();
		const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
		const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
		const newHex = appendAlpha({
			rgbHex: hsvToHex({ h: displayHue, s: x, v: 1 - y }),
			alpha,
		});
		emitDragColor(newHex);
	};

	const handleHueMouseDown = (event: React.MouseEvent) => {
		event.preventDefault();
		const hueElement = hueRef.current;
		if (!hueElement) return;
		setIsDragging("hue");
		gestureRef.current = { start: value, startHue: internalHue, changed: false };
		const rect = hueElement.getBoundingClientRect();
		const x = colorBarFraction(event.clientX, rect);
		const newH = x * 360;
		setInternalHue(newH);
		if (s > 0) {
			const newHex = appendAlpha({
				rgbHex: hsvToHex({ h: newH, s, v }),
				alpha,
			});
			emitDragColor(newHex);
		}
	};

	const handleOpacityMouseDown = (event: React.MouseEvent) => {
		event.preventDefault();
		const opacityElement = opacityRef.current;
		if (!opacityElement) return;
		setIsDragging("opacity");
		gestureRef.current = { start: value, startHue: internalHue, changed: false };
		const rect = opacityElement.getBoundingClientRect();
		const x = colorBarFraction(event.clientX, rect);
		const newHex = appendAlpha({ rgbHex: rgbValue, alpha: x });
		emitDragColor(newHex);
	};

	const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
		inputEdited.current = true;
		setInputValue(
			colorFormat === "hex"
				? event.target.value.replace(/^#/, "")
				: event.target.value,
		);
	};

	const cancelInputValue = () => {
		inputEdited.current = false;
		setInputValue(formatColorValue({ hex: value, format: colorFormat }));
	};

	// Escape may close the popup while the mouse button is still held. Clear
	// the gesture synchronously before discarding the preview: the old document
	// move/up handlers can survive until React cleans up the drag effect.
	const cancelDrag = () => {
		const gesture = gestureRef.current;
		if (!onDragCancel || !gesture) return;
		gestureRef.current = null;
		latestDragColorRef.current = null;
		setIsDragging(null);
		setInternalHue(gesture.startHue);
		if (gesture.changed) onDragCancel();
	};
	const cancelPopoverEdit = () => {
		cancelInputValue();
		cancelDrag();
	};

	const commitInputValue = () => {
		// Paste commits immediately; Escape has discarded the local draft. Neither
		// a subsequent blur nor closing the popover should commit that old text.
		if (!inputEdited.current) return cancelInputValue();
		const allowSameColor = mixed;
		inputEdited.current = false;
		const nextHex = resolveTypedColor({ input: inputValue, format: colorFormat, current: value, alpha, allowSameColor });
		if (!nextHex) {
			// Unreadable ("zzzz") or unchanged: show the colour the clip really has, commit nothing.
			setInputValue(formatColorValue({ hex: value, format: colorFormat }));
			return;
		}
		onChange?.(nextHex);
		onChangeEnd?.(nextHex);
	};

	const handleInputBlur = () => commitInputValue();

	const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
		// Enter only leaves the field; leaving commits. Escape discards the draft before blur.
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			cancelPopoverEdit();
			event.currentTarget.blur();
		} else if (event.key === "Enter") event.currentTarget.blur();
	};

	const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
		const pastedText = event.clipboardData.getData("text");
		const extractedHex = extractColorFromText({ text: pastedText });
		if (!extractedHex) return;

		event.preventDefault();
		inputEdited.current = false;
		const hasExplicitAlpha = extractedHex.length > 6;
		const finalHex = hasExplicitAlpha
			? extractedHex
			: appendAlpha({ rgbHex: extractedHex, alpha });
		if (!mixed && isSameColor({ a: finalHex, b: value })) return;
		onChange?.(finalHex);
		onChangeEnd?.(finalHex);
	};

	const saturationStyle = {
		background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${displayHue}, 100%, 50%))`,
	};

	const hueStyle = {
		background:
			"linear-gradient(to right, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)",
	};

	return (
		<PopoverContent
			className="w-64 px-0 select-none flex flex-col gap-3 py-2"
			side={side}
			align={align}
			sideOffset={8}
			onOpenAutoFocus={(event) => {
				event.preventDefault();
			}}
			onCloseAutoFocus={(event) => {
				event.preventDefault();
			}}
			// Radix may handle Escape at the popup level before the focused
			// input receives it. Mark the draft cancelled before closing/blur.
			onEscapeKeyDown={cancelPopoverEdit}
			onInteractOutside={(event) => {
				if (isDragging) event.preventDefault();
			}}
		>
			<header className="border-b flex justify-between items-center pb-2 px-2">
				<Select defaultValue="custom">
					<SelectTrigger variant="outline">
						<SelectValue placeholder="Select a mode" />
					</SelectTrigger>
					<SelectContent position="popper">
						<SelectItem value="custom">Custom</SelectItem>
						<SelectItem value="saved">Saved</SelectItem>
					</SelectContent>
				</Select>
				<div>
					{isEyeDropperSupported && (
						<Button
							variant="ghost"
							size="icon"
							type="button"
							onClick={handleEyeDropper}
						>
							<HugeiconsIcon icon={ColorPickerIcon} />
						</Button>
					)}
					<PopoverClose asChild>
						<Button variant="ghost" size="icon" type="button">
							<HugeiconsIcon icon={Cancel01Icon} />
						</Button>
					</PopoverClose>
				</div>
			</header>
			<div className="px-2 flex flex-col gap-3">
				<button
					ref={saturationRef}
					className="relative h-44 aspect-square w-full appearance-none border-0 bg-transparent p-0"
					style={saturationStyle}
					type="button"
					onMouseDown={handleSaturationMouseDown}
				>
					<ColorCircle
						size="sm"
						position={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%` }}
						color={`#${value}`}
					/>
				</button>

				<button
					ref={hueRef}
					className="relative h-4 w-full rounded-lg appearance-none border-0 bg-transparent p-0"
					style={hueStyle}
					type="button"
					onMouseDown={handleHueMouseDown}
				>
					<ColorCircle
						size="md"
						position={{
							left: `calc(0.5rem + (100% - 1rem) * ${displayHue / 360})`,
							top: "50%",
						}}
					/>
				</button>

				{allowAlpha && (
					<button
						ref={opacityRef}
						className="relative h-4 w-full overflow-hidden rounded-lg appearance-none border-0 p-0"
						type="button"
						onMouseDown={handleOpacityMouseDown}
					>
						<div className="absolute inset-0 dark:invert" style={CHECKERBOARD_STYLE} />
						<div
							className="absolute inset-0 rounded-lg"
							style={{
								background: `linear-gradient(to right, transparent, #${rgbValue})`,
							}}
						/>
						<ColorCircle
							size="md"
							position={{
								left: `calc(0.5rem + (100% - 1rem) * ${alpha})`,
								top: "50%",
							}}
						/>
					</button>
				)}

				<div className="flex items-center gap-2">
					<Select
						value={colorFormat}
						onValueChange={(selectedFormat) =>
							setColorFormat(selectedFormat as ColorFormat)
						}
					>
						<SelectTrigger variant="outline" className="min-w-18 max-w-18">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="hex">HEX</SelectItem>
							<SelectItem value="rgb">RGB</SelectItem>
							<SelectItem value="hsl">HSL</SelectItem>
							<SelectItem value="hsv">HSV</SelectItem>
						</SelectContent>
					</Select>

					<Input
						className={cn(
							"h-7 rounded-sm p-2.5",
							colorFormat === "hex" && "uppercase",
						)}
						type="text"
						value={inputValue}
						onChange={handleInputChange}
						onBlur={handleInputBlur}
						onKeyDown={handleInputKeyDown}
						onPaste={handlePaste}
					/>
				</div>
			</div>
		</PopoverContent>
	);
}

interface ColorPickerProps {
	value?: string;
	/** Several clips with different colours; the first is a reference, not a common value. */
	mixed?: boolean;
	onChange?: (value: string) => void;
	onChangeEnd?: (value: string) => void;
	/** Reversible live previews may be discarded on Escape, without a commit. */
	onDragCancel?: () => void;
	allowAlpha?: boolean;
	className?: string;
	contentSide?: ComponentProps<typeof PopoverContent>["side"];
	contentAlign?: ComponentProps<typeof PopoverContent>["align"];
	/** The picker's own name (a screen reader reads it): the row's label. */
	ariaLabel?: string;
}

const ColorPicker = forwardRef<HTMLDivElement, ColorPickerProps>(
	(
		{
			className,
			value = "FFFFFF",
			mixed = false,
			onChange,
			onChangeEnd,
			onDragCancel,
			allowAlpha,
			contentSide,
			contentAlign,
			ariaLabel,
			...props
		},
		ref,
	) => {
		const { alpha } = parseHexAlpha({ hex: value });

		const [inputValue, setInputValue] = useState(value);
		const inputEdited = useRef(false);

		useEffect(() => {
			setInputValue(value);
			inputEdited.current = false;
		}, [value, mixed]);

		const cancelInputValue = () => {
			inputEdited.current = false;
			setInputValue(value);
		};

		const commitInputValue = (raw: string) => {
			if (!inputEdited.current) return cancelInputValue();
			const allowSameColor = mixed;
			inputEdited.current = false;
			const nextHex = resolveTypedColor({ input: raw, format: "hex", current: value, alpha, allowSameColor });
			if (!nextHex) {
				// Unreadable or unchanged: back to the real colour, no commit (no empty undo step).
				setInputValue(value);
				return;
			}
			onChange?.(nextHex);
			onChangeEnd?.(nextHex);
		};

		const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
			inputEdited.current = true;
			setInputValue(event.target.value.replace(/^#/, ""));
		};

		const handleInputBlur = () => commitInputValue(inputValue);

		const handleInputKeyDown = (
			event: React.KeyboardEvent<HTMLInputElement>,
		) => {
			// Enter only leaves the field; leaving commits once. Escape never commits.
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				cancelInputValue();
				event.currentTarget.blur();
			} else if (event.key === "Enter") event.currentTarget.blur();
		};

		const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
			const pastedText = event.clipboardData.getData("text");
			const extractedHex = extractColorFromText({ text: pastedText });
			if (!extractedHex) return;
			event.preventDefault();
			inputEdited.current = false;
			const hasExplicitAlpha = extractedHex.length > 6;
			const finalHex = hasExplicitAlpha
				? extractedHex
				: appendAlpha({ rgbHex: extractedHex, alpha });
			if (!mixed && isSameColor({ a: finalHex, b: value })) return;
			onChange?.(finalHex);
			onChangeEnd?.(finalHex);
		};

		return (
			<Popover>
				<div
					ref={ref}
					className={cn(
						"bg-accent flex h-7 border flex-1 items-center gap-2 rounded-md px-[0.45rem]",
						className,
					)}
					{...props}
				>
					<PopoverTrigger asChild>
						<button
							// an 18 px swatch with a 24 px target around it (no overflow clip, so the margin stays)
							className="size-4.5 relative cursor-pointer rounded-sm border hover:ring-1 hover:ring-foreground/20 after:absolute after:-inset-[4px] after:content-['']"
							type="button"
							aria-label={ariaLabel}
						>
							<span
								className="absolute inset-0 rounded-[inherit] dark:invert"
								style={CHECKERBOARD_STYLE}
							/>
							<span
								className="absolute inset-0 rounded-[inherit]"
								style={{ backgroundColor: `#${value}` }}
							/>
						</button>
					</PopoverTrigger>
					<div className="flex flex-1 items-center">
						<Input
							className="border-0! bg-transparent p-0 ring-0! ring-offset-0! uppercase"
							size="sm"
							containerClassName="w-full"
							aria-label={ariaLabel}
							value={inputValue}
							onChange={handleInputChange}
							onBlur={handleInputBlur}
							onKeyDown={handleInputKeyDown}
							onPaste={handlePaste}
						/>
					</div>
				</div>
				<ColorPickerContent
					value={value}
					mixed={mixed}
					onChange={onChange}
					onChangeEnd={onChangeEnd}
					onDragCancel={onDragCancel}
					allowAlpha={allowAlpha}
					side={contentSide}
					align={contentAlign}
				/>
			</Popover>
		);
	},
);
ColorPicker.displayName = "ColorPicker";

const ColorCircle = ({
	size,
	position,
	color,
}: {
	size: "sm" | "md";
	position: { left: string; top: string };
	color?: string;
}) => (
	<div
		className={cn(
			"pointer-events-none absolute rounded-full border-3 border-white shadow-lg",
			size === "sm" ? "size-3" : "size-4",
		)}
		style={{
			left: position.left,
			top: position.top,
			transform: "translate(-50%, -50%)",
			backgroundColor: color,
		}}
	/>
);

export { ColorPicker, ColorPickerContent };
