// The AI tab shows the server-managed Modal connection. There is deliberately no credential field in the browser.
import { useEffect } from "react";
import { useFal } from "@/fal/client";
import type { Lang } from "./sentences";

const T = {
	ru: {
		title: "Gaziyav Modal",
		note: "Генерация идёт через same-origin proxy. Токены Modal и STUDIO_KEY хранятся только на сервере и не попадают в браузер.",
		connected: "Modal подключён на сервере.",
		disconnected: "Подключение выполняется вне hosted web edition: Modal не настроен на сервере.",
		checking: "Проверяем подключение к серверу…",
	},
	en: {
		title: "Gaziyav Modal",
		note: "Generation uses the same-origin proxy. Modal tokens and STUDIO_KEY stay on the server and never enter the browser.",
		connected: "Modal is connected on the server.",
		disconnected: "Modal is not configured on the server. Hosted web edition cannot configure it from this page.",
		checking: "Checking the server connection…",
	},
};

export function KeyPanel({ lang = "ru" }: { lang?: Lang }) {
	const t = T[lang];
	const status = useFal((s) => s.status);
	useEffect(() => {
		void useFal.getState().refresh();
	}, []);
	return (
		<div className="flex flex-col gap-2 p-3 text-sm" data-weblip-key>
			<div className="font-medium">{t.title}</div>
			<div className="text-muted-foreground text-xs">{t.note}</div>
			<div className="text-xs">{status ? status.key ? t.connected : t.disconnected : t.checking}</div>
		</div>
	);
}
