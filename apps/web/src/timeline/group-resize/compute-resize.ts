import {
	getClipTimeAtSourceTime,
	getRetimeCurveTable,
	getSourceSpanAtClipTime,
	getSourceTimeAtClipTime,
	getTimelineDurationForSourceSpan,
	trimRetimeForResize,
} from "@/retime";
import type { RetimeConfig } from "@/timeline/types";
import { resizeBeats } from "@/timeline/beats";
import {
	addMediaTime,
	clampMediaTime,
	maxMediaTime,
	type MediaTime,
	mediaTime,
	minMediaTime,
	roundFrameTicks,
	roundMediaTime,
	subMediaTime,
	TICKS_PER_SECOND,
	ZERO_MEDIA_TIME,
} from "@/wasm";
import type {
	ComputeGroupResizeArgs,
	GroupResizeMember,
	GroupResizeResult,
	GroupResizeUpdate,
	ResizeSide,
} from "./types";

/** «No floor» for a head that is pulled out with the magnet on (a day of ticks): the source limit stops it. */
const UNBOUNDED_LEFT = mediaTime({ ticks: -24 * 3600 * TICKS_PER_SECOND });

/**
 * Computes the multi-member feasible delta interval `[minDeltaTime, maxDeltaTime]`
 * honouring every member's minimum 1-frame duration, source handle bounds, and neighbor bounds (EDIT-16).
 */
export function getFeasibleGroupResizeDeltaRange({
	members,
	side,
	fps,
}: {
	members: readonly GroupResizeMember[];
	side: ResizeSide;
	fps: ComputeGroupResizeArgs["fps"];
}): { minDeltaTime: MediaTime; maxDeltaTime: MediaTime | null } {
	if (members.length === 0) {
		return { minDeltaTime: ZERO_MEDIA_TIME, maxDeltaTime: ZERO_MEDIA_TIME };
	}

	const minDuration = mediaTime({
		ticks: Math.round((TICKS_PER_SECOND * fps.denominator) / fps.numerator),
	});
	let minimumDeltaTime = getMinimumAllowedDeltaTime({
		member: members[0],
		side,
		minDuration,
	});
	let maximumDeltaTime = getMaximumAllowedDeltaTime({
		member: members[0],
		side,
		minDuration,
	});

	for (const member of members.slice(1)) {
		minimumDeltaTime = maxMediaTime({
			a: minimumDeltaTime,
			b: getMinimumAllowedDeltaTime({
				member,
				side,
				minDuration,
			}),
		});
		const memberMaximum = getMaximumAllowedDeltaTime({
			member,
			side,
			minDuration,
		});
		if (memberMaximum !== null) {
			maximumDeltaTime =
				maximumDeltaTime === null
					? memberMaximum
					: minMediaTime({ a: maximumDeltaTime, b: memberMaximum });
		}
	}

	// A clip already shorter than its floor (a frame) next to a clip: the neighbour wins — the edge may not grow into it.
	if (maximumDeltaTime !== null && minimumDeltaTime > maximumDeltaTime) {
		minimumDeltaTime = maximumDeltaTime;
	}

	return {
		minDeltaTime: minimumDeltaTime,
		maxDeltaTime: maximumDeltaTime,
	};
}

