"use client";

// A second display's window. The editor's page opens it itself (window.open, `gz-display:<key>`): a window of the same
// page, so the surfaces drawn there are the editor's own components with their state, and the shell
// (GaziyavShell/modules/displays.js) only places it on its display. Its document gets the page's styles and look
// (copied, and followed as they change), the interface language, and the editor's keys: a key pressed there that
// nothing there took goes on to the editor (Space plays wherever the person looks).
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/i18n";
import { DisplayPortalProvider } from "./host";
import { DisplayModeButton } from "./menu";
import { modeInfo } from "./modes";
import type { OutputReport } from "./program-output";
import { type DisplayHost, displayOf, shellBridge, useDisplays } from "./store";
import { DisplaySurfaceView } from "./surfaces";
import { translateDocument } from "./translate";
import type { DisplayMode, Placement } from "./types";

/** The window's title strip (the Mac's window buttons sit in it); «Монитор» has none: a clean picture, edge to edge. */
export const DISPLAY_BAR = 36;
/** CSS variables of the editor's window that mean nothing in another window (its chat column, its room). */
const LOCAL_VARS = /^--(gz-chat-w|gz-room|player-centre)$/;

function mirrorHead(from: Document, to: Document): () => void {
	const copies = new Map<Node, Node>();
	const copy = (node: Node) => {
		if (copies.has(node)) return;
		const el = node as Element;
		if (!(el.tagName === "STYLE" || (el.tagName === "LINK" && (el as HTMLLinkElement).rel === "stylesheet"))) return;
		const clone = to.importNode(node, true);
		if (el.tagName === "LINK") (clone as HTMLLinkElement).href = (el as HTMLLinkElement).href;
		to.head.appendChild(clone);
		copies.set(node, clone);
	};
	for (const node of from.head.querySelectorAll('style, link[rel="stylesheet"]')) copy(node);
	// styles in the body too (some libraries put theirs there)
	for (const node of from.body.querySelectorAll(':scope > style')) copy(node);
	const observer = new MutationObserver((records) => {
		for (const r of records) {
			for (const n of r.addedNodes) copy(n);
			for (const n of r.removedNodes) {
				const c = copies.get(n);
				if (c) {
					c.parentNode?.removeChild(c);
					copies.delete(n);
				}
			}
			// a <style> whose text changed (CSS-in-JS)
			if (r.type === "characterData" || (r.type === "childList" && r.target.nodeName === "STYLE")) {
				const style = r.target.nodeName === "STYLE" ? r.target : r.target.parentNode;
				const c = style ? copies.get(style) : null;
				if (style && c) (c as HTMLStyleElement).textContent = (style as HTMLStyleElement).textContent;
			}
		}
	});
	observer.observe(from.head, { childList: true, subtree: true, characterData: true });
	return () => observer.disconnect();
}

/** The look (class, data-*, the theme's CSS variables) of the editor's <html> and <body>, followed. */
function mirrorRoot(from: Document, to: Document): () => void {
	const sync = () => {
		const src = from.documentElement;
		const dst = to.documentElement;
		for (const a of [...dst.attributes]) if (a.name !== "style" && !src.hasAttribute(a.name)) dst.removeAttribute(a.name);
		for (const a of [...src.attributes]) if (a.name !== "style") dst.setAttribute(a.name, a.value);
		dst.style.cssText = "";
		for (let i = 0; i < src.style.length; i++) {
			const name = src.style[i];
			if (!LOCAL_VARS.test(name)) dst.style.setProperty(name, src.style.getPropertyValue(name));
		}
		to.body.className = from.body.className;
	};
	sync();
	const observer = new MutationObserver(sync);
	observer.observe(from.documentElement, { attributes: true });
	observer.observe(from.body, { attributes: true, attributeFilter: ["class"] });
	return () => observer.disconnect();
}

const isTextEntry = (el: Element | null) => !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable);
const OPEN_LAYER = '[role="menu"][data-state="open"], [role="listbox"][data-state="open"], [role="dialog"][data-state="open"][aria-modal="true"], [role="alertdialog"][data-state="open"]';

