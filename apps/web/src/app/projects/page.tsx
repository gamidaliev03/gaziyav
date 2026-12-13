"use client";

// типа ИИ-субтитры … как в КапКате — это же просто монтажка»). No menu column, banner, tiles or tagline: the AI tools,
// Assemble and the library are in the editor (home-sections.tsx says where). Search · view · Trash · New project ▾.
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CSSProperties, DragEvent, KeyboardEvent, MouseEvent } from "react";
import type { IconSvgElement } from "@/components/ui/icon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EditorCore } from "@/core";
import { smartFilter } from "@/search/smart";
import { toast } from "sonner";
import { MigrationDialog } from "@/project/components/migration-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useEditor } from "@/editor/use-editor";
import { useProjectsStore } from "./store";
import { createProject, formatThumbnailAspect, PROJECT_FORMATS } from "./new-project";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useNativeMenu } from "@/components/editor/native-bridge";
import type { TProjectMetadata, TProjectSortKey, TProjectSortOption } from "@/project/types";
import { formatTimecode, mediaTimeToSeconds } from "opencut-wasm";
import { formatDate } from "@/utils/date";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	ArrowDown01Icon,
	ArrowUpRight01Icon,
	Copy01Icon,
	Delete02Icon,
	Edit03Icon,
	GridViewIcon,
	Clock01Icon,
	FolderOpenIcon,
	InformationCircleIcon,
	LeftToRightListDashIcon,
	MoreHorizontalIcon,
	Search01Icon,
	Settings01Icon,
	Upload04Icon,
} from "@hugeicons/core-free-icons";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type ProjectFocusReturn, ProjectInfoDialog } from "@/project/components/project-info-dialog";
import { RenameProjectDialog } from "@/project/components/rename-project-dialog";
import { RestoreVersionDialog } from "@/project/components/restore-version-dialog";
import { TrashProjectDialog } from "@/project/components/trash-project-dialog";
import { PointMark } from "@/components/brand/point-mark";
import { openSettings } from "@/settings/settings-store";
import { cn } from "@/utils/ui";
import { MEDIA_ACCEPT, NewProjectButton, type StartOptions, type StartProject } from "./home-sections";
import { TrashView } from "./trash-view";
import { McpBridge } from "@/mcp/bridge";
import { t, useT } from "@/i18n";
import { SectionSwitch } from "@/platform/desktop-sections";
import { isProjectFile, useOpenProjectFile } from "@/project/file-commands";
// a duplicated project keeps its grading stills (listens for «gz:project-duplicated»)
import "@/colour/grade/gallery/stills-duplicate";

const formatProjectDuration = (duration: number | undefined): string | null => {
	if (duration === undefined || duration <= 0) return null;
	const seconds = mediaTimeToSeconds({ time: duration });
	return formatTimecode({ time: duration, format: seconds >= 3600 ? "HH:MM:SS" : "MM:SS" }) ?? null;
};

/** "Edited 5 min ago", "Edited yesterday", "Edited Oct 12". */
function editedAgo(date: Date): string {
	const ms = Date.now() - new Date(date).getTime();
	const min = Math.round(ms / 60_000);
	if (min < 1) return t("Edited just now");
	if (min < 60) return t("Edited {n} min ago", { n: min });
	const hours = Math.round(min / 60);
	if (hours < 24) return t("Edited {n} h ago", { n: hours });
	if (hours < 48) return t("Edited yesterday");
	const days = Math.round(hours / 24);
	if (days < 7) return t("Edited {n} days ago", { n: days });
	return t("Edited {date}", { date: formatDate({ date: new Date(date) }) });
}

const SORT_LABELS: Record<TProjectSortKey, string> = {
	updatedAt: "Last modified",
	createdAt: "Date created",
	name: "Name",
	duration: "Duration",
};

const VIEW_MODE_OPTIONS = [
	{ mode: "grid" as const, icon: GridViewIcon, label: "Grid" },
	{ mode: "list" as const, icon: LeftToRightListDashIcon, label: "List" },
];

/** CapCut's toast after Move to Trash, with the way to it. */
function announceTrashed(count: number) {
	toast(t(count === 1 ? "Project moved to Trash." : "Projects moved to Trash."), {
		id: "moved-to-trash",
		action: { label: t("See Trash"), onClick: () => useProjectsStore.getState().setPage("trash") },
	});
}

/**
 * The page's first read of the projects (storage migrations, projects brought back from their disk copies, the list):
 * a new project is written after it, never in the middle of it (the final gate, 28.11: once in 30 runs «Новый проект»
 * pressed right after the page came up opened nothing). Resolves at once when it is done; gives up waiting after 15 s.
 */
function whenProjectsRead(editor: EditorCore, timeoutMs = 15_000): Promise<void> {
	const done = () => editor.project.getIsInitialized() && !editor.project.getIsLoading();
	if (done()) return Promise.resolve();
	return new Promise((resolve) => {
		const finish = () => {
			window.clearTimeout(timer);
			off();
			resolve();
		};
		const timer = window.setTimeout(finish, timeoutMs);
		const off = editor.project.subscribe(() => done() && finish());
	});
}

