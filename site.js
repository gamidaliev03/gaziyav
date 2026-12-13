// No analytics. The clip is fetched only when the visitor plays or seeks it.
(() => {
	const key = "gaziyav.language";
	const page = document.documentElement.lang === "ru" ? "ru" : "en";
	const lang = document.querySelector("[data-lang]");
	const remember = (value) => { try { localStorage.setItem(key, value); } catch {} };
	let preferred;
	try { preferred = localStorage.getItem(key); } catch {}
	if (preferred !== "ru" && preferred !== "en") {
		preferred = (navigator.languages || [navigator.language])
			.map((code) => String(code).toLowerCase().split("-")[0])
			.find((code) => code === "ru" || code === "en") || "en";
	}
	if (page === "en" && preferred === "ru" && !location.search.includes("lang=en")) {
		location.replace(lang.href + location.hash);
		return;
	}
	remember(page);
	lang.addEventListener("click", () => {
		remember(lang.dataset.lang);
		// Also allow a manual switch in private browsing when storage is disabled.
		if (page === "ru") {
			try { if (localStorage.getItem(key) === "en") return; } catch {}
			lang.search = "lang=en";
		}
	});

	// A local flag is enough. The public landing page never opens a project database.
	const library = document.querySelector("[data-library]");
	const lead = document.querySelector("[data-welcome]");
	const start = library.closest("a");
	const original = { title: library.textContent, description: lead.textContent };
	function updateWelcome() {
		let hasProjects = false;
		try { hasProjects = localStorage.getItem("gzdemo.hasProjects") === "1"; } catch {}
		library.textContent = hasProjects ? library.dataset.library : original.title;
		lead.textContent = hasProjects ? lead.dataset.welcome : original.description;
		start.hash = hasProjects ? "projects" : "";
	}
	updateWelcome();
	window.addEventListener("pageshow", updateWelcome);
	window.addEventListener("storage", e => {
		if (e.key === "gzdemo.hasProjects" || e.key === null) updateWelcome();
	});

	const note = document.querySelector("[data-browser-note]");
	if (!navigator.storage?.getDirectory || !window.indexedDB || !window.WebAssembly) {
		note.textContent = page === "ru"
			? "Для сохранения проектов откройте страницу в обычном окне современного браузера."
			: "For local project storage, open this page in a regular window in a recent browser.";
		note.hidden = false;
	} else if (typeof window.VideoEncoder !== "function") {
		note.textContent = page === "ru"
			? "Форматы экспорта здесь ограничены. Для большего выбора попробуйте Chrome или Edge."
			: "Export formats are limited here. Try Chrome or Edge for more options.";
		note.hidden = false;
	}

	const hero = document.querySelector(".hero");
	const video = hero.querySelector("video");
	const transport = hero.querySelector(".transport");
	const play = transport.querySelector(".play");
	const time = transport.querySelector(".position");
	const slider = transport.querySelector("input");
	const track = transport.querySelector(".track");
	const looks = transport.querySelectorAll("[data-look]");
	for (const button of looks) {
		button.addEventListener("click", () => {
			hero.dataset.grade = button.dataset.look;
			for (const choice of looks) choice.setAttribute("aria-pressed", String(choice === button));
		});
	}
	const strip = track.querySelector(".stills");
	const phone = matchMedia("(max-width: 620px)");
	const tablet = matchMedia("(max-width: 1000px)");
	const drawStrip = () => {
		const count = phone.matches ? 4 : tablet.matches ? 9 : 14;
		if (strip.childElementCount === count) return;
		const frames = [];
		for (let i = 0; i < count; i++) {
			const cell = document.createElement("span");
			const frame = Math.round(13 * i / (count - 1));
			cell.style.setProperty("--position", `${100 * frame / 13}%`);
			frames.push(cell);
		}
		strip.replaceChildren(...frames);
	};
	drawStrip();
	phone.addEventListener("change", drawStrip);
	tablet.addEventListener("change", drawStrip);

	// A small static layer of horizontal glints falls away from the sun.
	const wake = hero.querySelector(".wake");
	let seed = 1703;
	const rand = () => ((seed = seed * 16807 % 2147483647) / 2147483647);
	const lines = [];
	for (let i = 0; i < 280; i++) {
		const y = 232 * rand() ** 2;
		const x = 120 + (rand() + rand() - 1) * (33 + y * .27);
		const w = (1 + 20 * rand()) * (1 + y / 240);
		lines.push("M" + x.toFixed(1) + " " + y.toFixed(1) + "l" + w.toFixed(1) + " -.5 -" + (.6 * w).toFixed(1) + " 1z");
	}
	const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
	path.setAttribute("d", lines.join(""));
	wake.append(path);

	const fps = 24;
	const pad = (n) => String(n).padStart(2, "0");
	let frame;
	let pendingSeek;
	const draw = (number) => {
		const current = Math.min(Number(slider.max), Math.max(0, number));
		if (frame === current) return;
		frame = current;
		slider.value = String(current);
		track.style.setProperty("--seek", (100 * current / Number(slider.max)) + "%");
		time.textContent = [Math.floor(current / (fps * 60)), Math.floor(current / fps) % 60, current % fps].map(pad).join(":");
		slider.setAttribute("aria-valuetext", time.textContent);
	};
	const setupVideo = () => {
		if (!video.hasAttribute("src")) video.src = video.dataset.video;
	};
	const syncPlayButton = () => {
		const playing = !video.paused && !video.ended;
		play.classList.toggle("playing", playing);
		const label = playing ? play.dataset.pause : play.dataset.play;
		play.setAttribute("aria-label", label);
		play.title = label;
	};
	const unavailable = () => {
		play.disabled = slider.disabled = true;
		play.title = play.dataset.unavailable;
		play.setAttribute("aria-label", play.title);
		play.removeAttribute("aria-busy");
	};
	let animation = 0;
	const syncPosition = () => {
		cancelAnimationFrame(animation);
		if (pendingSeek === undefined) draw(Math.round(video.currentTime * fps));
		if (!video.paused && !video.ended) animation = requestAnimationFrame(syncPosition);
	};
	play.addEventListener("click", () => {
		setupVideo();
		if (!video.paused) {
			video.pause();
			return;
		}
		video.play().catch((error) => {
			if (error.name === "NotSupportedError") unavailable();
			else syncPlayButton();
		});
	});
	const seek = () => {
		if (pendingSeek === undefined || !video.readyState) return;
		video.currentTime = pendingSeek / fps;
		pendingSeek = undefined;
	};
	slider.addEventListener("input", () => {
		video.pause();
		pendingSeek = Number(slider.value);
		draw(pendingSeek);
		setupVideo();
		seek();
	});
	video.addEventListener("loadedmetadata", seek);
	video.addEventListener("play", syncPlayButton);
	video.addEventListener("waiting", () => play.setAttribute("aria-busy", "true"));
	for (const event of ["playing", "pause", "ended", "seeked"]) {
		video.addEventListener(event, () => {
			play.removeAttribute("aria-busy");
			if (!play.disabled) syncPlayButton();
			syncPosition();
		});
	}
	video.addEventListener("error", unavailable);
	document.addEventListener("visibilitychange", () => { if (document.hidden) video.pause(); });
	if ("IntersectionObserver" in window) {
		new IntersectionObserver(([entry]) => {
			if (!entry.isIntersecting) video.pause();
		}).observe(hero);
	}
	draw(0);
	transport.hidden = false;
})();
