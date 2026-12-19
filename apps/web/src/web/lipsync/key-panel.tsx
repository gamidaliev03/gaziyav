// The AI tab shows the server-managed AI connection. There is deliberately no credential field in the browser.
import { useEffect } from "react";
import { useFal } from "@/fal/client";
import type { Lang } from "./sentences";

const T = {
	ru: {
		title: "WaveSpeed",
		note: "Генерация выполняется через защищённый прокси. API-ключ WaveSpeed хранится в приложении и не попадает в браузер.",
		connected: "WaveSpeed подключён.",
		disconnected: "Подключите ключ WaveSpeed в приложении Gaziyav → Настройки → Сервисы.",
		checking: "Проверяем подключение…",
	},
	en: {
		title: "WaveSpeed",
		note: "Generation runs through the local proxy. The WaveSpeed API key stays in the app and never enters the browser.",
		connected: "WaveSpeed is connected.",
		disconnected: "Connect your WaveSpeed API key in Gaziyav → Settings → Services.",
		checking: "Checking connection…",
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