/** How long the editor may take to come up after the press before the page goes there by itself (a dropped push). */
const OPEN_WATCH_MS = 12_000;

/** The bundled sample video (public/samples/sample.json names it), for a first result in a minute. */
function useStartProject() {
	const editor = useEditor();
	const router = useRouter();
	const [starting, setStarting] = useState(false);
	// the press is taken once, also by a handler of an older render (⌘N, the Mac menu, a drop) — the state lags a render
	const busy = useRef(false);
	// the watch ends with this page: a push that went through unmounts it (and a later visit is another page)
	const watch = useRef<number | null>(null);
	useEffect(() => () => {
		if (watch.current !== null) window.clearTimeout(watch.current);
	}, []);
	const start = useCallback(async (opts: StartOptions = {}) => {
		if (busy.current) return;
		busy.current = true;
		setStarting(true);
		try {
			await whenProjectsRead(editor);
			// a storage hiccup at the first write (the list being read at the same moment) is tried once more
			const id = await createProject(editor, { format: opts.format, files: opts.files }).catch(async () => {
				await new Promise((r) => window.setTimeout(r, 400));
				return createProject(editor, { format: opts.format, files: opts.files });
			});
			if (opts.tab && opts.section) useAssetsPanelStore.getState().openSection(opts.tab, opts.section);
			else if (opts.tab) useAssetsPanelStore.getState().setActiveTab(opts.tab);
			router.push(`/editor/${id}`);
			// the router can drop a push made while the page is still settling: still here after a while, go there directly
			watch.current = window.setTimeout(() => {
				if (window.location.pathname.startsWith("/projects")) window.location.assign(`/editor/${id}`);
			}, OPEN_WATCH_MS);
		} catch (error) {
			busy.current = false;
			setStarting(false);
			toast.error(t("Couldn't create a project"), {
				description: error instanceof Error ? error.message : t("Free up some disk space and try again."),
			});
		}
	}, [editor, router]);
	return { start, starting };
}