/** The editor's keys, from this window: «all» for the editor's own surfaces, «space» for the tools' (mixer, AI, canvas). */
function forwardKeys(win: Window, policy: () => "all" | "space"): () => void {
	const on = (event: KeyboardEvent) => {
		if (event.defaultPrevented || isTextEntry(event.target as Element) || win.document.querySelector(OPEN_LAYER)) return;
		if (policy() === "space" && !(event.code === "Space" && !event.metaKey && !event.ctrlKey && !event.altKey)) return;
		const target = document.activeElement && document.activeElement !== document.body && !isTextEntry(document.activeElement) ? document.activeElement : document.body;
		const clone = new KeyboardEvent(event.type, {
			key: event.key,
			code: event.code,
			location: event.location,
			repeat: event.repeat,
			ctrlKey: event.ctrlKey,
			shiftKey: event.shiftKey,
			altKey: event.altKey,
			metaKey: event.metaKey,
			bubbles: true,
			cancelable: true,
			composed: true,
		});
		if (!target.dispatchEvent(clone)) event.preventDefault();
	};
	win.addEventListener("keydown", on);
	win.addEventListener("keyup", on);
	return () => {
		win.removeEventListener("keydown", on);
		win.removeEventListener("keyup", on);
	};
}

const TOOL_MODES = new Set<DisplayMode>(["sound", "ai", "canvas"]);

interface Frame {
	win: Window;
	bar: HTMLElement;
	root: HTMLElement;
	portal: HTMLElement;
}

/** Opens (or finds again) the window and lays its document out; null when the window could not be opened. */
function openFrame(key: string): { frame: Frame; stop: () => void } | null {
	const win = window.open("", `gz-display:${key}`);
	if (!win) return null;
	const doc = win.document;
	if (!doc.querySelector("[data-display-window]")) {
		doc.open();
		doc.write('<!doctype html><html><head><meta charset="utf-8"><title>Gaziyav</title></head><body></body></html>');
		doc.close();
	}
	for (const old of doc.querySelectorAll("[data-display-window], [data-display-portal]")) old.remove();
	const shell = doc.createElement("div");
	shell.dataset.displayWindow = key;
	shell.style.cssText = "position:fixed;inset:0;display:flex;flex-direction:column;overflow:hidden";
	const bar = doc.createElement("div");
	bar.dataset.displayBar = "";
	const root = doc.createElement("div");
	root.dataset.displayRoot = "";
	root.style.cssText = "position:relative;flex:1 1 0;min-height:0;min-width:0";
	shell.append(bar, root);
	const portal = doc.createElement("div");
	portal.dataset.displayPortal = key;
	doc.body.append(shell, portal);
	doc.documentElement.style.background = "#000";
	doc.body.style.cssText = "margin:0;overflow:hidden;background:var(--background, #000)";
	const stops = [mirrorHead(document, doc), mirrorRoot(document, doc), translateDocument(doc.body)];
	return { frame: { win, bar, root, portal }, stop: () => stops.forEach((s) => s()) };
}

/** Which surfaces are really there now (read from the window's document): the shell's status and the test read it. */
function surfacesIn(win: Window): string[] {
	const doc = win.document;
	const out: string[] = [];
	const here = (sel: string) => !!doc.querySelector(sel);
	if (here('[data-panel-host="player"]') && !here('[data-display-panel="player"][style*="hidden"]')) out.push("player");
	if (here('[data-display-panel="player"][style*="hidden"] [data-panel-host="player"]')) out.push("player (behind the picture)");
	if (here('[data-panel-host="details"]')) out.push("inspector");
	if (here('[data-panel-host="timeline"]')) out.push("timeline");
	if (here("[data-display-output]")) out.push("program");
	if (here("[data-display-scopes] [data-scope-cell], [data-display-scopes] canvas")) out.push("scopes");
	if (here('[data-workspace="mixer"]')) out.push("mixer");
	if (here('[data-tool-window^="ai:"]')) out.push("ai tools");
	if (here("[data-node-canvas-root]")) out.push("canvas");
	return out;
}

