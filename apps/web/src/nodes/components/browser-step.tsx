"use client";

import { lazy, Suspense, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useLang, useT } from "@/i18n";
import type { browserStep } from "../browser-step";

const StudioPanel = lazy(() => import("@/web/studio-panel"));

export function BrowserNodeStep({ task, prompt }: ReturnType<typeof browserStep>) {
	const ru = useLang((s) => s.lang) === "ru";
	const t = useT();
	const [open, setOpen] = useState(false);
	const button = "nodrag nowheel bg-primary text-primary-foreground min-h-9 rounded-lg px-3 text-xs font-medium disabled:opacity-50";
	if (!task) {
		return (
			<button type="button" className={button} disabled={!prompt.trim()} onClick={async () => {
				try {
					await navigator.clipboard.writeText(prompt);
					toast.success(ru ? "Задание скопировано" : "Prompt copied");
				} catch {
					toast.error(ru ? "Выделите и скопируйте текст вручную" : "Select and copy the text manually");
				}
			}}>
				{ru ? "Скопировать задание для чата" : "Copy prompt for chat"}
			</button>
		);
	}
	return (
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogTrigger asChild>
				<button type="button" className={button} data-node-studio={task}>
					{ru ? "Открыть в студии" : "Open in Studio"}
				</button>
			</DialogTrigger>
			<DialogContent data-canvas-popup="" className="nodrag nowheel text-sm">
				<DialogTitle>{ru ? "Один шаг схемы" : "One step from the board"}</DialogTitle>
				<DialogDescription>
					{ru ? "Файлы выбираются отдельно. Результат можно добавить на таймлайн." : "Choose files separately. You can add the result to the timeline."}
				</DialogDescription>
				{open && <Suspense fallback={<p role="status">{t("Loading…")}</p>}>
					<StudioPanel key={task} ru={ru} initial={prompt} empty={false} startTask={task} done={() => setOpen(false)} />
				</Suspense>}
			</DialogContent>
		</Dialog>
	);
}