export default function ProjectsPage() {
	const tr = useT();
	const { searchQuery, sortKey, sortOrder, viewMode, page } = useProjectsStore();
	const editor = useEditor();
	const sortOption: TProjectSortOption = `${sortKey}-${sortOrder}`;
	const { start, starting } = useStartProject();
	const projectFile = useOpenProjectFile(async () => {
		await whenProjectsRead(editor);
		if (!editor.project.getIsInitialized() || editor.project.getIsLoading()) throw new Error(t("Couldn't read the project list."));
	});
	const [dragging, setDragging] = useState(false);
	const dragDepth = useRef(0);
	// ⌘N makes a new project here too, as in the editor (final check 04.11 №10).
	useEffect(() => {
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "n") return;
			const target = e.target as HTMLElement | null;
			if (target?.closest?.("input, textarea, [contenteditable=true]")) return;
			e.preventDefault();
			void start();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [start]);

	const isLoading = useEditor((e) => e.project.getIsLoading());
	const isInitialized = useEditor((e) => e.project.getIsInitialized());
	const projectListFailed = useEditor((e) => e.project.getProjectListFailed(), ["project"]);
	const sortedProjects = useEditor((e) => e.project.getFilteredAndSortedProjects({ searchQuery: "", sortOption }));
	const totalProjects = sortedProjects.length;
	// Smart search (typos, RU↔EN layout, translit): best match first.
	const projectsToDisplay = useMemo(
		() => smartFilter({ items: sortedProjects, query: searchQuery, fields: (project) => [project.name] }),
		[sortedProjects, searchQuery],
	);
	const ids = useMemo(() => projectsToDisplay.map((p) => p.id), [projectsToDisplay]);

	// File → New Project (⌘N) from the Mac menu.
	useNativeMenu("projects", (cmd) => {
		if (cmd === "keys") {
			openSettings();
			return true;
		}
		if (cmd === "open-project-file") {
			if (!starting) projectFile.pickProjectFile();
			return true;
		}
		if (cmd !== "new-project") return false;
		void start();
		return true;
	});

	useEffect(() => {
		if (!editor.project.getIsInitialized()) editor.project.loadAllProjects();
		// Fill missing card pictures on each visit.
		else void editor.project.repairThumbnails();
	}, [editor.project]);

	// Back from the editor, home opens on Projects again (as in CapCut), not on Trash.
	useEffect(() => () => useProjectsStore.getState().setPage("home"), []);

	// Drop video files anywhere on the page: a new project opens with them.
	const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
	const dropProps = {
		onDragEnter: (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			dragDepth.current += 1;
			setDragging(true);
		},
		onDragOver: (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = "copy";
		},
		onDragLeave: (e: DragEvent) => {
			if (!hasFiles(e)) return;
			dragDepth.current = Math.max(0, dragDepth.current - 1);
			if (dragDepth.current === 0) setDragging(false);
		},
		onDrop: (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			dragDepth.current = 0;
			setDragging(false);
			const files = Array.from(e.dataTransfer.files);
			const archives = files.filter(isProjectFile);
			if (archives.length) {
				if (files.length === 1 && !starting) void projectFile.openProjectFile(archives[0]);
				else if (files.length > 1) toast.error(t("Open one project file at a time."));
				return;
			}
			const media = files.filter((f) => /^(video|audio|image)\//.test(f.type) || /\.(mov|mp4|m4v|webm|mkv|mp3|wav|m4a|aac|png|jpe?g|heic|gif|webp)$/i.test(f.name));
			if (media.length) void start({ files: media });
			else toast.error(t("Those files can't go into a video"), { description: t("Drop video, audio or image files.") });
		},
	};

	const ready = !isLoading && isInitialized;

	return (
		<div className="pc-canvas text-foreground relative flex h-screen overflow-hidden" {...dropProps}>
			<MigrationDialog />
			{projectFile.picker}
			<McpBridge page="projects" />
			<div className="flex min-w-0 flex-1 flex-col">
				<TitleBar />
				<div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
					<div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6 px-8 pt-1 pb-16 xl:px-10">
						{page === "trash" ? (
							<TrashView thumb={(project) => <ProjectThumb project={project} />} />
						) : (
							<section aria-label={tr("Your projects")} className="flex flex-col gap-4">
								<ProjectsToolbar projectIds={ids} onStart={start} starting={starting} onOpenFile={projectFile.pickProjectFile} />
								{projectListFailed && (
									<div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-foreground/5 px-3 py-2">
										<p className="text-muted-foreground text-sm">{tr("Couldn't read the project list.")}</p>
										<Button variant="outline" size="sm" onClick={() => void editor.project.loadAllProjects()}>{tr("Try again")}</Button>
									</div>
								)}
								{!ready ? (
									<ProjectsSkeleton />
								) : projectListFailed && totalProjects === 0 ? null : totalProjects === 0 ? (
									<FirstProject onStart={start} starting={starting} />
								) : projectsToDisplay.length === 0 ? (
									<NoResults />
								) : viewMode === "grid" ? (
									<div className="grid grid-cols-[repeat(auto-fill,minmax(14.5rem,1fr))] gap-x-5 gap-y-6">
										{projectsToDisplay.map((project, index) => (
											<ProjectItem key={project.id} project={project} allProjectIds={ids} index={index} />
										))}
									</div>
								) : (
									<div className="bg-foreground/[0.03] ring-foreground/[0.06] flex flex-col overflow-hidden rounded-xl ring-1">
										<div
											data-projects-list-header=""
											className="text-muted-foreground border-foreground/[0.06] flex items-center gap-4 border-b px-4 py-2 text-[11px] font-medium"
										>
											<span className="size-5 shrink-0" aria-hidden="true" />
											<span className="min-w-0 flex-1 pl-[4.875rem]">{tr("Name")}</span>
											<span className="hidden w-16 shrink-0 text-right sm:block">{tr("Duration")}</span>
											<span className="hidden w-40 shrink-0 text-right md:block">{tr("Last modified")}</span>
											<span className="size-7 shrink-0" aria-hidden="true" />
										</div>
										{projectsToDisplay.map((project, index) => (
											<ProjectItem key={project.id} project={project} allProjectIds={ids} index={index} />
										))}
									</div>
								)}
							</section>
						)}
					</div>
				</div>
			</div>
			{dragging && (
				<div className="pointer-events-none fixed inset-3 z-50 flex items-center justify-center rounded-3xl border-2 border-dashed border-primary/70 bg-background/90 backdrop-blur-xs">
					<div className="flex flex-col items-center gap-3 text-center">
						<PointMark className="size-14" />
						<p className="font-display text-xl font-semibold tracking-[-0.03em]">{tr("New project")}</p>
					</div>
				</div>
			)}
		</div>
	);
}

/** Window title bar: settings on the right; the bar drags the window. */
function TitleBar() {
	const t = useT();
	return (
		<header className="studio-titlebar flex h-11 shrink-0 items-center justify-end gap-1 !pl-6 pr-5">
			<SectionSwitch className="mr-auto ml-[54px]" />
			<TitleBarButton label={t("Settings")} icon={Settings01Icon} onClick={() => openSettings()} />
		</header>
	);
}

function TitleBarButton({ label, icon, onClick }: { label: string; icon: IconSvgElement; onClick: () => void }) {
	const [ready, setReady] = useState(false);
	useEffect(() => setReady(true), []);
	const button = (
		<Button variant="ghost" size="icon" disabled={!ready} aria-label={label} onClick={onClick} className="text-muted-foreground hover:text-foreground size-8 rounded-lg">
			<HugeiconsIcon icon={icon} className="size-[18px]" />
		</Button>
	);
	return (
		<Tooltip>
			<TooltipTrigger asChild>{button}</TooltipTrigger>
			<TooltipContent>{label}</TooltipContent>
		</Tooltip>
	);
}

const TOOLBAR_BUTTON =
	"bg-foreground/[0.06] hover:bg-foreground/[0.1] text-foreground/90 focus-visible:ring-primary flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors outline-none focus-visible:ring-2";

/** CapCut's search icon in the Projects header: it opens a field; ⌘F focuses it, Esc clears and closes it. */
function ProjectSearch() {
	const t = useT();
	const { searchQuery, setSearchQuery } = useProjectsStore();
	const [open, setOpen] = useState(!!searchQuery);
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => {
		if (open) input.current?.focus();
	}, [open]);
	useEffect(() => {
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "f") return;
			e.preventDefault();
			setOpen(true);
			input.current?.focus();
			input.current?.select();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
	if (!open) {
		return (
			<button type="button" aria-label={t("Search projects")} title={t("Search (⌘F)")} onClick={() => setOpen(true)} className={TOOLBAR_BUTTON}>
				<HugeiconsIcon icon={Search01Icon} className="size-4" />
			</button>
		);
	}
	return (
		<label className="border-border bg-input/70 focus-within:border-primary/50 focus-within:ring-primary/20 flex h-8 w-52 items-center gap-1.5 rounded-lg border px-2.5 shadow-xs transition-colors focus-within:ring-2">
			<HugeiconsIcon icon={Search01Icon} className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
			<input
				ref={input}
				type="search"
				placeholder={t("Search projects")}
				aria-label={t("Search projects")}
				value={searchQuery}
				onChange={(e) => setSearchQuery({ query: e.target.value })}
				onKeyDown={(e) => {
					if (e.key !== "Escape") return;
					setSearchQuery({ query: "" });
					setOpen(false);
				}}
				onBlur={() => !searchQuery && setOpen(false)}
				className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13px] outline-none [&::-webkit-search-cancel-button]:hidden"
			/>
		</label>
	);
}

