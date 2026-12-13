"use client";

import type { ReactNode } from "react";
import { DEMO } from "@/demo/flag";
import { useDeviceClass } from "../device-class";
import { PhoneEditor } from "./phone-editor";

/** Only the web build wires this into its editor page. */
export function DeviceSwitch({ desktop, projectMenu }: { desktop: ReactNode; projectMenu: ReactNode }) {
	const device = useDeviceClass();
	if (!DEMO || device === "desktop") return <>{desktop}</>;
	return <PhoneEditor tablet={device === "tablet"} projectMenu={projectMenu} />;
}
