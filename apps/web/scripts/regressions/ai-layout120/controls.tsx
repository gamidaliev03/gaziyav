// Test controls only. Production form, draft stores, jobs and media remain real.
import { useDraft, useGenerateStore } from "@/generate/run";
import { usePoint } from "@/cloud/client";
import { EditorCore } from "@/core";
import type { VideoMode, VideoOptions } from "@/fal/video";
import type { AttachedItem } from "@/cloud/components/attachment-roles";

export function LayoutControls() {
	const [prompt, setPrompt] = useDraft("video.prompt", "");
	const [attachments, setAttachments] = useDraft<AttachedItem[]>(
		"ws.video.attachments",
		[],
	);
	const [options, setOptions] = useDraft<VideoOptions>("video.options", {});
	const [voiceText, setVoiceText] = useDraft("voice.text", "");
	const projectId = () =>
		EditorCore.getInstance().project.getActive().metadata.id;
	(window as any).__layout = {
		setPrompt,
		setAttachments,
		setOptions,
		setVoiceText,
		seedPicture: () =>
			setAttachments([
				{
					uid: "layout-120-picture",
					source: { from: "media", id: "qa-asset-poster" },
					roleId: "image",
					status: "ready",
				},
			]),
		setMode: (mode: VideoMode) => usePoint.getState().setVideo({ mode }),
		voiceTake: () =>
			useGenerateStore.setState({
				results: [
					{
						id: "layout-120-saved.wav",
						kind: "voice",
						name: "Saved voice / Готовая озвучка.wav",
						projectId: projectId(),
					},
				],
			}),
		voiceRun: (stage: string | null) =>
			useGenerateStore.setState({
				running: stage
					? {
							voice: {
								stage,
								progress: 0,
								cancel: () => {
									(window as any).__layoutCancelCount =
										((window as any).__layoutCancelCount || 0) + 1;
									useGenerateStore.setState({ running: {} });
								},
							},
						}
					: {},
			}),
		videoJob: (state: "running" | "failed") =>
			usePoint.setState({
				jobs: [
					{
						id: "layout-120-video-job",
						backend: "wavespeed",
						kind: "video",
						projectId: projectId(),
						model:
							document
								.querySelector("[data-video-model-now]")
								?.getAttribute("data-video-model-now") || "",
						prompt,
						input: {
							kind: "video",
							backend: "wavespeed",
							prompt,
							model:
								document
									.querySelector("[data-video-model-now]")
									?.getAttribute("data-video-model-now") || "",
						},
						cost: 0.04,
						state,
						progress: state === "running" ? 23 : 0,
						error:
							state === "failed"
								? "Controlled layout test: generation could not finish."
								: null,
						files: [],
						at: 0,
					},
				],
			}),
		state: () => ({
			prompt,
			attachments,
			options,
			voiceText,
			video: usePoint.getState().video,
			jobs: usePoint.getState().jobs,
			voiceRunning: !!useGenerateStore.getState().running.voice,
			voiceResults: useGenerateStore.getState().results,
			model: document
				.querySelector("[data-video-model-now]")
				?.getAttribute("data-video-model-now"),
			price: document.querySelector("[data-point-generate]")?.textContent,
		}),
	};
	return null;
}
