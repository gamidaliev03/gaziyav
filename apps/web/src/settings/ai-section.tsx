"use client";

// Settings → «Сервисы» (id "ai": every old link lands here): one Modal connection for every generative model, the
// stock/search keys, and model-only defaults. Claude's connection is in General, the models on this Mac in Performance.
import { DefaultsList } from "./defaults-list";
import { KeysList } from "./keys-list";
import { ModalConnection } from "./modal-connection";
import { GenerationSettings } from "./generation-settings";

export function AiSection() {
	return (
		<div className="flex flex-col gap-6" data-settings-ai>
			<GenerationSettings />
			<ModalConnection />
			<KeysList />
			<DefaultsList scope="app" />
		</div>
	);
}
