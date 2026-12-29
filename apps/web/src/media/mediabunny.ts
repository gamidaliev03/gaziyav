import {
	Input,
	ALL_FORMATS,
	VideoSampleSink,
	type VideoCodec,
} from "mediabunny";
import { createTimelineAudioBuffer } from "@/media/audio";
import type { SceneTracks } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { decodesInHardware } from "@/services/video-cache/decoder-config";
import { fileSource } from "./file-source";
import { readableUntil } from "./readable-until";
import { renderThumbnailDataUrl } from "./thumbnail";
import { checkTimelineWavAbort, encodeTimelineWav16 } from "./timeline-wav";

export type VideoFileData = {
	duration: number;
	width: number;
	height: number;
	fps: number;
	hasAudio: boolean;
	codec: VideoCodec | null;
	canDecode: boolean;
	thumbnailUrl: string | null;
	/** Seconds of picture that can really be read when the file is cut off (null: complete). */
	readableUntil: number | null;
	/** Decoded on the graphics chip (false: in software), null when unknown. */
	hardwareDecode: boolean | null;
	transparent: boolean;
};

/** The file has no picture at all (e.g. an .mp4 with sound only). */
export class NoVideoTrackError extends Error {
	constructor(readonly hasAudio: boolean) {
		super("No video track found in the file");
	}
}

export type AudioFileData = {
	duration: number;
	canDecode: boolean;
	readableUntil: number | null;
};

export async function readAudioFile({ file }: { file: File }): Promise<AudioFileData> {
	const input = new Input({ source: fileSource(file), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryAudioTrack();
		if (!track) throw new Error("No sound found in the file");
		const canDecode = await track.canDecode();
		return {
			duration: await input.computeDuration(),
			canDecode,
			readableUntil: canDecode ? await readableUntil(track) : null,
		};
	} finally {
		input.dispose();
	}
}

/** Whether this file's picture can be decoded here — so the export can render from it — reading only its header. */
export async function canDecodeVideoFile(file: File): Promise<boolean> {
	const input = new Input({ source: fileSource(file), formats: ALL_FORMATS });
	try {
		const track = await input.getPrimaryVideoTrack();
		return !!track && (await track.canDecode());
	} catch {
		return false;
	} finally {
		input.dispose();
	}
}

export async function readVideoFile({
	file,
}: {
	file: File;
}): Promise<VideoFileData> {
	const input = new Input({
		source: fileSource(file),
		formats: ALL_FORMATS,
	});

	try {
		const duration = await input.computeDuration();
		const videoTrack = await input.getPrimaryVideoTrack();

		if (!videoTrack) {
			throw new NoVideoTrackError((await input.getPrimaryAudioTrack()) !== null);
		}

		const canDecode = await videoTrack.canDecode();
		const packetStats = await videoTrack.computePacketStats(100);
		const audioTrack = await input.getPrimaryAudioTrack();

		let thumbnailUrl: string | null = null;
		if (canDecode) {
			const sink = new VideoSampleSink(videoTrack);
			const frame = await sink.getSample(1);
			if (frame) {
				try {
					thumbnailUrl = renderThumbnailDataUrl({
						width: videoTrack.displayWidth,
						height: videoTrack.displayHeight,
						draw: ({ context, width, height }) => {
							frame.draw(context, 0, 0, width, height);
						},
					});
				} finally {
					frame.close();
				}
			}
		}

		return {
			duration,
			width: videoTrack.displayWidth,
			height: videoTrack.displayHeight,
			fps: packetStats.averagePacketRate,
			hasAudio: audioTrack !== null,
			codec: videoTrack.codec,
			canDecode,
			thumbnailUrl,
			readableUntil: canDecode ? await readableUntil(videoTrack) : null,
			hardwareDecode: canDecode ? await decodesInHardware(videoTrack) : null,
			transparent: await videoTrack.canBeTransparent().catch(() => false),
		};
	} finally {
		input.dispose();
	}
}

const SAMPLE_RATE = 44100;
const NUM_CHANNELS = 2;
const EMPTY_TIMELINE_SILENT_DURATION_SECONDS = 0.1;
const MIN_SILENT_DURATION_SECONDS = 0.001;

export const extractTimelineAudio = async ({
	tracks,
	mediaAssets,
	totalDuration,
	onProgress,
	signal,
}: {
	tracks: SceneTracks;
	mediaAssets: MediaAsset[];
	totalDuration: number;
	onProgress?: (progress: number) => void;
	signal?: AbortSignal;
}): Promise<Blob> => {
	checkTimelineWavAbort(signal);
	if (totalDuration === 0) {
		// Preserve the legacy empty-timeline stereo WAV length.
		return encodeTimelineWav16({ silentFrames: (SAMPLE_RATE * EMPTY_TIMELINE_SILENT_DURATION_SECONDS) / NUM_CHANNELS, signal });
	}

	onProgress?.(10);
	const audioBuffer = await createTimelineAudioBuffer({ tracks, mediaAssets, duration: totalDuration, sampleRate: SAMPLE_RATE, signal });
	checkTimelineWavAbort(signal);
	if (!audioBuffer) {
		const silentDurationSeconds = Math.max(MIN_SILENT_DURATION_SECONDS, totalDuration / TICKS_PER_SECOND);
		return encodeTimelineWav16({ silentFrames: Math.ceil(silentDurationSeconds * SAMPLE_RATE), signal });
	}

	onProgress?.(90);
	const wav = await encodeTimelineWav16({ audioBuffer, signal });
	onProgress?.(100);
	return wav;
};
