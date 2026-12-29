"use client";

// Speed → Normal: one speed for the whole clip. The row holds the slider (0.1× … 10× on a log scale, 1× in the middle,
// CapCut's) and the field («1,5» is 1.5×; ↑/↓ by 0.01×, Shift 0.1×; drag its handle); a drag previews and the release is
// one ⌘Z. Under it the length the clip gets, and Keep pitch.
import { useEffect, useRef } from "react";
import { useEditor } from "@/editor/use-editor";
import { NumberField } from "@/components/ui/number-field";
import { Switch } from "@/components/ui/switch";
import { InspectorRow, InspectorSlider, Split } from "@/components/editor/panels/properties/components/inspector-ui";
import { usePropertyDraft } from "@/components/editor/panels/properties/hooks/use-property-draft";
import { DEFAULT_RETIME_RATE, MAX_RETIME_RATE, clampRetimeRate, canMaintainPitch } from "@/retime/rate";
import { previewRetimeUpdate } from "@/timeline/retime/preview";
import type { AudioElement, RetimeConfig, VideoElement } from "@/timeline";
import { TICKS_PER_SECOND } from "@/wasm";
import { commitConstantSpeed, committedRetimeOf } from "../commit";
import { formatSpeedPercent, normalizeSpeedFieldText, parseSpeedPercent, speedPercent } from "../percent";
import { constantRetimeFrom, isSpeedChange, MIN_SPEED } from "../speed-input";

/** The slider runs 0.1× … 10× on a log scale with 1× in the middle (CapCut's speed slider). */
const toSlider = (rate: number) => (Math.log10(rate) + 1) * 50;
// 1× is the slider's natural stop: a drag across it taps the trackpad (haptics).
const ONE_X = toSlider(1);
const fromSlider = (value: number) => Math.round(10 ** (value / 50 - 1) * 100) / 100;