export function DisplayWindow({ placement }: { placement: Placement }) {
	const t = useT();
	const key = placement.key;
	const [frame, setFrame] = useState<Frame | null>(null);
	const display = useDisplays((s) => displayOf(s.state, key));
	const modeRef = useRef(placement.mode);
	modeRef.current = placement.mode;
	const output = useRef<OutputReport | null>(null);

	useEffect(() => {
		const made = openFrame(key);
		if (!made) {
			void shellBridge()?.invoke("gz:displays-report", { key, surfaces: [], error: "the window could not be opened" });
			return;
		}
		const { frame: f, stop } = made;
		const keys = forwardKeys(f.win, () => (TOOL_MODES.has(modeRef.current) ? "space" : "all"));
		// closed from outside (the display went, the red button): the surfaces come home at once
		const gone = () => {
			useDisplays.getState().setWindow(key, null);
			setFrame(null);
		};
		f.win.addEventListener("pagehide", gone);
		setFrame(f);
		return () => {
			f.win.removeEventListener("pagehide", gone);
			keys();
			stop();
			useDisplays.getState().setWindow(key, null);
			// after this commit (the panels moved back first)
			setTimeout(() => {
				if (!f.win.closed) f.win.close();
			}, 0);
		};
	}, [key]);

	// ready: the other parts may draw into it (useDisplayHost); the strip's height follows the mode
	const top = placement.mode === "monitor" ? 0 : DISPLAY_BAR;
	const host: DisplayHost | null = useMemo(() => (frame ? { key, win: frame.win, root: frame.root, portal: frame.portal, top } : null), [frame, key, top]);
	useEffect(() => {
		if (!frame || !host) return;
		frame.bar.style.cssText = top ? `height:${top}px;flex:0 0 ${top}px;position:relative` : "display:none";
		frame.root.dataset.displayMode = placement.mode;
		useDisplays.getState().setWindow(key, host);
	}, [frame, host, key, top, placement.mode]);

	// what is there, for the shell (the connector's status, the test), as it changes
	useEffect(() => {
		if (!frame) return;
		let last = "";
		const send = () => {
			const o = output.current;
			const r = { key, mode: modeRef.current, surfaces: surfacesIn(frame.win), ...(o ? { ...o } : {}), dpr: frame.win.devicePixelRatio, size: [frame.win.innerWidth, frame.win.innerHeight] };
			const s = JSON.stringify(r);
			if (s === last) return;
			last = s;
			void shellBridge()?.invoke("gz:displays-report", r);
		};
		send();
		const timer = setInterval(send, 700);
		return () => clearInterval(timer);
	}, [frame, key]);

	if (!frame) return null;
	const content: ReactNode = (
		<DisplayPortalProvider container={frame.portal}>
			<DisplaySurfaceView
				placement={placement}
				display={display}
				report={(r) => {
					output.current = r;
				}}
			/>
		</DisplayPortalProvider>
	);
	return (
		<>
			{top > 0 &&
				createPortal(
					<DisplayPortalProvider container={frame.portal}>
						<div className="bg-background text-foreground flex h-full items-center gap-2 border-b pr-2 pl-[84px] select-none" style={{ WebkitAppRegion: "drag" } as React.CSSProperties} data-display-bar-inner="">
							<span className="truncate text-[12px] font-medium">{t(modeInfo(placement.mode).label)}</span>
							<span className="text-muted-foreground truncate text-[12px]" data-no-translate>
								{display?.name ?? placement.name}
							</span>
							<span className="flex-1" />
							<span style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
								<DisplayModeButton placement={placement} />
							</span>
						</div>
					</DisplayPortalProvider>,
					frame.bar,
				)}
			{createPortal(content, frame.root)}
		</>
	);
}
