import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ToolLayout } from "../tool-layout";

const readHere = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

describe("Legacy ToolLayout unified tree contract (UIST-111-02)", () => {
	test("renders form, footer, stage, and results in a single permanent tree (never reparenting {results})", () => {
		const tsx = readHere("../tool-layout.tsx");
		const css = readHere("../tool-layout.module.css");

		// Legacy branch must render {results} in exactly ONE slot (adaptive has 1 + legacy has 1 = 2 total)
		const resultsOccurrences = tsx.match(/\{results\}/g) ?? [];
		expect(resultsOccurrences).toHaveLength(2);

		// Legacy branch keeps GenStage permanently mounted via hidden={!staged}
		const stageOccurrences = tsx.match(/<GenStage scope=\{scope\} \/>/g) ?? [];
		expect(stageOccurrences).toHaveLength(2);
		expect(tsx).toContain("hidden={!staged}");

		// Legacy CSS module defines narrow, narrow+short (hidden scrollbar + scroll-padding-bottom), wide, and stage layouts
		expect(css).toContain(".legacy");
		expect(css).toContain('.legacy[data-tool-layout="narrow"][data-tool-short]');
		expect(css).toContain("scroll-padding-bottom: var(--tool-footer-h");
		expect(css).toContain("scrollbar-width: none;");
		expect(css).toContain('.legacy[data-tool-layout="wide"]');
		expect(css).toContain('.legacy[data-tool-layout="wide"][data-tool-staged]');
		expect(css).toContain("white-space: normal;");
	});

	test("renders emptyStage, default empty placeholder, customResultsVisible, and no-results cleanly", () => {
		const withWelcome = renderToStaticMarkup(
			<ToolLayout
				form={<div data-test-form>form</div>}
				foot={<div data-test-foot>foot</div>}
				results={<div data-test-results />}
				emptyStage={<div data-test-welcome>Welcome</div>}
			/>,
		);
		expect(withWelcome).toContain("data-tool-form");
		expect(withWelcome).toContain("data-tool-footer");
		expect(withWelcome).toContain("data-tool-stage");
		expect(withWelcome).toContain("data-tool-results");
		expect(withWelcome).toContain('data-tool-results-empty="stage"');
		expect(withWelcome).toContain("data-test-welcome");
		expect(withWelcome).toContain("data-tool-has-empty-stage");

		const withDefaultEmpty = renderToStaticMarkup(
			<ToolLayout
				form={<div data-test-form>form</div>}
				results={<div data-test-results />}
			/>,
		);
		expect(withDefaultEmpty).toContain('data-tool-results-empty="default"');
		expect(withDefaultEmpty).toContain("No takes yet");

		const customVisible = renderToStaticMarkup(
			<ToolLayout
				form={<div data-test-form>form</div>}
				results={<div data-test-results />}
				customResultsVisible
			/>,
		);
		expect(customVisible).toContain("data-tool-custom-results");
		expect(customVisible).not.toContain("data-tool-results-empty");

		const noResults = renderToStaticMarkup(
			<ToolLayout form={<div data-test-form>form</div>} />,
		);
		expect(noResults).toContain("data-tool-form");
		expect(noResults).not.toContain("data-tool-results");
	});

	test("composerMode='unified' collapses empty results and enables state-driven controls when populated", () => {
		const unifiedEmpty = renderToStaticMarkup(
			<ToolLayout
				composerMode="unified"
				resultsState="empty"
				form={<div data-test-form>composer</div>}
				foot={<div data-test-foot>cta</div>}
				results={<div data-test-results>takes</div>}
			/>,
		);
		expect(unifiedEmpty).toContain('data-tool-composer-mode="unified"');
		expect(unifiedEmpty).toContain('data-tool-results-state="empty"');
		expect(unifiedEmpty).toContain('data-results-collapsed="true"');
		expect(unifiedEmpty).toContain("data-tool-scroll");
		expect(unifiedEmpty).toContain("@container/composer");
		expect(unifiedEmpty).toContain('role="separator"');
		expect(unifiedEmpty).toContain("data-tool-splitter");
		expect(unifiedEmpty).not.toContain("data-tool-results-empty");

		const unifiedPopulated = renderToStaticMarkup(
			<ToolLayout
				composerMode="unified"
				resultsState="populated"
				resultsCount={3}
				form={<div data-test-form>composer</div>}
				foot={<div data-test-foot>cta</div>}
				results={<div data-test-results>takes</div>}
			/>,
		);
		expect(unifiedPopulated).toContain('data-tool-composer-mode="unified"');
		expect(unifiedPopulated).toContain('data-tool-results-state="populated"');
		expect(unifiedPopulated).not.toContain('data-results-collapsed="true"');
		expect(unifiedPopulated).toContain("data-tool-pane-switch");
		expect(unifiedPopulated).toContain('data-tool-pane-tab="create"');
		expect(unifiedPopulated).toContain('data-tool-pane-tab="results"');
		expect(unifiedPopulated).toContain(">3<");
	});
});
