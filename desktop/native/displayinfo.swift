// Prints one JSON line about every display the Mac has now, and nothing else: what Electron's `screen` does not know —
// the extended dynamic range (EDR) headroom today and at most, the reference-mode headroom, the colour space's name,
// the maker / model / serial numbers (a display's stable identity across ports and reboots), the physical size, the
// rotation, the refresh rate, built-in or not, mirrored or not. Gaziyav's displays module (modules/displays.js) runs it
// on every connect / disconnect / change and once at launch; it ends by itself.
//   displayinfo            → [{ id, name, builtin, vendor, model, serial, mm: [w, h], rotation, hz, points: [x, y, w, h],
//                              pixels: [w, h], scale, edr, edrPotential, edrReference, p3, colorSpace, iccName, mirrorOf }]
import AppKit
import CoreGraphics
import Foundation

func number(_ screen: NSScreen) -> CGDirectDisplayID {
	(screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value ?? 0
}

var out: [[String: Any]] = []
for screen in NSScreen.screens {
	let id = number(screen)
	let mm = CGDisplayScreenSize(id)
	let mode = CGDisplayCopyDisplayMode(id)
	var hz = mode?.refreshRate ?? 0
	if hz == 0, #available(macOS 12.0, *) { hz = Double(screen.maximumFramesPerSecond) }
	var entry: [String: Any] = [
		"id": Int(id),
		"name": screen.localizedName,
		"builtin": CGDisplayIsBuiltin(id) != 0,
		"vendor": Int(CGDisplayVendorNumber(id)),
		"model": Int(CGDisplayModelNumber(id)),
		"serial": Int(CGDisplaySerialNumber(id)),
		"mm": [Double(mm.width), Double(mm.height)],
		"rotation": CGDisplayRotation(id),
		"hz": hz,
		"points": [screen.frame.origin.x, screen.frame.origin.y, screen.frame.size.width, screen.frame.size.height],
		"pixels": [Int(CGDisplayPixelsWide(id)), Int(CGDisplayPixelsHigh(id))],
		"modePixels": [mode?.pixelWidth ?? 0, mode?.pixelHeight ?? 0],
		"scale": screen.backingScaleFactor,
		"edr": screen.maximumExtendedDynamicRangeColorComponentValue,
		"edrPotential": screen.maximumPotentialExtendedDynamicRangeColorComponentValue,
		"p3": screen.canRepresent(.p3),
		"colorSpace": screen.colorSpace?.localizedName ?? "",
		"mirrorOf": Int(CGDisplayMirrorsDisplay(id)),
	]
	if #available(macOS 12.0, *) { entry["edrReference"] = screen.maximumReferenceExtendedDynamicRangeColorComponentValue }
	if let cs = screen.colorSpace?.cgColorSpace {
		entry["cgName"] = (cs.name as String?) ?? ""
		if let icc = cs.copyICCData() as Data? { entry["iccBytes"] = icc.count }
		entry["wide"] = cs.isWideGamutRGB
		if #available(macOS 11.0, *) { entry["hdrSpace"] = CGColorSpaceUsesITUR_2100TF(cs) }
	}
	out.append(entry)
}
let data = try JSONSerialization.data(withJSONObject: out, options: [])
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write("\n".data(using: .utf8)!)
