import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "../../..");

test("all public editor UI strings have Russian coverage", () => {
	const result = Bun.spawnSync(["bun", join(root, "scripts/i18n-missing.mjs"), "--strict"], { cwd: root, stdout: "pipe", stderr: "pipe" });
	expect(result.stdout.toString().trim().split("\n").at(-1)).toMatch(/^0 places, 0 strings/);
	expect(result.exitCode).toBe(0);
}, 60000);

test("JSX audit reports rendered text and ignores TypeScript type arguments", () => {
	const dir = mkdtempSync(join(tmpdir(), "gaziyav-i18n-"));
	try {
		const path = join(dir, "fixture.tsx");
		writeFileSync(path, [
			"export function Panel() {",
			"  const hide = () => {",
			"    ready()",
			"    document.querySelector<HTMLButtonElement>('button')?.focus();",
			"  };",
			"  return <button onClick={hide}>Fixture needs a translation</button>;",
			"}",
		].join("\n"));
		const result = Bun.spawnSync(
			["bun", join(root, "scripts/i18n-missing.mjs"), "--kinds", "jsx", "--json", relative(root, path)],
			{ cwd: root, stdout: "pipe", stderr: "pipe" },
		);
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout.toString()).unique).toEqual(["Fixture needs a translation"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("t/tr audit reports missing Russian translations for both t() and tr() calls", () => {
	const dir = mkdtempSync(join(tmpdir(), "gaziyav-i18n-tr-"));
	try {
		const path = join(dir, "fixture-tr.tsx");
		writeFileSync(path, [
			"export function Monitor({ tr, t }: { tr: (s: string) => string; t: (s: string) => string }) {",
			'  return <div aria-label={tr("Untranslated tr fixture label")}>{t("Untranslated t fixture label")}</div>;',
			"}",
		].join("\n"));
		const result = Bun.spawnSync(
			["bun", join(root, "scripts/i18n-missing.mjs"), "--kinds", "t", "--json", relative(root, path)],
			{ cwd: root, stdout: "pipe", stderr: "pipe" },
		);
		expect(result.exitCode).toBe(0);
		expect(JSON.parse(result.stdout.toString()).unique).toEqual([
			"Untranslated tr fixture label",
			"Untranslated t fixture label",
		]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
