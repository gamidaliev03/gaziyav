"use client";

// The one small «Rename» window of a track and of a Media item: the name selected, Enter saves, Esc leaves it as it was.
// openNameDialog mounts its host once, on the page itself (the menu that asked closes before the window opens), so it
// works from any panel whatever the layout shows.
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n";

interface NameAsk {
	title: string;
	value: string;
	/** Data hook of the window («track», «media»). */
	kind: string;
	onSave: (name: string) => void;
}

const useNameDialog = create<{ ask: NameAsk | null }>(() => ({ ask: null }));

let mounted = false;
/** Opens the window (its host is put on the page the first time). */
export function openNameDialog(ask: NameAsk) {
	if (!mounted && typeof document !== "undefined") {
		mounted = true;
		const box = document.createElement("div");
		box.setAttribute("data-name-dialog-host", "");
		document.body.appendChild(box);
		// its own ids (the overlay list of the keys is shared with the page's root)
		createRoot(box, { identifierPrefix: "gz-name-" }).render(<NameDialogHost />);
	}
	// after the menu that asked has closed (its focus return would close the window at once)
	window.setTimeout(() => useNameDialog.setState({ ask }), 0);
}
const close = () => useNameDialog.setState({ ask: null });

function NameDialogHost() {
	const ask = useNameDialog((s) => s.ask);
	return (
		<Dialog open={!!ask} onOpenChange={(open) => !open && close()}>
			{ask ? <NameWindow key={`${ask.kind}:${ask.value}`} ask={ask} /> : null}
		</Dialog>
	);
}

function NameWindow({ ask }: { ask: NameAsk }) {
	const t = useT();
	const [value, setValue] = useState(ask.value);
	const field = useRef<HTMLInputElement>(null);
	// the whole name selected, as Finder's Rename does (the extension of a file name left out of the selection)
	useEffect(() => {
		const input = field.current;
		if (!input) return;
		input.focus();
		const dot = ask.kind === "media" ? ask.value.lastIndexOf(".") : -1;
		input.setSelectionRange(0, dot > 0 ? dot : ask.value.length);
	}, [ask]);
	const save = () => {
		ask.onSave(value);
		close();
	};
	return (
		<DialogContent className="max-w-sm" inset="compact" data-name-dialog={ask.kind}>
			<DialogHeader>
				<DialogTitle>{t(ask.title)}</DialogTitle>
			</DialogHeader>
			<Input
				ref={field}
				value={value}
				maxLength={120}
				aria-label={t("Name")}
				data-name-field=""
				onChange={(e) => setValue(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						save();
					}
				}}
			/>
			<DialogFooter>
				<Button variant="outline" onClick={close}>
					{t("Cancel")}
				</Button>
				<Button onClick={save} data-name-save="">
					{t("Save")}
				</Button>
			</DialogFooter>
		</DialogContent>
	);
}