export function computeGroupResize({
	members,
	side,
	deltaTime,
	fps,
	exact = false,
}: ComputeGroupResizeArgs): GroupResizeResult {
	if (members.length === 0) {
		return { deltaTime: ZERO_MEDIA_TIME, updates: [] };
	}

	const { minDeltaTime: minimumDeltaTime, maxDeltaTime: maximumDeltaTime } =
		getFeasibleGroupResizeDeltaRange({
			members,
			side,
			fps,
		});

	const clampedDeltaTime =
		maximumDeltaTime === null
			? maxMediaTime({ a: minimumDeltaTime, b: deltaTime })
			: clampMediaTime({
					time: deltaTime,
					min: minimumDeltaTime,
					max: maximumDeltaTime,
				});

	// Snap the drag once, then derive every patch field from that single delta.
	// This keeps the invariant `trimStart + duration*rate + trimEnd ==
	// sourceDuration` exact: the same delta is added on one side of the element
	// and removed from the other, so the rounding cancels by construction.
	// Per-field rounding couldn't preserve this when `sourceDuration` isn't
	// frame-aligned.
	// The dragged edge lands on a frame (the first member's), not the delta: a
	// clip whose source length isn't a whole number of frames ends between
	// frames, and a frame-sized delta kept its edge there. An edge that snapped
	// to a clip edge or the playhead (`exact`) keeps that exact time instead, so
	// the clips touch.
	const anchor = members[0];
	const anchorEdge =
		side === "left"
			? anchor.startTime
			: addMediaTime({ a: anchor.startTime, b: anchor.duration });
	const snappedDeltaTime = exact
		? clampedDeltaTime
		: mediaTime({
				ticks:
					roundFrameTicks({ ticks: anchorEdge + clampedDeltaTime, fps }) -
					anchorEdge,
			});
	// Re-clamp after rounding. Bounds derived from other elements are
	// frame-aligned, so this is normally a no-op; at the source-extent limit
	// the bound may not be frame-aligned, and honouring the bound takes
	// precedence over frame alignment (you can't extend past real content).
	const finalDeltaTime =
		maximumDeltaTime === null
			? maxMediaTime({ a: minimumDeltaTime, b: snappedDeltaTime })
			: clampMediaTime({
					time: snappedDeltaTime,
					min: minimumDeltaTime,
					max: maximumDeltaTime,
				});

	return {
		deltaTime: Object.is(finalDeltaTime, -0) ? ZERO_MEDIA_TIME : finalDeltaTime,
		limited: clampedDeltaTime !== deltaTime,
		updates: members.map((member) =>
			buildResizeUpdate({
				member,
				side,
				deltaTime: finalDeltaTime,
			}),
		),
	};
}

/** Resize patch extended with the retained speed-ramp curve when trimming a curved clip (EDIT-05). */
export type SpeedRampResizePatch = GroupResizeUpdate["patch"] & {
	retime?: RetimeConfig;
};

