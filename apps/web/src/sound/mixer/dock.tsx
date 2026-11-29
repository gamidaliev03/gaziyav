"use client";

// The mixer's place beside the level meter (timeline/components/level-meter.tsx mounts it). Since 27.11 it holds the
// Mixer window (sound/console/host.tsx), a floating window over the editor; the docked strip view is retired.
import { ConsoleHost } from "../console/host";

export const MixerDock = (_props: { headerHeight: number }) => <ConsoleHost />;
