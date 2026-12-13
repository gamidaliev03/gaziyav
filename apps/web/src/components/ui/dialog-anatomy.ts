// The one anatomy of a dialog (layout, 28.11; the owner: the «Add voice» body lay flush to the dialog's left edge while
// its title had an inset, and its buttons touched the bottom edge — «оптимизируй везде до идеала все дизайны»).
// A dialog is header / body / footer, and the INSETS BELONG TO THE COMPONENT, not to the screen that uses it:
// - one inset per dialog (`--dialog-inset`: 24 px, or 16 px for a dense dialog via `inset="compact"`), the same on all
//   four sides of the header, the body and the footer, so the body's text always starts on the title's line;
// - padding classes passed to a part are dropped (a screen cannot give its body another inset by accident);
// - anything placed loose between the parts is gathered into a body, so content can never touch the dialog's edge;
// - a dialog built without the parts gets the inset on the content itself (its own padding classes are dropped); only
//   a dialog that draws a whole layout of its own (Settings, Shortcuts, the tool search) says so with `layout="custom"`;
// - the close × is the app's one close button (the workspace window's too): a 28 px box with the 16 px Cancel glyph,
//   centred on the title's 24 px line, its top inset equal to its right inset (the dialog's inset − 2);
// - footer actions sit on one line at one height (32 px); without room they wrap to a second line, never out of the box.
// The audit that holds this: GaziyavShell/test/layout-all-sizes.mjs, rule «d dialog» and «e header».
import * as React from "react";

export type DialogInset = "regular" | "compact";
export const DIALOG_INSET_PX: Record<DialogInset, number> = { regular: 24, compact: 16 };

/** The one close button of a dialog / sheet / confirmation: 28 px, quiet until hovered, on the title's line. */
export const CLOSE_BUTTON_CLASS =
	"text-muted-foreground hover:text-foreground hover:bg-foreground/[0.08] active:bg-foreground/[0.12] focus-visible:ring-ring absolute top-[calc(var(--dialog-inset,24px)-2px)] right-[calc(var(--dialog-inset,24px)-2px)] grid size-7 cursor-pointer place-items-center rounded-md transition-[background-color,color] duration-100 ease-out focus-visible:ring-2 focus-visible:outline-hidden disabled:pointer-events-none";

/** Padding utilities (with any variant prefix: `sm:px-4`, `!p-0`) — a part's padding is the dialog's, never the caller's. */
const PADDING = /^(?:[a-z0-9-]+:)*!?-?(?:p|px|py|pt|pb|pl|pr|ps|pe)-/;
export function withoutPadding(className: string | undefined): string | undefined {
	if (!className) return className;
	return className
		.split(/\s+/)
		.filter((c) => c && !PADDING.test(c))
		.join(" ");
}

/** True when the content is built from the parts (a header, body or footer among its children, or in a lone <form>). */
export function usesAnatomy(children: React.ReactNode, parts: ReadonlyArray<React.ElementType>): boolean {
	const flat = flatten(children);
	if (flat.length === 1 && React.isValidElement(flat[0]) && flat[0].type === "form") return usesAnatomy((flat[0].props as { children?: React.ReactNode }).children, parts);
	return flat.some((c) => React.isValidElement(c) && parts.includes(c.type as React.ElementType));
}

/**
 * The content's children with every loose run (anything that is not one of `parts`) wrapped into `Body` — only when the
 * dialog uses the anatomy at all (a header or a footer is among its children): a dialog with no parts draws its own
 * layout (Settings, the tool search) and is held by the audit instead. A lone <form> is looked into.
 */
export function gatherLooseIntoBody(
	children: React.ReactNode,
	parts: ReadonlyArray<React.ElementType>,
	Body: React.ElementType,
): React.ReactNode {
	const flat = flatten(children);
	const isPart = (c: React.ReactNode) => React.isValidElement(c) && parts.includes(c.type as React.ElementType);
	if (flat.length === 1 && React.isValidElement(flat[0]) && flat[0].type === "form") {
		const form = flat[0] as React.ReactElement<{ children?: React.ReactNode; className?: string }>;
		return React.cloneElement(form, { className: ["contents", form.props.className].filter(Boolean).join(" ") }, gatherLooseIntoBody(form.props.children, parts, Body));
	}
	if (!flat.some(isPart)) return children;
	const out: React.ReactNode[] = [];
	let run: React.ReactNode[] = [];
	const close = () => {
		if (!run.length) return;
		// a run of only whitespace / nothing is dropped
		if (run.some((c) => c !== null && c !== undefined && c !== false && !(typeof c === "string" && !c.trim()))) {
			out.push(React.createElement(Body, { key: `body-${out.length}`, "data-dialog-body-gathered": "" }, ...run));
		}
		run = [];
	};
	for (const c of flat) {
		if (isPart(c)) {
			close();
			out.push(c);
		} else run.push(c);
	}
	close();
	return out;
}

function flatten(children: React.ReactNode): React.ReactNode[] {
	const out: React.ReactNode[] = [];
	// toArray: every child keeps (or gets) a key, so the regrouped list renders without key warnings
	for (const c of React.Children.toArray(children)) {
		if (React.isValidElement(c) && c.type === React.Fragment) out.push(...flatten((c.props as { children?: React.ReactNode }).children));
		else out.push(c);
	}
	return out;
}
