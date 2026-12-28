import { expect, test } from "bun:test";
import { createElement, type ChangeEvent, type FocusEvent } from "react";
import { renderToString } from "react-dom/server";
import { usePropertyDraft } from "../hooks/use-property-draft";

// Invoke the actual hook with a minimal transaction store. The browser regression separately
// drives the real NumberField by keyboard and checks the real editor's saved value and Undo stack.
function start() {
	let saved = 100, pending: number | null = null, commits = 0, cancels = 0;
	let controls!: ReturnType<typeof usePropertyDraft<number>>;
	function Harness() {
		controls = usePropertyDraft<number>({
			displayValue: "100", numeric: true, parse: Number,
			onPreview: v => { pending = v; },
			onCancel: () => { cancels++; pending = null; },
			onCommit: () => { if (pending !== null) { commits++; saved = pending; pending = null; } },
		});
		return null;
	}
	renderToString(createElement(Harness));
	controls.onFocus();
	return {
		type: (value: string) => controls.onChange({ target: { value } } as ChangeEvent<HTMLInputElement>),
		leave: (value: string) => controls.onBlur({ target: { value } } as FocusEvent<HTMLInputElement>),
		state: () => ({ saved, pending, commits, cancels }),
	};
}

test("invalid final expression must not save its last valid preview", () => {
	const f = start(); f.type("40"); f.type("40+"); f.leave("40+");
	expect(f.state()).toEqual({ saved:100, pending:null, commits:0, cancels:1 });
});

test("invalid text without an owned preview need not discard another edit", () => {
	const f = start(); f.type(""); f.leave("");
	expect(f.state()).toEqual({ saved:100, pending:null, commits:0, cancels:0 });
});

test("a completed expression still commits exactly once", () => {
	const f = start(); f.type("40"); f.type("40+"); f.type("40+2"); f.leave("40+2");
	expect(f.state()).toEqual({ saved:42, pending:null, commits:1, cancels:0 });
});