function buildResizeUpdate({
	member,
	side,
	deltaTime,
}: {
	member: GroupResizeMember;
	side: ResizeSide;
	deltaTime: MediaTime;
}): GroupResizeUpdate {
	const newDuration =
		side === "left"
			? subMediaTime({ a: member.duration, b: deltaTime })
			: addMediaTime({ a: member.duration, b: deltaTime });
	// Marks cut off by the trim go; on the left edge the rest slide with the picture.
	const beatPatch = member.beats?.length
		? {
				beats:
					resizeBeats({
						beats: member.beats,
						side,
						clipDelta: deltaTime,
						newDuration,
					}) ?? [],
			}
		: {};

	const curveTable = getRetimeCurveTable(member.retime);
	if (curveTable && member.retime && member.duration > 0) {
		if (deltaTime === 0) {
			return {
				trackId: member.trackId,
				elementId: member.elementId,
				patch: {
					trimStart: member.trimStart,
					trimEnd: member.trimEnd,
					startTime: member.startTime,
					duration: member.duration,
					...beatPatch,
				},
			};
		}

		// Trimming a speed-ramped clip retains an exact source interval resolved against the
		// original full curve and slices/extends the curve once so frames stay locked to cuts (EDIT-05).
		const nextRetime = trimRetimeForResize({
			retime: member.retime,
			duration: member.duration,
			side,
			deltaTime,
		});
		const retimePatch = nextRetime ? { retime: nextRetime } : {};

		if (side === "left") {
			let nextTrimStart: MediaTime;
			if (deltaTime > 0) {
				const cutSourceSpan = roundMediaTime({
					time: getSourceSpanAtClipTime({
						clipTime: deltaTime,
						retime: member.retime,
						duration: member.duration,
					}),
				});
				nextTrimStart = maxMediaTime({
					a: ZERO_MEDIA_TIME,
					b: addMediaTime({ a: member.trimStart, b: cutSourceSpan }),
				});
			} else {
				const addedSourceSpan = roundMediaTime({
					time: -getSourceTimeAtClipTime({
						clipTime: deltaTime,
						retime: member.retime,
						duration: member.duration,
					}),
				});
				nextTrimStart = maxMediaTime({
					a: ZERO_MEDIA_TIME,
					b: subMediaTime({ a: member.trimStart, b: addedSourceSpan }),
				});
			}

			const patch: SpeedRampResizePatch = {
				trimStart: nextTrimStart,
				trimEnd: member.trimEnd,
				startTime: addMediaTime({ a: member.startTime, b: deltaTime }),
				duration: newDuration,
				...retimePatch,
				...beatPatch,
			};
			return {
				trackId: member.trackId,
				elementId: member.elementId,
				patch,
			};
		}

		const totalSourceSpan = roundMediaTime({
			time: getSourceSpanAtClipTime({
				clipTime: member.duration,
				retime: member.retime,
				duration: member.duration,
			}),
		});
		let nextTrimEnd: MediaTime;
		if (deltaTime < 0) {
			const keptSourceSpan = roundMediaTime({
				time: getSourceSpanAtClipTime({
					clipTime: newDuration,
					retime: member.retime,
					duration: member.duration,
				}),
			});
			const trimmedTailSource = maxMediaTime({
				a: ZERO_MEDIA_TIME,
				b: subMediaTime({ a: totalSourceSpan, b: keptSourceSpan }),
			});
			nextTrimEnd = maxMediaTime({
				a: ZERO_MEDIA_TIME,
				b: addMediaTime({ a: member.trimEnd, b: trimmedTailSource }),
			});
		} else {
			const extendedTotalSource = roundMediaTime({
				time: getSourceSpanAtClipTime({
					clipTime: newDuration,
					retime: member.retime,
					duration: member.duration,
				}),
			});
			const addedTailSource = maxMediaTime({
				a: ZERO_MEDIA_TIME,
				b: subMediaTime({ a: extendedTotalSource, b: totalSourceSpan }),
			});
			nextTrimEnd = maxMediaTime({
				a: ZERO_MEDIA_TIME,
				b: subMediaTime({ a: member.trimEnd, b: addedTailSource }),
			});
		}

		const patch: SpeedRampResizePatch = {
			trimStart: member.trimStart,
			trimEnd: nextTrimEnd,
			startTime: member.startTime,
			duration: newDuration,
			...retimePatch,
			...beatPatch,
		};
		return {
			trackId: member.trackId,
			elementId: member.elementId,
			patch,
		};
	}

	const sourceDelta = getSourceDeltaForClipDelta({
		member,
		clipDelta: deltaTime,
	});

	if (side === "left") {
		return {
			trackId: member.trackId,
			elementId: member.elementId,
			patch: {
				trimStart: maxMediaTime({
					a: ZERO_MEDIA_TIME,
					b: addMediaTime({ a: member.trimStart, b: sourceDelta }),
				}),
				trimEnd: member.trimEnd,
				startTime: addMediaTime({ a: member.startTime, b: deltaTime }),
				duration: newDuration,
				...beatPatch,
			},
		};
	}

	return {
		trackId: member.trackId,
		elementId: member.elementId,
		patch: {
			trimStart: member.trimStart,
			trimEnd: maxMediaTime({
				a: ZERO_MEDIA_TIME,
				b: subMediaTime({ a: member.trimEnd, b: sourceDelta }),
			}),
			startTime: member.startTime,
			duration: newDuration,
			...beatPatch,
		},
	};
}

function getMinimumAllowedDeltaTime({
	member,
	side,
	minDuration,
}: {
	member: GroupResizeMember;
	side: ResizeSide;
	minDuration: MediaTime;
}): MediaTime {
	if (side === "right") {
		return subMediaTime({ a: minDuration, b: member.duration });
	}

	const leftNeighborFloor = member.leftUnbounded
		? UNBOUNDED_LEFT
		: member.leftNeighborBound !== null
			? subMediaTime({ a: member.leftNeighborBound, b: member.startTime })
			: subMediaTime({ a: ZERO_MEDIA_TIME, b: member.startTime });
	if (member.sourceDuration == null) {
		return leftNeighborFloor;
	}

	const curveTable = getRetimeCurveTable(member.retime);
	if (curveTable && member.duration > 0) {
		const maxExtTicks = Math.floor(member.trimStart / curveTable.speedStart);
		const sourceFloor = mediaTime({ ticks: -Math.max(0, maxExtTicks) });
		return maxMediaTime({
			a: leftNeighborFloor,
			b: sourceFloor,
		});
	}

	const maximumSourceExtension = subMediaTime({
		a: getDurationForVisibleSourceSpan({
			member,
			sourceSpan: addMediaTime({
				a: getVisibleSourceSpanForDuration({
					member,
					duration: member.duration,
				}),
				b: member.trimStart,
			}),
		}),
		b: member.duration,
	});
	return maxMediaTime({
		a: leftNeighborFloor,
		b: subMediaTime({ a: ZERO_MEDIA_TIME, b: maximumSourceExtension }),
	});
}

