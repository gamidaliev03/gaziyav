// The web entry imports these during its static build.
import type { Metadata, Viewport } from "next";

export const MOBILE_VIEWPORT: Viewport = {
	width: "device-width",
	initialScale: 1,
	viewportFit: "cover",
	interactiveWidget: "resizes-content",
	themeColor: "#0b0a09",
};

export const MOBILE_METADATA: Metadata = {
	appleWebApp: { capable: true, title: "Gaziyav", statusBarStyle: "black-translucent" },
	icons: { apple: [{ url: "../icons/apple-touch-icon.png", sizes: "180x180" }] },
	other: { "mobile-web-app-capable": "yes" },
};
