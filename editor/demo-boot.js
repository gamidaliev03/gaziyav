// The editor's boot screen (Gaziyav in the browser): a real progress of the editor's own files (how many of the page's scripts have arrived), then
// of the sample project being put on the timeline (the page calls window.__demoBoot). No other host, no tracking.
(function () {
	var lang = "en";
	try {
		var s = localStorage.getItem("gaziyav.language");
		if (s === "ru" || s === "en") lang = s;
		else {
			var l = navigator.languages || [navigator.language || "en"];
			for (var i = 0; i < l.length; i++) {
				var b = String(l[i]).toLowerCase().split("-")[0];
				if (b === "ru" || b === "en") { lang = b; break; }
			}
		}
	} catch (e) {}
	document.documentElement.lang = lang;
	var T = lang === "ru"
		? { files: "Загружаем редактор…", sample: "Готовим проект…", privacy: "Локальный монтаж. Файлы остаются на вашем устройстве.", failed: "Не удалось загрузить все файлы редактора.", reload: "Перезагрузить редактор" }
		: { files: "Loading the editor…", sample: "Preparing your project…", privacy: "Local editing. Your files stay on this device.", failed: "The editor couldn't load all its files.", reload: "Reload editor" };
	var phase = "files", share = 0, timer = 0, stalledTimer = 0;
	var retryKey = "gaziyav.boot-retry:" + location.pathname;
	var chunks = new URL("./_next/static/chunks/", location.href).href;
	var failedScript = false;
	window.addEventListener("error", function (event) {
		var script = event.target;
		if (script instanceof HTMLScriptElement && script.src.startsWith(chunks)) failedScript = true;
	}, true);
	function set(p, text) {
		var bar = document.getElementById("demo-boot-bar");
		var t = document.getElementById("demo-boot-text");
		var pr = document.getElementById("demo-boot-privacy");
		if (bar) bar.style.width = Math.max(3, Math.min(100, Math.round(p * 100))) + "%";
		if (t && text) t.setAttribute("data-text", text);
		if (pr && !pr.getAttribute("data-text")) pr.setAttribute("data-text", T.privacy);
	}
	function files() {
		var all = document.querySelectorAll('script[src*="_next/"]').length || 1;
		var got = 0;
		try {
			var e = performance.getEntriesByType("resource");
			for (var i = 0; i < e.length; i++) if (e[i].name.indexOf("/_next/static/") >= 0 && /\.js(\?|$)/.test(e[i].name)) got++;
		} catch (x) {}
		return Math.min(1, got / all);
	}
	function tick() {
		if (phase === "files") set(0.05 + 0.65 * files(), T.files);
	}
	function bootScriptFailed() {
		if (failedScript) return true;
		// A parser script can fail before this file executes. Only count timing records for the page's own script tags.
		var scripts = new Set(Array.from(document.scripts, function (script) { return script.src; }).filter(function (src) { return src.startsWith(chunks); }));
		return performance.getEntriesByType("resource").some(function (entry) {
			return entry.initiatorType === "script" && scripts.has(entry.name) && (entry.responseStatus === 0 || entry.responseStatus >= 400);
		});
	}
	function recoverBoot() {
		var screen = document.querySelector("[data-demo-booting]");
		if (phase !== "files" || !screen || document.documentElement.dataset.demoReady === "1" || !bootScriptFailed()) return;
		try {
			if (!sessionStorage.getItem(retryKey)) {
				sessionStorage.setItem(retryKey, "1");
				location.reload();
				return;
			}
		} catch (e) {}
		offerReload(screen, true);
	}
	function offerReload(screen, failed) {
		if (!screen) return;
		if (failed) {
			clearInterval(timer);
			set(0.7, T.failed);
		}
		if (screen.querySelector("[data-demo-boot-reload]")) return;
		var button = document.createElement("button");
		button.type = "button";
		button.setAttribute("data-demo-boot-reload", "");
		button.className = "rounded border border-white/20 px-3 py-2 text-sm hover:bg-white/10";
		button.textContent = T.reload;
		button.addEventListener("click", function () { location.reload(); });
		(screen.firstElementChild || screen).appendChild(button);
	}
	timer = setInterval(tick, 120);
	// A stalled transfer can prevent the load event itself. Keep a way out even in that case.
	stalledTimer = setTimeout(function () { offerReload(document.querySelector("[data-demo-booting]"), false); }, 35000);
	window.__demoBoot = function (what, p) {
		if (what === "sample") { phase = "sample"; share = p || 0; set(0.7 + 0.3 * share, T.sample); }
		if (what === "ready" || what === "message") {
			clearInterval(timer);
			clearTimeout(stalledTimer);
			phase = what;
			if (what === "ready") window.dispatchEvent(new Event("gz-project-ready"));
			try { sessionStorage.removeItem(retryKey); } catch (e) {}
		}
	};
	document.addEventListener("DOMContentLoaded", tick);
	// Wait for a failed script, not a slow boot. A mounted editor never enters this retry path.
	window.addEventListener("load", function () { setTimeout(recoverBoot, 1000); }, { once: true });
	// the site's own files, kept for offline use (../sw.js); nothing else
	if ("serviceWorker" in navigator && location.protocol !== "file:") {
		// Keep the current editor open when an update arrives. Automatic reload can interrupt a newly opened project
		// or a file picker, including before the user interacts with the new page.
		var kept = !!navigator.serviceWorker.controller;
		navigator.serviceWorker.addEventListener("controllerchange", function () {
			if (!kept) return;
			kept = false;
			var b = document.createElement("button");
			b.type = "button";
			b.setAttribute("data-demo-update", "");
			b.textContent = lang === "ru" ? "Вышла новая версия — обновить" : "A new version is ready — reload";
			b.style.cssText = "position:fixed;left:12px;bottom:12px;z-index:2147483000;padding:8px 12px;border-radius:8px;border:1px solid rgba(255,255,255,.18);background:#1f2937;color:#fff;font:500 13px system-ui,sans-serif;cursor:pointer;box-shadow:0 6px 24px rgba(0,0,0,.35)";
			b.addEventListener("click", function () { location.reload(); });
			document.body.appendChild(b);
		});
		function registerWorker() {
			var c = navigator.connection;
			if (c && (c.saveData || /2g/.test(c.effectiveType))) return;
			if (navigator.onLine) navigator.serviceWorker.register("../sw.js", { scope: "../" }).catch(function () {});
			else window.addEventListener("online", registerWorker, { once: true });
		}
		// Leave the full offline copy until an editor is actually opened.
		if (kept) window.addEventListener("load", registerWorker, { once: true });
		else window.addEventListener("gz-project-ready", function () {
			if (window.requestIdleCallback) window.requestIdleCallback(registerWorker, { timeout: 9000 });
			else setTimeout(registerWorker, 2500);
		}, { once: true });
	}
})();