export function SpeedFields({ element, trackId }: { element: AudioElement | VideoElement; trackId: string }) {
	const editor = useEditor();
	const rate = clampRetimeRate({ rate: element.retime?.rate ?? DEFAULT_RETIME_RATE });
	const isPitchPreserveAvailable = canMaintainPitch({ rate });
	const maintainPitch = element.retime?.maintainPitch ?? false;
	const pendingRateRef = useRef(rate);
	const shownClips = useRef(new Set<string>());
	// The clip as saved, not as the inspector shows it: while typing or dragging, the inspector shows the live preview.
	const committedRetime = (): RetimeConfig | undefined => committedRetimeOf(editor, { trackId, elementId: element.id }, element.retime);
	const clearPreview = () => {
		shownClips.current.clear();
		editor.timeline.discardPreview();
	};
	useEffect(() => () => {
		if (shownClips.current.size === 0) return;
		shownClips.current.clear();
		editor.timeline.discardPreview();
	}, [editor, trackId, element.id]);
	const previewRate = (next: number) => {
		const committed = committedRetime();
		if (!isSpeedChange({ committed, rate: next, maintainPitch })) {
			clearPreview();
			return;
		}
		shownClips.current = previewRetimeUpdate({
			editor, trackId, elementId: element.id,
			retime: constantRetimeFrom({ committed, rate: next, maintainPitch }),
			previous: shownClips.current,
		});
	};

	// A typed speed is constant (no curve); optical flow and frame-rate settings stay (read from the saved clip: the
	// previewed one has lost them). The same step the bar on the clip makes (speed/commit.ts): one value, two places.
	const commitRetime = ({ rate: nextRate, maintainPitch: nextMaintainPitch }: { rate: number; maintainPitch: boolean }) => {
		clearPreview();
		commitConstantSpeed({ editor, trackId, elementId: element.id, rate: nextRate, maintainPitch: nextMaintainPitch, fallback: element.retime, force: true });
	};

	// Keep pitch is an audio preference, not a request to replace the time mapping. On Normal,
	// the speed field shows a ramp's average but switching pitch must leave the actual curve intact.
	const commitPitch = (checked: boolean) => {
		const committed = committedRetime();
		if (committed?.mode === "curve" && committed.curve) {
			clearPreview();
			if (checked !== (committed.maintainPitch ?? false)) {
				editor.timeline.updateElementRetime({ trackId, elementId: element.id, retime: { ...committed, maintainPitch: checked } });
			}
			return;
		}
		commitRetime({ rate, maintainPitch: checked });
	};

	const speedDraft = usePropertyDraft({
		// the clip writes it («50 %», «200 %»); «2x» / «0.5×» typed still read as a multiplier
		displayValue: String(speedPercent(rate)),
		parse: (input) => parseSpeedPercent(input),
		numeric: true,
		normalizeNumericText: normalizeSpeedFieldText,
		// ↑/↓ change it by 1 % (Shift 10 %)
		nudge: { step: 1, format: (nextRate) => String(speedPercent(nextRate)) },
		onPreview: (nextRate) => {
			pendingRateRef.current = nextRate;
			previewRate(nextRate);
		},
		onCommit: () => {
			// Only visited, or the same speed typed again: no undo step, and a speed ramp stays a ramp.
			if (!isSpeedChange({ committed: committedRetime(), rate: pendingRateRef.current, maintainPitch })) {
				clearPreview();
				return;
			}
			commitRetime({ rate: pendingRateRef.current, maintainPitch });
		},
		onCancel: clearPreview,
	});

	// the slider: the dragged speed, previewed; the release commits once against the saved speed
	const dragging = useRef<number | null>(null);
	const shown = dragging.current ?? rate;

	return (
		<>
			<InspectorRow rowId="speed.rate" label="Speed" isDefault={rate === DEFAULT_RETIME_RATE} onReset={() => commitRetime({ rate: DEFAULT_RETIME_RATE, maintainPitch })}>
				<Split slider>
					<div data-speed-slider data-speed-percent={speedPercent(shown)} className="min-w-0 @max-[17.5rem]/insp:hidden">
						<InspectorSlider
							label="Speed"
							min={0}
							max={100}
							step={0.5}
							resetValue={ONE_X}
							value={toSlider(shown)}
							// the speed as the field and the bar on the clip write it («50 %»), not the slider's log position
							valueText={formatSpeedPercent(shown)}
							onChange={(value) => {
								const next = clampRetimeRate({ rate: fromSlider(value) });
								dragging.current = next;
								previewRate(next);
							}}
							onCancel={() => { dragging.current = null; clearPreview(); }}
							cancelOnReturnToStart
							onCommit={() => {
								const next = dragging.current;
								dragging.current = null;
								if (next === null || next === clampRetimeRate({ rate: committedRetime()?.rate ?? DEFAULT_RETIME_RATE })) {
									clearPreview();
									return;
								}
								commitRetime({ rate: next, maintainPitch });
							}}
						/>
					</div>
					<NumberField
						value={speedDraft.displayValue}
						suffix="%"
						suffixClassName="text-muted-foreground text-xs"
						className="h-7 text-xs"
						scrubRanges={[
							{ from: MIN_SPEED * 100, to: 100, pixelsPerUnit: 1.6 },
							{ from: 100, to: 500, pixelsPerUnit: 0.48 },
						]}
						scrubClamp={{ min: MIN_SPEED * 100, max: MAX_RETIME_RATE * 100 }}
						onFocus={(event) => {
							pendingRateRef.current = rate;
							speedDraft.onFocus(event);
						}}
						onChange={speedDraft.onChange}
						// Esc throws the typing away (the field turns Esc into a blur, which would otherwise commit).
						onKeyDown={speedDraft.onKeyDown}
						onBlur={speedDraft.onBlur}
						onScrub={speedDraft.scrubTo}
						onScrubEnd={speedDraft.commitScrub}
					/>
				</Split>
			</InspectorRow>
			<InspectorRow rowId="speed.length" label="Duration" hint="How long the clip is at this speed">
				<span className="text-muted-foreground flex h-7 items-center text-xs tabular-nums" data-speed-length>
					{(element.duration / TICKS_PER_SECOND).toFixed(1)} s
				</span>
			</InspectorRow>
			<InspectorRow rowId="speed.pitch" label="Keep pitch" hint="Voices keep their pitch while the speed changes" inline>
				<Switch
					aria-label="Keep pitch"
					title={isPitchPreserveAvailable ? "Voices keep their pitch while the speed changes" : "Not at this speed"}
					checked={maintainPitch}
					disabled={!isPitchPreserveAvailable}
					onCheckedChange={commitPitch}
				/>
			</InspectorRow>
		</>
	);
}
