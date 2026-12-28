import { useEffect, useRef, useState } from "react";
import { EditorCore } from "@/core";
import { watchDraftSelection } from "./draft-selection";
import { evaluateMathExpression } from "@/utils/math";
import { evaluateNumberInput, looksLikeExpression, nudgeNumberInput } from "./number-input";

/**
 * A typed value while its field has the focus. Typing previews live, Enter or leaving the field
 * commits (one undo step), Esc throws the typing away and puts the old value back.
 *
 * `numeric`: the field holds a number. A decimal comma counts as a point («1,5» = 1.5) and an expression previews
 * its result while it is typed (./number-input.ts). `nudge`: ↑/↓ change it by a step (Shift ×10), previewed like
 * typing and committed by Enter or leaving the field.
 */
export function usePropertyDraft<T>({
	displayValue: sourceDisplay,
	parse,
	onPreview,
	onCommit,
	onStartEditing,
	onCancel = discardTimelinePreview,
	supportsExpressions = true,
	numeric = false,
	normalizeNumericText,
	nudge,
}: {
	displayValue: string;
	parse: (input: string) => T | null;
	onPreview: (value: T) => void;
	onCommit: () => void;
	onStartEditing?: () => void;
	/** Esc: undo the live preview. Default: drop the timeline's pending preview. */
	onCancel?: () => void;
	supportsExpressions?: boolean;
	numeric?: boolean;
	/** Convert alternate unit notation to display units before evaluating or nudging. */
	normalizeNumericText?: (input: string) => string;
	nudge?: {
		/** What one ↑/↓ adds, in the units the field shows. */
		step: number;
		/** How the field writes the value after ↑/↓. */
		format: (value: number) => string;
	};
}) {
	const [isEditing, setIsEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const cancelled = useRef(false);
	const previewed = useRef(false);
	const initialNumericValue = useRef<T | null>(null);
	const releaseSelection = useRef<() => void>(() => {});
	useEffect(() => () => releaseSelection.current(), []);

	/** The value a typed text gives, or null while it isn't one yet. */
	const parseTyped = (input: string): T | null => {
		if (!numeric) return parse(input);
		const value = evaluateNumberInput({ input: normalizeNumericText ? normalizeNumericText(input) : input, supportsExpressions });
		return value === null ? null : parse(String(value));
	};

	return {
		displayValue: isEditing ? draft : sourceDisplay,
		scrubTo: (value: number) => {
			const parsed = parse(String(value));
			if (parsed !== null) onPreview(parsed);
		},
		commitScrub: onCommit,
		onFocus: (event?: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
			releaseSelection.current();
			cancelled.current = false;
			previewed.current = false;
			setIsEditing(true);
			setDraft(sourceDisplay);
			initialNumericValue.current = numeric ? parseTyped(sourceDisplay) : null;
			onStartEditing?.();
			const field = event?.currentTarget;
			// Settings outside the clip inspector may manage their own pending values.
			if (field?.closest("[data-inspector]")) {
				releaseSelection.current = watchDraftSelection({
					selection: EditorCore.getInstance().selection,
					onChanged: () => {
						cancelled.current = true;
						if (previewed.current) onCancel();
						setIsEditing(false);
						setDraft("");
						field.blur();
					},
				});
			}
		},
		onChange: (
			event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
		) => {
			if (cancelled.current) return;
			const nextDraft = event.target.value;
			setDraft(nextDraft);

			const parsed = parseTyped(nextDraft);
			if (parsed !== null) {
				previewed.current = true;
				onPreview(parsed);
			}
		},
		onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
			if (cancelled.current) return;
			const arrow = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
			if (nudge && arrow && !event.metaKey && !event.ctrlKey && !event.altKey) {
				// The field's own number, not a caret move or an editor shortcut.
				event.preventDefault();
				event.stopPropagation();
				const input = event.currentTarget.value;
				const next = nudgeNumberInput({ input: normalizeNumericText ? normalizeNumericText(input) : input, direction: arrow, step: nudge.step, shiftKey: event.shiftKey });
				const parsed = next === null ? null : parse(String(next));
				if (parsed === null) return;
				setIsEditing(true);
				setDraft(nudge.format(Number(parsed)));
				previewed.current = true;
				onPreview(parsed);
				return;
			}
			if (event.key !== "Escape") return;
			cancelled.current = true;
			releaseSelection.current();
			onCancel();
		},
		onBlur: (
			event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>,
		) => {
			releaseSelection.current();
			const hadPreview = previewed.current;
			previewed.current = false;
			if (cancelled.current) {
				cancelled.current = false;
				setIsEditing(false);
				setDraft("");
				return;
			}
			const nextDraft = event.target.value;
			// The text may have become incomplete after a valid intermediate preview (e.g. "40+").
			// Enter or blur must discard that intermediate value, not silently save an invalid final edit.
			if (numeric) {
				const finalValue = parseTyped(nextDraft);
				// A draft typed back to its original displayed number is also a no-op.
				// Keep the original animation curve instead of committing an interpolated
				// value as an extra key. Mixed has no original number, so entering a
				// value still intentionally sets all selected clips.
				if (finalValue === null || (hadPreview && initialNumericValue.current !== null && finalValue === initialNumericValue.current)) {
					if (hadPreview) onCancel();
					setIsEditing(false);
					setDraft("");
					return;
				}
			}
			// A numeric field already previewed what was typed (expressions included) while typing; previewing the shown
			// value again on leave put a keyframe at the playhead of an animated value that nobody had changed.
			if (!numeric && supportsExpressions && looksLikeExpression({ input: nextDraft })) {
				const evaluated = evaluateMathExpression({ input: nextDraft });
				if (evaluated !== null) {
					const parsed = parse(String(evaluated));
					if (parsed !== null) onPreview(parsed);
				}
			}
			onCommit();
			setIsEditing(false);
			setDraft("");
		},
	};
}

function discardTimelinePreview() {
	EditorCore.getInstance().timeline.discardPreview();
}
