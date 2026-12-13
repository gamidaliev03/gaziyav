"use client";

import { lazy, Suspense, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody } from "@/components/ui/dialog";
import { useEditor } from "@/editor/use-editor";
import { useLang } from "@/i18n";
import { publication } from "@/i18n/publication";

const Kit = lazy(() => import("./kit"));

export function PublicationDialog({ close }: { close: () => void }) {
	const lang = useLang(s => s.lang);
	const words = publication[lang];
	const scene = useEditor(e => [
		e.project.getActiveOrNull()?.metadata.id,
		e.scenes.getActiveSceneOrNull()?.id, e.media.getSessionToken(),
	].join("/"), ["project", "scenes", "media"]);
	return <Dialog open onOpenChange={value => { if (!value) close(); }}>
		<DialogContent data-publication="" data-no-translate="" inset="compact" className="max-w-[440px]">
			<DialogHeader>
				<DialogTitle>{words.label}</DialogTitle>
				<DialogDescription>{words.note}</DialogDescription>
			</DialogHeader>
			<DialogBody>
				<Suspense fallback={<p role="status" className="motion-safe:animate-pulse p-5 [[data-gz-motion=reduced]_&]:animate-none">{words.rendering}</p>}>
					<Kit key={scene} scene={scene} lang={lang} />
				</Suspense>
			</DialogBody>
		</DialogContent>
	</Dialog>;
}

export function PublicationButton() {
	const [open, setOpen] = useState(false);
	const text = useLang(s => publication[s.lang].label);
	return <>
		<button type="button" data-open-publication="" data-no-translate=""
			className="border-border hover:bg-muted text-primary inline-flex min-h-9 items-center justify-center rounded-lg border px-3 py-2 text-xs font-medium pointer-coarse:min-h-11"
			onClick={() => setOpen(true)}>{text}</button>
		{open && <PublicationDialog close={() => setOpen(false)} />}
	</>;
}
