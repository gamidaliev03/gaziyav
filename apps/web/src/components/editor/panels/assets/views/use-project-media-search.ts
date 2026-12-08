"use client";

import { useMemo } from "react";
import { resultMediaId, usePoint } from "@/cloud/client";
import { useEditor } from "@/editor/use-editor";
import { useJobsStore } from "@/jobs/store";
import type { MediaAsset } from "@/media/types";
import { searchMedia } from "@/search/media-search";
import { mediaFieldsOf, mediaJobText, spokenByMedia } from "./media-search-fields";

const EMPTY = [] as const;

/** Search live project files using their captions and the descriptions of jobs that produced them. */
export function useProjectMediaSearch(assets: MediaAsset[], query: string, rank = true): MediaAsset[] {
	const searching = !!query.trim();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id, ["project"]);
	const scenes = useEditor((e) => searching ? e.scenes.getScenes() : EMPTY, ["scenes"]);
	const jobs = useJobsStore((s) => searching ? s.jobs : EMPTY);
	const points = usePoint((s) => searching ? s.jobs : EMPTY);
	const spoken = useMemo(() => spokenByMedia(scenes), [scenes]);
	const prompts = useMemo(() => {
		const result = mediaJobText(jobs, projectId);
		for (const point of points) {
			if (point.projectId && point.projectId !== projectId) continue;
			for (let i = 0; i < point.files.length; i++) result.set(resultMediaId(point.id, i), point.prompt);
		}
		return result;
	}, [jobs, points, projectId]);
	return useMemo(() => searching
		? searchMedia({ items: assets, query, rank, fieldsOf: (asset) => mediaFieldsOf(asset, spoken, (id) => prompts.get(id)) })
		: assets, [assets, query, rank, searching, spoken, prompts]);
}