function getMaximumAllowedDeltaTime({
	member,
	side,
	minDuration,
}: {
	member: GroupResizeMember;
	side: ResizeSide;
	minDuration: MediaTime;
}): MediaTime | null {
	if (side === "left") {
		return subMediaTime({ a: member.duration, b: minDuration });
	}

	const rightNeighborCeiling =
		member.rightNeighborBound === null
			? null
			: subMediaTime({
					a: member.rightNeighborBound,
					b: addMediaTime({ a: member.startTime, b: member.duration }),
				});
	if (member.sourceDuration == null) {
		return rightNeighborCeiling;
	}

	const maximumVisibleSourceSpan = maxMediaTime({
		a: ZERO_MEDIA_TIME,
		b: subMediaTime({
			a: getSourceDuration({ member }),
			b: member.trimStart,
		}),
	});
	const curveTable = getRetimeCurveTable(member.retime);
	let sourceDurationCeiling: MediaTime;
	if (curveTable && member.duration > 0) {
		const visibleSourceSpan = getVisibleSourceSpanForDuration({
			member,
			duration: member.duration,
		});
		const remainingTailSource = subMediaTime({
			a: maximumVisibleSourceSpan,
			b: visibleSourceSpan,
		});
		if (remainingTailSource >= 0) {
			sourceDurationCeiling = mediaTime({
				ticks: Math.floor(remainingTailSource / curveTable.speedEnd),
			});
		} else {
			const allowedDuration = roundMediaTime({
				time: getClipTimeAtSourceTime({
					sourceTime: maximumVisibleSourceSpan,
					retime: member.retime,
					duration: member.duration,
				}),
			});
			sourceDurationCeiling = subMediaTime({
				a: allowedDuration,
				b: member.duration,
			});
		}
	} else {
		const maximumDuration = getDurationForVisibleSourceSpan({
			member,
			sourceSpan: maximumVisibleSourceSpan,
		});
		sourceDurationCeiling = subMediaTime({
			a: maximumDuration,
			b: member.duration,
		});
	}
	return rightNeighborCeiling === null
		? sourceDurationCeiling
		: minMediaTime({ a: rightNeighborCeiling, b: sourceDurationCeiling });
}

function getSourceDeltaForClipDelta({
	member,
	clipDelta,
}: {
	member: GroupResizeMember;
	clipDelta: MediaTime;
}): MediaTime {
	if (!member.retime) {
		return clipDelta;
	}

	const sourceDelta =
		clipDelta >= 0
			? getSourceSpanAtClipTime({
					clipTime: clipDelta,
					retime: member.retime,
				})
			: -getSourceSpanAtClipTime({
					clipTime: Math.abs(clipDelta),
					retime: member.retime,
				});
	return roundMediaTime({ time: sourceDelta });
}

function getVisibleSourceSpanForDuration({
	member,
	duration,
}: {
	member: GroupResizeMember;
	duration: MediaTime;
}): MediaTime {
	if (!member.retime) {
		return duration;
	}

	return roundMediaTime({
		time: getSourceSpanAtClipTime({
			clipTime: duration,
			retime: member.retime,
			duration,
		}),
	});
}

function getDurationForVisibleSourceSpan({
	member,
	sourceSpan,
}: {
	member: GroupResizeMember;
	sourceSpan: MediaTime;
}): MediaTime {
	if (!member.retime) {
		return sourceSpan;
	}

	return roundMediaTime({
		time: getTimelineDurationForSourceSpan({
			sourceSpan,
			retime: member.retime,
		}),
	});
}

function getSourceDuration({ member }: { member: GroupResizeMember }): MediaTime {
	if (member.sourceDuration != null) {
		return member.sourceDuration;
	}

	return addMediaTime({
		a: addMediaTime({
			a: member.trimStart,
			b: getVisibleSourceSpanForDuration({
			member,
			duration: member.duration,
			}),
		}),
		b: member.trimEnd,
	});
}