/** CapCut's Projects header: brand + Projects heading on the left; search · view ▾ · Trash · open file · New project on the right. */
function ProjectsToolbar({ projectIds, onStart, starting, onOpenFile }: { projectIds: string[]; onStart: StartProject; starting: boolean; onOpenFile: () => void }) {
	const t = useT();
	const { selectedProjectIds, setSelectedProjects, clearSelectedProjects, setPage } = useProjectsStore();
	const selected = selectedProjectIds.length;
	const allSelected = projectIds.length > 0 && selected === projectIds.length;

	return (
		<div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
			{selected > 0 ? (
				<div className="flex min-w-0 items-center gap-3">
					<h1 className="sr-only">{t("Projects")}</h1>
					<Checkbox
						className="size-[18px]"
						aria-label={t("Select all")}
						checked={allSelected ? true : "indeterminate"}
						onCheckedChange={(c) => (c === true ? setSelectedProjects({ projectIds }) : clearSelectedProjects())}
					/>
					<span className="text-sm font-medium tabular-nums">{t("{n} selected", { n: selected })}</span>
					<ProjectActions />
					<Button variant="ghost" size="sm" className="text-muted-foreground h-8 rounded-lg px-2.5" onClick={clearSelectedProjects}>
						{t("Done")}
					</Button>
				</div>
			) : (
				<div className="flex min-w-0 items-center gap-2.5" data-projects-brand="">
					<PointMark className="size-6 shrink-0" />
					<h1 className="font-display truncate text-lg font-semibold tracking-[-0.02em]">{t("Projects")}</h1>
				</div>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<ProjectSearch />
				<ViewMenu />
				<button type="button" data-testid="open-trash" onClick={() => setPage("trash")} className={TOOLBAR_BUTTON}>
					<HugeiconsIcon icon={Delete02Icon} className="size-4" />
					{t("Trash")}
				</button>
				<button type="button" data-testid="open-project-file" aria-label={t("Open project file…")} title={t("Open project file…")} disabled={starting} onClick={onOpenFile} className={TOOLBAR_BUTTON}>
					<HugeiconsIcon icon={FolderOpenIcon} className="size-4" />
				</button>
				<NewProjectButton onStart={onStart} starting={starting} />
			</div>
		</div>
	);
}

/** CapCut's view button ▾: Grid or List — and here the sort order too. */
function ViewMenu() {
	const t = useT();
	const { viewMode, isHydrated, setViewMode, sortKey, setSortKey, sortOrder, setSortOrder } = useProjectsStore();
	const shown = isHydrated ? viewMode : "grid";
	const current = VIEW_MODE_OPTIONS.find((option) => option.mode === shown) ?? VIEW_MODE_OPTIONS[0];
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button type="button" aria-label={t("View and sort")} title={t("View and sort")} className={TOOLBAR_BUTTON}>
					<HugeiconsIcon icon={current.icon} className="size-4" />
					<HugeiconsIcon icon={ArrowDown01Icon} className="size-3" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent className="w-48" align="end">
				{VIEW_MODE_OPTIONS.map(({ mode, icon, label }) => (
					<DropdownMenuCheckboxItem key={mode} checked={shown === mode} onCheckedChange={() => setViewMode({ viewMode: mode })}>
						<HugeiconsIcon icon={icon} />
						{t(label)}
					</DropdownMenuCheckboxItem>
				))}
				<DropdownMenuSeparator />
				<DropdownMenuLabel>{t("Sort by")}</DropdownMenuLabel>
				{(Object.keys(SORT_LABELS) as TProjectSortKey[]).map((key) => (
					<DropdownMenuCheckboxItem key={key} checked={sortKey === key} onCheckedChange={() => setSortKey({ sortKey: key })}>
						{t(SORT_LABELS[key])}
					</DropdownMenuCheckboxItem>
				))}
				<DropdownMenuSeparator />
				<DropdownMenuCheckboxItem checked={sortOrder === "asc"} onCheckedChange={(on) => setSortOrder({ sortOrder: on ? "asc" : "desc" })}>
					{t("Reverse order")}
				</DropdownMenuCheckboxItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Duplicate / Move to Trash for the chosen projects. */
function ProjectActions() {
	const t = useT();
	const editor = useEditor();
	const { selectedProjectIds, clearSelectedProjects } = useProjectsStore();
	const [confirming, setConfirming] = useState(false);
	const names = editor.project
		.getSavedProjects()
		.filter((p) => selectedProjectIds.includes(p.id))
		.map((p) => p.name);
	return (
		<>
			<Button
				variant="ghost"
				size="sm"
				className="h-8 gap-1.5 rounded-lg px-2.5"
				onClick={() => void editor.project.duplicateProjects({ ids: selectedProjectIds })
					.then(() => clearSelectedProjects(), () => {})}
			>
				<HugeiconsIcon icon={Copy01Icon} className="size-4" />
				{t("Duplicate")}
			</Button>
			<Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 h-8 gap-1.5 rounded-lg px-2.5" onClick={() => setConfirming(true)}>
				<HugeiconsIcon icon={Delete02Icon} className="size-4" />
				{t("Move to Trash")}
			</Button>
			<TrashProjectDialog
				isOpen={confirming}
				onOpenChange={setConfirming}
				projectNames={names}
				onConfirm={async () => {
					setConfirming(false);
					const moved = await editor.project.trashProjects({ ids: selectedProjectIds });
					if (moved.length === selectedProjectIds.length) clearSelectedProjects();
					if (moved.length) announceTrashed(moved.length);
				}}
			/>
		</>
	);
}

/** Inspects a project thumbnail: flags black first frames and extracts its natural aspect ratio badge with safe cancellation. */
function useThumbnailInfo(src: string | undefined): { black: boolean; aspect: string | null } {
	const [info, setInfo] = useState<{ black: boolean; aspect: string | null }>({ black: false, aspect: null });
	useEffect(() => {
		setInfo({ black: false, aspect: null });
		if (!src) return;
		let cancelled = false;
		const img = new window.Image();
		img.onload = () => {
			if (cancelled) return;
			const aspect = formatThumbnailAspect(img.naturalWidth, img.naturalHeight);
			let black = false;
			const c = document.createElement("canvas");
			c.width = 16;
			c.height = 16;
			const ctx = c.getContext("2d", { willReadFrequently: true });
			if (ctx) {
				ctx.drawImage(img, 0, 0, 16, 16);
				const d = ctx.getImageData(0, 0, 16, 16).data;
				let lit = 0;
				for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60 && d[i + 3] > 0) lit++;
				black = lit < 16 * 16 * 0.04;
			}
			if (!cancelled) setInfo({ black, aspect });
		};
		img.onerror = () => {
			if (!cancelled) setInfo({ black: false, aspect: null });
		};
		img.src = src;
		return () => {
			cancelled = true;
			img.onload = null;
			img.onerror = null;
		};
	}, [src]);
	return info;
}

function ProjectThumb({ project, className, showAspect }: { project: TProjectMetadata; className?: string; showAspect?: boolean }) {
	const { black, aspect } = useThumbnailInfo(project.thumbnail);
	if (!project.thumbnail || black) {
		return (
			<div className={cn("bg-primary/18 flex size-full items-center justify-center", className)}>
				<PointMark className="size-1/3 max-w-14 opacity-45 grayscale-[25%]" pointClassName="text-card" />
			</div>
		);
	}
	return (
		<>
			{/* The same frame, blurred, fills any letterbox margins cleanly without cropping 16:9 or 9:16 thumbnails. */}
			<div aria-hidden="true" className="absolute inset-0 scale-125 bg-cover bg-center opacity-45 blur-2xl" style={{ backgroundImage: `url("${project.thumbnail}")` }} />
			<Image src={project.thumbnail} alt="" fill sizes="360px" className={cn("object-contain", className)} />
			{showAspect && aspect && (
				<span
					data-project-aspect={aspect}
					className="pointer-events-none absolute right-2 bottom-2 z-10 rounded-md border border-white/15 bg-black/65 px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium text-white/90 tabular-nums backdrop-blur-md"
				>
					{aspect}
				</span>
			)}
		</>
	);
}

/** Protected user-authored project title shared by Grid and List views so DOM translation never rewrites it. */
function ProjectName({ name, className }: { name: string; className?: string }) {
	return (
		<h3 className={className} title={name} translate="no" data-no-translate="">
			{name}
		</h3>
	);
}

function ProjectItem({ project, allProjectIds, index }: { project: TProjectMetadata; allProjectIds: string[]; index: number }) {
	const { selectedProjectIds, viewMode, setProjectSelected, selectProjectRange } = useProjectsStore();
	const t = useT();
	const isSelected = selectedProjectIds.includes(project.id);
	const selecting = selectedProjectIds.length > 0;
	const [menuOpen, setMenuOpen] = useState(false);
	const [renaming, setRenaming] = useState(false);
	const [trashing, setTrashing] = useState(false);
	const [info, setInfo] = useState(false);
	const [infoReturnFocus, setInfoReturnFocus] = useState<ProjectFocusReturn | null>(null);
	const [versions, setVersions] = useState(false);
	const editor = useEditor();
	const router = useRouter();
	const duration = formatProjectDuration(project.duration);
	const href = `/editor/${project.id}`;

	const openInfo = (preferred: "menu" | "card") => {
		const fallbackIds = [
			...allProjectIds.slice(index + 1),
			...allProjectIds.slice(0, index).reverse(),
		];
		setInfoReturnFocus({ projectId: project.id, preferred, fallbackIds });
		setInfo(true);
	};

	const actions = {
		open: () => router.push(href),
		rename: () => setRenaming(true),
		duplicate: () => void editor.project.duplicateProjects({ ids: [project.id] }).catch(() => {}),
		trash: () => setTrashing(true),
		info: () => openInfo("menu"),
		infoFromCard: () => openInfo("card"),
		versions: () => setVersions(true),
	};
	const meta = [duration, editedAgo(project.updatedAt)].filter(Boolean).join(" · ");

	const toggleSelected = (shiftKey: boolean) => {
		if (shiftKey && !isSelected) selectProjectRange({ projectId: project.id, allProjectIds });
		else setProjectSelected({ projectId: project.id, isSelected: !isSelected });
	};
	// While selecting, a click on a card selects it instead of opening it.
	const onCardClick = (e: MouseEvent) => {
		if (!selecting && !e.metaKey && !e.shiftKey) return;
		e.preventDefault();
		toggleSelected(e.shiftKey);
	};

	const checkbox = (
		<Checkbox
			checked={isSelected}
			aria-label={`${t("Select")} ${project.name}`}
			data-no-translate=""
			onMouseDown={(e) => e.preventDefault()}
			onClick={(e) => {
				e.stopPropagation();
				toggleSelected(e.shiftKey);
			}}
			onCheckedChange={() => {}}
			className={cn(
				"bg-background/90 size-5 shrink-0 transition-opacity",
				viewMode === "grid" && "absolute top-2 left-2 z-10",
				viewMode === "grid" && !isSelected && !selecting && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
			)}
		/>
	);

	const body =
		viewMode === "grid" ? (
			// pc-appear: opacity only — a tile that slid up while previews loaded took clicks meant for its neighbour (R5)
			<div className="group pc-appear relative" style={{ "--pc-delay": `${Math.min(index, 14) * 35}ms` } as CSSProperties}>
				<Link href={href} onClick={onCardClick} className="focus-visible:ring-primary block rounded-xl outline-none focus-visible:ring-2" data-project-card={project.id}>
					<div
						className={cn(
							"relative aspect-video overflow-hidden rounded-xl bg-black ring-1 transition-all",
							isSelected ? "ring-primary ring-2" : "ring-foreground/[0.08] group-hover:ring-foreground/30",
						)}
					>
						<ProjectThumb project={project} showAspect className="transition-transform duration-500 ease-out motion-safe:group-hover:scale-[1.02]" />
					</div>
					<div className="px-0.5 pt-2">
						<ProjectName name={project.name} className="truncate text-[13px] leading-snug font-medium" />
						{/* one line reserved: the length arrives after the card (R5) */}
						<p className="text-muted-foreground mt-0.5 h-4 truncate text-[11px] leading-4">{meta}</p>
					</div>
				</Link>
				{checkbox}
				{!selecting && (
					<div
						className={cn(
							"absolute top-2 right-2 z-10 transition-opacity duration-200",
							menuOpen ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100",
						)}
					>
						<ProjectMenu projectId={project.id} open={menuOpen} onOpenChange={setMenuOpen} actions={actions} overlay />
					</div>
				)}
			</div>
		) : (
			<div
				className={cn(
					"group border-foreground/[0.06] hover:bg-foreground/[0.03] flex items-center gap-4 border-b px-4 py-2.5 transition-colors last:border-b-0",
					isSelected && "bg-primary/[0.07]",
				)}
			>
				{checkbox}
				<Link
					href={href}
					onClick={onCardClick}
					className="focus-visible:ring-primary flex min-w-0 flex-1 items-center gap-3.5 rounded-lg outline-none focus-visible:ring-2"
					data-project-card={project.id}
				>
					<div className="bg-card relative aspect-video h-9 shrink-0 overflow-hidden rounded-lg ring-1 ring-foreground/[0.08]">
						<ProjectThumb project={project} />
					</div>
					<ProjectName name={project.name} className="min-w-0 flex-1 truncate text-sm font-medium" />
					<span className="text-muted-foreground hidden w-16 shrink-0 text-right text-sm tabular-nums sm:block">{duration ?? "—"}</span>
					<span className="text-muted-foreground hidden w-40 shrink-0 text-right text-sm md:block">{editedAgo(project.updatedAt)}</span>
				</Link>
				{!selecting && <ProjectMenu projectId={project.id} open={menuOpen} onOpenChange={setMenuOpen} actions={actions} />}
			</div>
		);

	return (
		<>
			<ContextMenu>
				<ContextMenuTrigger asChild>{body}</ContextMenuTrigger>
				{/* Closing the menu doesn't hand the focus back to the card: the Rename / Trash window it opens keeps it. */}
				<ContextMenuContent onCloseAutoFocus={(event) => event.preventDefault()}>
					<ContextMenuItem icon={<HugeiconsIcon icon={ArrowUpRight01Icon} />} onClick={actions.open}>
						{t("Open project")}
					</ContextMenuItem>
					<ContextMenuSeparator />
					<ContextMenuItem icon={<HugeiconsIcon icon={Edit03Icon} />} onClick={actions.rename}>
						{t("Rename")}
					</ContextMenuItem>
					<ContextMenuItem icon={<HugeiconsIcon icon={Copy01Icon} />} onClick={actions.duplicate}>
						{t("Duplicate")}
					</ContextMenuItem>
					<ContextMenuItem icon={<HugeiconsIcon icon={InformationCircleIcon} />} onClick={actions.infoFromCard}>
						{t("Details")}
					</ContextMenuItem>
					<ContextMenuItem icon={<HugeiconsIcon icon={Clock01Icon} />} onClick={actions.versions}>
						{t("Restore previous version")}
					</ContextMenuItem>
					<ContextMenuSeparator />
					<ContextMenuItem variant="destructive" icon={<HugeiconsIcon icon={Delete02Icon} />} onClick={actions.trash}>
						{t("Move to Trash")}
					</ContextMenuItem>
				</ContextMenuContent>
			</ContextMenu>
			<RenameProjectDialog
				isOpen={renaming}
				onOpenChange={setRenaming}
				projectName={project.name}
				onConfirm={async (name) => {
					await editor.project.renameProject({ id: project.id, name });
					setRenaming(false);
				}}
			/>
			<TrashProjectDialog
				isOpen={trashing}
				onOpenChange={setTrashing}
				projectNames={[project.name]}
				onConfirm={async () => {
					setTrashing(false);
					const moved = await editor.project.trashProjects({ ids: [project.id] });
					if (moved.length) announceTrashed(moved.length);
				}}
			/>
			<ProjectInfoDialog isOpen={info} onOpenChange={setInfo} project={project} returnFocus={infoReturnFocus} />
			<RestoreVersionDialog isOpen={versions} onOpenChange={setVersions} projectId={project.id} projectName={project.name} />
		</>
	);
}

function ProjectMenu({
	projectId,
	open,
	onOpenChange,
	actions,
	overlay,
}: {
	projectId: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	actions: Record<"open" | "rename" | "duplicate" | "trash" | "info" | "versions", () => void>;
	/** On the card's picture: a dark round button that reads on any frame. */
	overlay?: boolean;
}) {
	const t = useT();
	const stop = (e: MouseEvent | KeyboardEvent) => {
		if ("key" in e && e.key !== "Enter" && e.key !== " ") return;
		e.stopPropagation();
	};
	return (
		<DropdownMenu open={open} onOpenChange={onOpenChange}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					data-project-menu-trigger={projectId}
					aria-label={t("Project menu")}
					title={t("More actions")}
					onClick={stop}
					onKeyDown={stop}
					onMouseDown={(e) => e.stopPropagation()}
					className={cn(
						"focus-visible:ring-primary flex size-7 shrink-0 items-center justify-center rounded-full transition-colors outline-none focus-visible:ring-2",
						overlay ? "bg-black/55 text-white backdrop-blur-md hover:bg-black/75" : "hover:bg-foreground/10 text-muted-foreground hover:text-foreground",
					)}
				>
					<HugeiconsIcon icon={MoreHorizontalIcon} className="size-4" aria-hidden="true" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent className="w-52" align="end" onCloseAutoFocus={(event) => event.preventDefault()}>
				<DropdownMenuItem onClick={actions.open}>
					<HugeiconsIcon icon={ArrowUpRight01Icon} />
					{t("Open project")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={actions.rename}>
					<HugeiconsIcon icon={Edit03Icon} />
					{t("Rename")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={actions.duplicate}>
					<HugeiconsIcon icon={Copy01Icon} />
					{t("Duplicate")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={actions.info}>
					<HugeiconsIcon icon={InformationCircleIcon} />
					{t("Details")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={actions.versions}>
					<HugeiconsIcon icon={Clock01Icon} />
					{t("Restore previous version")}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem variant="destructive" onClick={actions.trash}>
					<HugeiconsIcon icon={Delete02Icon} />
					{t("Move to Trash")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function ProjectsSkeleton() {
	const t = useT();
	return (
		<output className="flex flex-col gap-5" aria-busy="true" aria-label={t("Loading projects")}>
			{/* the real grid's geometry (columns, gaps, 16:9 cards and two caption lines): the tiles land where these stood (R5) */}
			<div className="grid grid-cols-[repeat(auto-fill,minmax(14.5rem,1fr))] gap-x-5 gap-y-6">
				{Array.from({ length: 8 }, (_, i) => `s${i}`).map((id) => (
					<div key={id}>
						<Skeleton className="bg-foreground/[0.06] aspect-video rounded-xl" />
						<div className="px-0.5 pt-2">
							<Skeleton className="bg-foreground/[0.06] my-1 h-3 w-3/4 rounded-full" />
							<Skeleton className="bg-foreground/[0.06] mt-1.5 h-2.5 w-1/3 rounded-full" />
						</div>
					</div>
				))}
			</div>
		</output>
	);
}

/** First launch: 1.0.110 Studio AI dropzone card with format hint and quick-create aspect pills. */
function FirstProject({ onStart, starting }: { onStart: StartProject; starting: boolean }) {
	const t = useT();
	const fileInput = useRef<HTMLInputElement>(null);
	return (
		<div
			className="pc-rise border-foreground/15 bg-foreground/[0.025] relative flex flex-col items-center gap-5 rounded-xl border border-dashed px-6 py-12 text-center transition-colors"
			style={{ "--pc-delay": "160ms" } as CSSProperties}
		>
			<button
				type="button"
				disabled={starting}
				onClick={() => fileInput.current?.click()}
				data-home-first=""
				className="group focus-visible:ring-primary flex flex-col items-center gap-3 rounded-xl px-6 py-3 outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:ring-2 disabled:opacity-50"
			>
				<span className="border-primary/25 bg-primary/12 text-primary flex size-12 items-center justify-center rounded-xl border transition-transform duration-200 motion-safe:group-hover:-translate-y-0.5">
					<HugeiconsIcon icon={Upload04Icon} className="size-6" />
				</span>
				<span className="flex flex-col items-center gap-1">
					<span className="text-foreground text-sm font-medium" data-empty-line="">
						{t("Drop media or click to start a project")}
					</span>
					<span className="text-muted-foreground text-xs">
						{t("Supports MP4, MOV, PNG, MP3…")}
					</span>
				</span>
			</button>
			<div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label={t("Start with a format")}>
				{PROJECT_FORMATS.map((f) => (
					<button
						key={f.id}
						type="button"
						disabled={starting}
						data-home-quick-format={f.id}
						title={`${t(f.label)}: ${t(f.hint)}`}
						onClick={() => onStart({ format: f.id })}
						className="border-border/80 bg-foreground/[0.04] hover:border-primary/40 hover:bg-primary/10 text-foreground/90 focus-visible:ring-primary flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 disabled:opacity-50"
					>
						<span className="font-mono tabular-nums">{f.id}</span>
						<span className="text-muted-foreground font-normal">{t(f.label)}</span>
					</button>
				))}
			</div>
			<input
				ref={fileInput}
				type="file"
				hidden
				multiple
				accept={MEDIA_ACCEPT}
				onChange={(e) => {
					const files = Array.from(e.currentTarget.files ?? []);
					e.currentTarget.value = "";
					if (files.length) onStart({ files });
				}}
			/>
		</div>
	);
}

function NoResults() {
	const t = useT();
	const { searchQuery, setSearchQuery } = useProjectsStore();
	return (
		<div className="flex flex-col items-center gap-4 py-16 text-center">
			<div className="bg-foreground/[0.05] flex size-14 items-center justify-center rounded-2xl">
				<HugeiconsIcon icon={Search01Icon} className="text-muted-foreground size-6" />
			</div>
			<div className="flex flex-col gap-1.5">
				<h3 className="text-base font-medium">{t("Nothing matches “{q}”", { q: searchQuery })}</h3>
			</div>
			<Button variant="outline" onClick={() => setSearchQuery({ query: "" })}>
				{t("Clear search")}
			</Button>
		</div>
	);
}
