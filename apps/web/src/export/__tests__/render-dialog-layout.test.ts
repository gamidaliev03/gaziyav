import { describe, expect, test } from "bun:test";
import React from "react";
import { DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { gatherLooseIntoBody } from "@/components/ui/dialog-anatomy";

const PARTS = [DialogHeader, DialogBody, DialogFooter];
/** The export dialog's real shape: header, a loose fragment (the done bar / the settings row / a room error), the footer. */
const exportChildren = () => [
	React.createElement(DialogHeader, { key: "header" }, "Export"),
	React.createElement(
		React.Fragment,
		{ key: "content" },
		React.createElement("div", { key: "settings", "data-export-sections": true }, "Render Settings"),
		React.createElement("div", { key: "room-error", "data-testid": "export-room" }, "The disk is full"),
	),
	React.createElement(DialogFooter, { key: "footer" }, React.createElement("button", { "data-testid": "export-start" }, "Export")),
];
/** An element with its props as a bag: React 19 types an element's props as unknown. */
type Element = React.ReactElement<Record<string, unknown>>;
const gather = (children: React.ReactNode) => gatherLooseIntoBody(children, PARTS, DialogBody) as Element[];
/** The props of an element as a bag. */
const propsOf = (element: Element | undefined | null): Record<string, unknown> => (element?.props ?? {}) as Record<string, unknown>;

/** The settings view is a body (it scrolls and can shrink); the Render action is the footer — never inside the body and
 *  never a loose sibling of it (a loose sibling in the dialog's grid drew the Render Settings over the footer). */
describe("Render Settings / Render action layout", () => {
	test("the settings body can shrink below its content instead of covering the footer", () => {
		const gathered = gather(exportChildren());
		const body = gathered.find((part) => part.type === DialogBody);
		if (!body) throw new Error("Render Settings was not gathered into DialogBody");
		const renderedBody = DialogBody(propsOf(body) as unknown as React.HTMLAttributes<HTMLDivElement>);
		expect(renderedBody.props.className).toContain("min-h-0");
		const footer = gathered.find((part) => part.type === DialogFooter);
		expect(footer).toBeDefined();
	});

	test("the Render action is the dialog's footer, outside the settings body", () => {
		const gathered = gather(exportChildren());
		const body = gathered.find((part) => part.type === DialogBody);
		const footer = gathered.find((part) => part.type === DialogFooter);
		expect(body).toBeDefined();
		expect(footer).toBeDefined();
		// the loose fragment was flattened into the body; the footer stayed a part of its own
		expect(gathered.indexOf(body as Element)).toBeLessThan(gathered.indexOf(footer as Element));
		expect(gathered.filter((part) => part.type === DialogFooter)).toHaveLength(1);
		const bodyChildren = React.Children.toArray(propsOf(body).children as React.ReactNode) as Element[];
		const settings = bodyChildren.find((child) => child?.props?.["data-export-sections"]);
		expect(settings).toBeDefined();
		const footerChildren = React.Children.toArray(propsOf(footer).children as React.ReactNode) as Element[];
		expect(footerChildren.some((child) => child?.props?.["data-testid"] === "export-start")).toBe(true);
		// nothing of the footer ended up in the body, and the settings are not the footer's child
		expect(bodyChildren.some((child) => child?.type === DialogFooter)).toBe(false);
		expect(footerChildren.some((child) => child?.props?.["data-export-sections"])).toBe(false);
	});

	test("the body and the footer are direct children of the dialog, in that order", () => {
		const gathered = gather(exportChildren());
		expect(gathered[0]?.type).toBe(DialogHeader);
		expect(gathered[1]?.type).toBe(DialogBody);
		expect(gathered[2]?.type).toBe(DialogFooter);
	});
});
