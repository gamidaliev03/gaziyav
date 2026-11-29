"use client";

// Settings → «Сервисы» (id "ai": every old link lands here), WISHES 101: two lists and nothing else — «API keys» (one row
// per service) and «Defaults» (one picker per job, the spend limit last). Claude's connection is in General, the models
// that run on this Mac in Performance.
import { DefaultsList } from "./defaults-list";
import { KeysList } from "./keys-list";

export function AiSection() {
	return (
		<div className="flex flex-col gap-6" data-settings-ai>
			<KeysList />
			<DefaultsList scope="app" />
		</div>
	);
}
