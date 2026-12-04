// Cursor/Tap Overlay Post-Processor
// Composites a virtual cursor (macOS) or tap indicators (iOS) onto a raw
// recording, using the action script to reconstruct positions and timing.
//
// Compile (with recording-models.swift):
//   swiftc scripts/recording-models.swift scripts/cursor-overlay.swift \
//         -o .build/recording/cursor-overlay -O
//
// Usage:
//   cursor-overlay <raw.mp4> <action-script.json> <output.mp4> [--cursor <cursor.png>]
//
// Platform is auto-detected from the action script's "platform" field.
// - macOS: draws cursor sprite with directional motion blur trail
// - iOS: draws expanding tap circle indicators at touch points

import AVFoundation
import AppKit
import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers

// MARK: - Motion Profile

enum MotionProfileName: String {
    case classic
    case showcase
}

/// One opinionated profile keeps future recordings consistent without asking
/// every script author to tune animation primitives. Values are expressed in
/// logical pixels/seconds and scale with the source recording automatically.
struct CursorMotionProfile {
    let cursorSizeLogical: Int
    /// When > 0, cursor height is this fraction of the canvas logical width
    /// (clamped to 40–88 logical px). Presentation-scale cursors are the norm
    /// in polished recorders (Recordly ships 2.5–3× native size).
    let cursorHeightFraction: Double
    let cursorOpacity: Double
    let cursorBlurMaxLength: Double
    let cursorBlurSamples: Int
    let cursorPressScale: Double
    let cursorOvershootScale: Double
    let cursorPressDuration: TimeInterval
    let cursorReboundDuration: TimeInterval
    let cursorSettleDuration: TimeInterval
    let fadeCursorWhenIdle: Bool
    let rippleMaxRadius: Double
    /// When > 0, ripple max radius = cursor height × this factor instead of
    /// the fixed rippleMaxRadius.
    let rippleRadiusFactor: Double
    let rippleDuration: TimeInterval
    /// Ripple begins this long after mouse-down, blooming as the press rebounds.
    let rippleDelay: TimeInterval
    let loupeRadiusLogical: Double
    let loupeMagnification: Double
    let loupePeak: Double
    let loupeLeadDuration: TimeInterval
    let loupeHoldDuration: TimeInterval
    let loupeExitDuration: TimeInterval
    let loupeFeatherFraction: Double
    let loupeShadowAlpha: Double
    let loupeShadowBlur: Double
    let loupeBorderWidth: Double
    // Auto camera zoom (replaces the loupe): full-frame zoom regions derived
    // from click clusters, tracking the cursor with a safe-zone camera.
    let zoomScale: Double
    /// Upper bound for dynamic (element-fitted) zoom depth.
    let zoomMaxScale: Double
    /// A fitted zoom must reach at least this depth to lock onto the element;
    /// below it the element is too large to fully frame and the default
    /// cursor-follow zoom applies instead.
    let zoomLockThreshold: Double
    let zoomInDuration: TimeInterval
    let zoomOutDuration: TimeInterval
    let zoomClusterGap: TimeInterval
    /// Extended cluster gap for events that stay in the same screen region —
    /// a demo dwelling on one element (popover, transcript) holds its zoom
    /// instead of pumping out and back in.
    let zoomStickyGap: TimeInterval
    let zoomClusterPad: TimeInterval
    let zoomSafeZoneInset: Double
    let zoomFocusResponse: Double
    // Seamless loop: freeze the interaction this long before the end and fly
    // the cursor back to its opening position so frame N matches frame 0.
    let loopFreezeDuration: TimeInterval
    let loopSettleDuration: TimeInterval

    static let showcase = CursorMotionProfile(
        cursorSizeLogical: 32,
        cursorHeightFraction: 0.042,
        cursorOpacity: 1.0,
        cursorBlurMaxLength: 12,
        cursorBlurSamples: 5,
        cursorPressScale: 0.88,
        cursorOvershootScale: 1.03,
        cursorPressDuration: 0.09,
        cursorReboundDuration: 0.11,
        cursorSettleDuration: 0.15,
        fadeCursorWhenIdle: false,
        rippleMaxRadius: 22,
        rippleRadiusFactor: 1.30,
        rippleDuration: 0.60,
        rippleDelay: 0.175,
        loupeRadiusLogical: 116,
        loupeMagnification: 1.65,
        loupePeak: 1.32,
        loupeLeadDuration: 0.58,
        loupeHoldDuration: 0.36,
        loupeExitDuration: 0.68,
        loupeFeatherFraction: 0.10,
        loupeShadowAlpha: 0.26,
        loupeShadowBlur: 16,
        loupeBorderWidth: 1.5,
        zoomScale: 1.5,
        zoomMaxScale: 2.05,
        zoomLockThreshold: 1.45,
        zoomInDuration: 0.9,
        zoomOutDuration: 0.85,
        zoomClusterGap: 2.5,
        zoomStickyGap: 4.5,
        zoomClusterPad: 0.5,
        zoomSafeZoneInset: 0.25,
        zoomFocusResponse: 4.5,
        loopFreezeDuration: 0.67,
        loopSettleDuration: 0.12
    )

    static let classic = CursorMotionProfile(
        cursorSizeLogical: 24,
        cursorHeightFraction: 0,
        cursorOpacity: 1,
        cursorBlurMaxLength: 40,
        cursorBlurSamples: 8,
        cursorPressScale: 1,
        cursorOvershootScale: 1,
        cursorPressDuration: 0.01,
        cursorReboundDuration: 0.01,
        cursorSettleDuration: 0.01,
        fadeCursorWhenIdle: true,
        rippleMaxRadius: 20,
        rippleRadiusFactor: 0,
        rippleDuration: 0.45,
        rippleDelay: 0,
        loupeRadiusLogical: 150,
        loupeMagnification: 2,
        loupePeak: 1.5,
        loupeLeadDuration: 0.8,
        loupeHoldDuration: 0.8,
        loupeExitDuration: 0.8,
        loupeFeatherFraction: 0,
        loupeShadowAlpha: 0.5,
        loupeShadowBlur: 20,
        loupeBorderWidth: 3,
        zoomScale: 1.5,
        zoomMaxScale: 2.05,
        zoomLockThreshold: 1.45,
        zoomInDuration: 0.8,
        zoomOutDuration: 0.8,
        zoomClusterGap: 2.5,
        zoomStickyGap: 4.5,
        zoomClusterPad: 0.5,
        zoomSafeZoneInset: 0.25,
        zoomFocusResponse: 4.5,
        loopFreezeDuration: 0,
        loopSettleDuration: 0
    )

    static func named(_ name: MotionProfileName) -> CursorMotionProfile {
        switch name {
        case .classic: return .classic
        case .showcase: return .showcase
        }
    }
}

// MARK: - Cursor Sprite Loader

func loadCursorSprite(path: String?) -> CGImage? {
    guard let path = path else { return nil }
    let url = URL(fileURLWithPath: path) as CFURL
    guard let source = CGImageSourceCreateWithURL(url, nil),
          CGImageSourceGetCount(source) > 0 else {
        print("WARNING: Cannot load cursor sprite from \(path)")
        return nil
    }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
}

func loadBackgroundImage(path: String?) -> CGImage? {
    guard let path = path else { return nil }
    let url = URL(fileURLWithPath: path) as CFURL
    guard let source = CGImageSourceCreateWithURL(url, nil),
          CGImageSourceGetCount(source) > 0 else {
        print("WARNING: Cannot load background from \(path)")
        return nil
    }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
}

/// Aspect-fill the canvas with a wallpaper (center crop).
func drawBackgroundFill(ctx: CGContext, image: CGImage, canvasW: Int, canvasH: Int) {
    let iw = Double(image.width)
    let ih = Double(image.height)
    let cw = Double(canvasW)
    let ch = Double(canvasH)
    let fillScale = max(cw / iw, ch / ih)
    let drawW = iw * fillScale
    let drawH = ih * fillScale
    let drawX = (cw - drawW) / 2.0
    let drawY = (ch - drawH) / 2.0
    ctx.draw(image, in: CGRect(x: drawX, y: drawY, width: drawW, height: drawH))
}

func loadTouchCursorSprite(scale: Int) -> CGImage? {
    let scriptDir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
    let candidates = [
        scriptDir.appendingPathComponent("../scripts/assets/touch-cursor@2x.png").path,
        scriptDir.appendingPathComponent("assets/touch-cursor@2x.png").path,
    ]
    for path in candidates {
        let resolved = (path as NSString).standardizingPath
        let url = URL(fileURLWithPath: resolved) as CFURL
        if let source = CGImageSourceCreateWithURL(url, nil),
           CGImageSourceGetCount(source) > 0,
           let img = CGImageSourceCreateImageAtIndex(source, 0, nil) {
            return img
        }
    }
    return nil
}

func generateDefaultCursor(size: Int = 48) -> CGImage? {
    let w = size, h = size
    let cs = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(data: nil, width: w, height: h,
                              bitsPerComponent: 8, bytesPerRow: w * 4,
                              space: cs,
                              bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return nil }

    ctx.clear(CGRect(x: 0, y: 0, width: w, height: h))

    // Arrow cursor shape (standard macOS pointer proportions)
    let s = CGFloat(size) / 48.0
    ctx.saveGState()
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: 1, y: -1)

    let arrowPath = CGMutablePath()
    arrowPath.move(to: CGPoint(x: 4 * s, y: 2 * s))
    arrowPath.addLine(to: CGPoint(x: 4 * s, y: 34 * s))
    arrowPath.addLine(to: CGPoint(x: 12 * s, y: 26 * s))
    arrowPath.addLine(to: CGPoint(x: 20 * s, y: 38 * s))
    arrowPath.addLine(to: CGPoint(x: 24 * s, y: 36 * s))
    arrowPath.addLine(to: CGPoint(x: 16 * s, y: 24 * s))
    arrowPath.addLine(to: CGPoint(x: 26 * s, y: 24 * s))
    arrowPath.closeSubpath()

    ctx.setFillColor(CGColor(gray: 0, alpha: 0.15))
    ctx.setShadow(offset: CGSize(width: 1 * s, height: 1 * s), blur: 3 * s)
    ctx.addPath(arrowPath)
    ctx.fillPath()
    ctx.setShadow(offset: .zero, blur: 0)

    ctx.setStrokeColor(CGColor(gray: 0, alpha: 1.0))
    ctx.setLineWidth(2.0 * s)
    ctx.addPath(arrowPath)
    ctx.strokePath()

    ctx.setFillColor(CGColor(gray: 1, alpha: 1.0))
    ctx.addPath(arrowPath)
    ctx.fillPath()

    ctx.restoreGState()
    return ctx.makeImage()
}

// MARK: - System Cursor Sprite Set
//
// Sprites come straight from macOS — NSCursor's high-resolution reps for the
// arrow/I-beam/resize cursors, and the HIServices vector cursor PDFs for the
// hand cursors (whose NSCursor reps top out at 64px). No third-party assets:
// the rendered pointer is byte-for-byte the OS artwork, at presentation scale,
// with true hotspots.

struct CursorSprite {
    let image: CGImage
    /// Normalized hotspot in top-down sprite space (0–1).
    let anchorX: Double
    let anchorY: Double
}

private let hiServicesCursorRoot =
    "/System/Library/Frameworks/ApplicationServices.framework/Versions/A/Frameworks/HIServices.framework/Versions/A/Resources/cursors"

/// Prefer the current-design (macos27) resource dir when present.
private func systemCursorResourceDir(_ name: String) -> String? {
    let modern = "\(hiServicesCursorRoot)/macos27/\(name)"
    if FileManager.default.fileExists(atPath: "\(modern)/cursor.pdf") { return modern }
    let legacy = "\(hiServicesCursorRoot)/\(name)"
    if FileManager.default.fileExists(atPath: "\(legacy)/cursor.pdf") { return legacy }
    return nil
}

private func systemCursorHotspot(_ dir: String) -> CGPoint? {
    guard let data = FileManager.default.contents(atPath: "\(dir)/info.plist"),
          let plist = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String: Any] else {
        return nil
    }
    let hotx = (plist["hotx"] as? Double) ?? (plist["hotx"] as? Int).map(Double.init)
    let hoty = (plist["hoty"] as? Double) ?? (plist["hoty"] as? Int).map(Double.init)
    guard let x = hotx, let y = hoty else { return nil }
    return CGPoint(x: x, y: y)
}

/// Crop transparent padding and re-derive the hotspot anchor. CGImage pixel
/// data is scanned top-down, matching the top-down anchor convention.
private func trimSpriteToAlpha(_ image: CGImage, anchorPx: CGPoint) -> CursorSprite? {
    let w = image.width, h = image.height
    guard w > 0, h > 0,
          let ctx = CGContext(data: nil, width: w, height: h,
                              bitsPerComponent: 8, bytesPerRow: w * 4,
                              space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let _ = { ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h)); return ctx.data }() else {
        return nil
    }
    let px = ctx.data!.bindMemory(to: UInt8.self, capacity: w * h * 4)
    var minX = w, minY = h, maxX = -1, maxY = -1
    for row in 0..<h {
        for col in 0..<w {
            if px[(row * w + col) * 4 + 3] > 2 {
                if col < minX { minX = col }
                if col > maxX { maxX = col }
                if row < minY { minY = row }
                if row > maxY { maxY = row }
            }
        }
    }
    guard maxX >= minX, maxY >= minY else { return nil }
    let cropRect = CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
    guard let cropped = image.cropping(to: cropRect) else { return nil }
    let cw = Double(cropRect.width), ch = Double(cropRect.height)
    return CursorSprite(
        image: cropped,
        anchorX: min(max((Double(anchorPx.x) - Double(minX)) / cw, 0), 1),
        anchorY: min(max((Double(anchorPx.y) - Double(minY)) / ch, 0), 1))
}

/// Rasterize one cursor image at `pxPerPt`, optionally adding the standard
/// macOS pointer shadow (the vector PDFs ship without one; WindowServer adds
/// it at composite time, so we do the same).
private func renderCursorSprite(
    image: NSImage, hotspotPt: CGPoint, pxPerPt: Double, drawShadow: Bool
) -> CursorSprite? {
    let sizePt = image.size
    guard sizePt.width > 1, sizePt.height > 1, pxPerPt.isFinite, pxPerPt > 0 else { return nil }
    let pad = ceil((drawShadow ? 8.0 : 2.0) * pxPerPt)
    let drawW = Double(sizePt.width) * pxPerPt
    let drawH = Double(sizePt.height) * pxPerPt
    let canvasW = Int(ceil(drawW + pad * 2))
    let canvasH = Int(ceil(drawH + pad * 2))
    guard let ctx = CGContext(data: nil, width: canvasW, height: canvasH,
                              bitsPerComponent: 8, bytesPerRow: 0,
                              space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    ctx.interpolationQuality = .high
    if drawShadow {
        ctx.setShadow(offset: CGSize(width: 0, height: -2.0 * pxPerPt),
                      blur: 3.0 * pxPerPt,
                      color: CGColor(gray: 0, alpha: 0.32))
    }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
    image.draw(in: NSRect(x: pad, y: pad, width: drawW, height: drawH),
               from: .zero, operation: .sourceOver, fraction: 1.0)
    NSGraphicsContext.restoreGraphicsState()
    guard let rendered = ctx.makeImage() else { return nil }
    let anchorPx = CGPoint(
        x: pad + Double(hotspotPt.x) * pxPerPt,
        y: pad + Double(hotspotPt.y) * pxPerPt)
    return trimSpriteToAlpha(rendered, anchorPx: anchorPx)
}

/// Build the sprite set at a given cursor height (encoded px, arrow-visible
/// height). Relative sizes between cursor types stay native because every
/// sprite shares one px-per-point scale.
func buildSystemCursorSprites(cursorHeightPx: Double) -> [String: CursorSprite] {
    // AppKit only vends the arrow/I-beam artwork once an app connection exists.
    _ = NSApplication.shared

    // The arrow's visible glyph spans ~36pt of its 40pt canvas; anchor the
    // requested height to the visible arrow so sizing reads as intended.
    let pxPerPt = cursorHeightPx / 36.0
    var sprites: [String: CursorSprite] = [:]

    let nsCursorSources: [(String, NSCursor, Bool)] = [
        ("arrow", .arrow, false),          // shadow baked into the system reps
        ("text", .iBeam, true),
        ("resize-ew", .resizeLeftRight, true),
        ("resize-ns", .resizeUpDown, true),
    ]
    for (key, cursor, shadow) in nsCursorSources {
        let image = cursor.image
        guard image.size.width > 1 else { continue }
        if let sprite = renderCursorSprite(
            image: image, hotspotPt: cursor.hotSpot, pxPerPt: pxPerPt, drawShadow: shadow) {
            sprites[key] = sprite
        }
    }

    let pdfSources: [(String, String)] = [
        ("pointer", "pointinghand"),
        ("open-hand", "openhand"),
        ("closed-hand", "closedhand"),
    ]
    for (key, resource) in pdfSources {
        guard let dir = systemCursorResourceDir(resource),
              let image = NSImage(contentsOfFile: "\(dir)/cursor.pdf"),
              let hotspot = systemCursorHotspot(dir) else { continue }
        if let sprite = renderCursorSprite(
            image: image, hotspotPt: hotspot, pxPerPt: pxPerPt, drawShadow: true) {
            sprites[key] = sprite
        }
    }

    // Fall back to NSCursor reps for any PDF that failed to load.
    let nsFallbacks: [(String, NSCursor)] = [
        ("pointer", .pointingHand), ("open-hand", .openHand), ("closed-hand", .closedHand),
    ]
    for (key, cursor) in nsFallbacks where sprites[key] == nil {
        if cursor.image.size.width > 1,
           let sprite = renderCursorSprite(
            image: cursor.image, hotspotPt: cursor.hotSpot, pxPerPt: pxPerPt, drawShadow: true) {
            sprites[key] = sprite
        }
    }
    return sprites
}

// MARK: - Easing (camera + loop curves)

/// CSS cubic-bezier solver (Newton–Raphson with bisection fallback).
func cubicBezierEase(_ x1: Double, _ y1: Double, _ x2: Double, _ y2: Double, _ t: Double) -> Double {
    let target = min(max(t, 0), 1)
    func sample(_ a1: Double, _ a2: Double, _ u: Double) -> Double {
        let inv = 1 - u
        return 3 * a1 * inv * inv * u + 3 * a2 * inv * u * u + u * u * u
    }
    func sampleDerivative(_ a1: Double, _ a2: Double, _ u: Double) -> Double {
        let inv = 1 - u
        return 3 * a1 * inv * inv + 6 * (a2 - a1) * inv * u + 3 * (1 - a2) * u * u
    }
    var solved = target
    for _ in 0..<8 {
        let err = sample(x1, x2, solved) - target
        let deriv = sampleDerivative(x1, x2, solved)
        if abs(err) < 1e-6 || abs(deriv) < 1e-6 { break }
        solved -= err / deriv
    }
    var lower = 0.0, upper = 1.0
    solved = min(max(solved, 0), 1)
    for _ in 0..<10 {
        let current = sample(x1, x2, solved)
        if abs(current - target) < 1e-6 { break }
        if current < target { lower = solved } else { upper = solved }
        solved = (lower + upper) / 2
    }
    return sample(y1, y2, solved)
}

/// The camera-zoom curve polished recorders converge on: fast launch, long
/// weightless landing. (cubic-bezier(0.16, 1, 0.3, 1))
func easeOutZoomCurve(_ t: Double) -> Double {
    cubicBezierEase(0.16, 1, 0.3, 1, t)
}

func easeOutQuintCurve(_ t: Double) -> Double {
    let clamped = min(max(t, 0), 1)
    return 1 - pow(1 - clamped, 5)
}

// MARK: - Zoom Transform (shared by frame scaling + overlay drawing)

/// Full-frame camera state for one output frame, in canvas-logical units.
/// Overlay elements (cursor, ripples) apply the same transform so they stay
/// glued to the UI pixels they annotate.
struct ZoomTransform {
    let srcMinX: Double
    let srcMinY: Double
    let z: Double

    static let identity = ZoomTransform(srcMinX: 0, srcMinY: 0, z: 1)

    func applied(x: Double, y: Double) -> (Double, Double) {
        ((x - srcMinX) * z, (y - srcMinY) * z)
    }
}

// MARK: - Auto Camera Zoom (mouse-derived, replaces the loupe)

struct AutoZoomEvent {
    let timestamp: TimeInterval
    let x: Double   // canvas-logical, top-down
    let y: Double
    /// Target element bounds in canvas-logical space, when recorded.
    var box: CGRect? = nil
    /// When this interaction stops holding the camera. Point interactions
    /// (clicks, deliberate hovers) end where they start; a scroll holds its
    /// target for the whole dwell, which is what keeps one shot alive across a
    /// long scroll instead of exiting the moment the wheel starts turning.
    var endTimestamp: TimeInterval? = nil

    var holdUntil: TimeInterval { max(endTimestamp ?? timestamp, timestamp) }
}

struct AutoZoomRegion {
    var leadInStart: TimeInterval
    var fullStart: TimeInterval
    var holdEnd: TimeInterval
    var exitEnd: TimeInterval
    var focusX: Double
    var focusY: Double
    /// Zoom depth for this region (fitted to the target when locked).
    var scale: Double
    /// Locked regions frame a small element completely and never pan.
    var locked: Bool
}

/// Cluster pointer interactions into zoom regions and pick each region's
/// framing from the recorded telemetry:
/// - gaps are measured from when the previous interaction stops holding the
///   camera, not when it began, so a sustained interaction (a scroll) keeps the
///   shot alive for its full duration instead of expiring at its first frame
/// - events within `zoomClusterGap` share a region; events up to
///   `zoomStickyGap` apart also merge when they stay in the same screen
///   neighborhood AND their recorded bounds overlap, so a demo dwelling on one
///   element holds a single zoom while a move to a genuinely different element
///   gets its own shot (with a zoom-out between the two)
/// - when a cluster's targets are small enough to frame completely, the
///   region locks: depth fits the union of target bounds (with breathing
///   room) and the camera centers on the element instead of the pointer
/// - every region must fully exit before the loop-return tail begins
func buildAutoZoomRegions(
    events: [AutoZoomEvent],
    videoDuration: TimeInterval,
    canvasW: Double, canvasH: Double,
    profile: CursorMotionProfile
) -> [AutoZoomRegion] {
    guard !events.isEmpty, videoDuration > 2 else { return [] }
    let sorted = events.sorted { $0.timestamp < $1.timestamp }
    let latestExit = videoDuration - profile.loopFreezeDuration - 0.08

    // Same-neighborhood test uses the default-depth view span: an event that
    // would already be on screen in the current zoom belongs to the shot.
    let stickyHalfW = (canvasW / profile.zoomScale) * 0.35
    let stickyHalfH = (canvasH / profile.zoomScale) * 0.35

    var clusters: [[AutoZoomEvent]] = []
    for event in sorted {
        if var last = clusters.last, last.last != nil {
            let clusterEnd = last.map(\.holdUntil).max() ?? event.timestamp
            let dt = max(0, event.timestamp - clusterEnd)
            let cx = last.reduce(0.0) { $0 + $1.x } / Double(last.count)
            let cy = last.reduce(0.0) { $0 + $1.y } / Double(last.count)
            let sameNeighborhood = abs(event.x - cx) <= stickyHalfW && abs(event.y - cy) <= stickyHalfH
            // Proximity alone is too coarse to decide "same subject": a card and
            // the list section beneath it sit well inside one view span, so a
            // sticky merge would hold one shot across both and the camera would
            // never re-frame. When both sides carry recorded bounds, require
            // them to actually overlap. Events without bounds (bare coordinate
            // interactions) keep the proximity-only behavior.
            let clusterBoxes = last.compactMap { $0.box }
            var sameSubject = true
            if let eventBox = event.box, !clusterBoxes.isEmpty {
                let union = clusterBoxes.dropFirst().reduce(clusterBoxes[0]) { $0.union($1) }
                sameSubject = union.intersects(eventBox)
            }
            if dt <= profile.zoomClusterGap || (dt <= profile.zoomStickyGap && sameNeighborhood && sameSubject) {
                last.append(event)
                clusters[clusters.count - 1] = last
                continue
            }
        }
        clusters.append([event])
    }

    var regions: [AutoZoomRegion] = []
    for cluster in clusters {
        guard let first = cluster.first, cluster.last != nil else { continue }
        let clusterEnd = cluster.map(\.holdUntil).max() ?? first.timestamp
        var fullStart = first.timestamp - profile.zoomClusterPad
        var holdEnd = clusterEnd + profile.zoomClusterPad
        var exitEnd = holdEnd + profile.zoomOutDuration
        if exitEnd > latestExit {
            let overshoot = exitEnd - latestExit
            holdEnd -= overshoot
            exitEnd = latestExit
        }
        let leadInStart = max(0.02, fullStart - profile.zoomInDuration)
        fullStart = max(leadInStart + 0.05, fullStart)
        // Regions that lost their hold to the tail clamp aren't worth a zoom.
        guard holdEnd - fullStart >= 0.35 else { continue }

        var scale = profile.zoomScale
        var locked = false
        var focusX = first.x
        var focusY = first.y

        let boxes = cluster.compactMap { $0.box }
        if !boxes.isEmpty {
            let union = boxes.dropFirst().reduce(boxes[0]) { $0.union($1) }
            // Breathing room: the framed element occupies ≤ ~70% of the view.
            let fitW = canvasW / (Double(union.width) * 1.45)
            let fitH = canvasH / (Double(union.height) * 1.30)
            let fitted = min(profile.zoomMaxScale, fitW, fitH)
            if fitted >= profile.zoomLockThreshold {
                scale = fitted
                locked = true
                focusX = Double(union.midX)
                focusY = Double(union.midY)
            }
        }

        // Pre-clamp the focus to the full-depth view bounds so the zoom-in
        // aims at its final framing from the first frame — no zoom-then-pan.
        let halfW = canvasW / scale / 2
        let halfH = canvasH / scale / 2
        focusX = min(max(focusX, halfW), canvasW - halfW)
        focusY = min(max(focusY, halfH), canvasH - halfH)

        regions.append(AutoZoomRegion(
            leadInStart: leadInStart, fullStart: fullStart,
            holdEnd: holdEnd, exitEnd: exitEnd,
            focusX: focusX, focusY: focusY,
            scale: scale, locked: locked))
    }

    // Merge regions whose transitions would overlap into one continuous shot.
    var merged: [AutoZoomRegion] = []
    for region in regions {
        if var last = merged.last, region.leadInStart < last.exitEnd {
            last.holdEnd = max(last.holdEnd, region.holdEnd)
            last.exitEnd = max(last.exitEnd, region.exitEnd)
            last.locked = last.locked && region.locked
            merged[merged.count - 1] = last
        } else {
            merged.append(region)
        }
    }
    return merged
}

/// Persistent-center cursor-follow camera: the view recenters only when the
/// cursor leaves an inner safe zone, and focus glides with an exponential
/// response so recentering never snaps.
final class AutoZoomCamera {
    private var focusX = 0.5
    private var focusY = 0.5
    private var lastTime: TimeInterval = -1
    private var activeRegionIndex = -1

    func transform(
        at time: TimeInterval,
        regions: [AutoZoomRegion],
        cursorX: Double, cursorY: Double,
        canvasW: Double, canvasH: Double,
        profile: CursorMotionProfile
    ) -> ZoomTransform {
        guard let (index, region) = activeRegion(at: time, regions: regions) else {
            activeRegionIndex = -1
            lastTime = time
            return .identity
        }

        let strength = regionStrength(at: time, region: region)
        guard strength > 0.001 else {
            activeRegionIndex = -1
            lastTime = time
            return .identity
        }

        if index != activeRegionIndex {
            activeRegionIndex = index
            focusX = region.focusX
            focusY = region.focusY
        }

        let dt = lastTime >= 0 ? max(0, time - lastTime) : 0
        lastTime = time

        // Cursor-follow retargeting engages only once the zoom has fully
        // landed (never during zoom-in — that reads as zoom-then-pan) and
        // never for locked regions, which frame their element completely.
        if !region.locked && strength >= 0.995 && time <= region.holdEnd {
            let spanW = canvasW / region.scale
            let spanH = canvasH / region.scale
            let insetX = spanW * profile.zoomSafeZoneInset
            let insetY = spanH * profile.zoomSafeZoneInset
            var targetX = focusX
            var targetY = focusY
            if cursorX < focusX - spanW / 2 + insetX || cursorX > focusX + spanW / 2 - insetX {
                targetX = cursorX
            }
            if cursorY < focusY - spanH / 2 + insetY || cursorY > focusY + spanH / 2 - insetY {
                targetY = cursorY
            }
            targetX = min(max(targetX, spanW / 2), canvasW - spanW / 2)
            targetY = min(max(targetY, spanH / 2), canvasH - spanH / 2)
            let response = 1 - exp(-dt * profile.zoomFocusResponse)
            focusX += (targetX - focusX) * response
            focusY += (targetY - focusY) * response
        }

        // One unified camera move: depth and center share the same eased
        // strength, so the zoom flies straight to its final framing (and
        // recenters symmetrically on the way out) instead of zooming then
        // panning to correct.
        let z = 1 + (region.scale - 1) * strength
        let centerX = canvasW / 2 + (focusX - canvasW / 2) * strength
        let centerY = canvasH / 2 + (focusY - canvasH / 2) * strength
        let viewW = canvasW / z
        let viewH = canvasH / z
        let srcMinX = min(max(centerX - viewW / 2, 0), canvasW - viewW)
        let srcMinY = min(max(centerY - viewH / 2, 0), canvasH - viewH)
        return ZoomTransform(srcMinX: srcMinX, srcMinY: srcMinY, z: z)
    }

    private func activeRegion(
        at time: TimeInterval, regions: [AutoZoomRegion]
    ) -> (Int, AutoZoomRegion)? {
        for (index, region) in regions.enumerated()
        where time >= region.leadInStart && time <= region.exitEnd {
            return (index, region)
        }
        return nil
    }

    private func regionStrength(at time: TimeInterval, region: AutoZoomRegion) -> Double {
        if time < region.fullStart {
            let span = max(region.fullStart - region.leadInStart, 0.001)
            return easeOutZoomCurve((time - region.leadInStart) / span)
        }
        if time <= region.holdEnd { return 1 }
        let span = max(region.exitEnd - region.holdEnd, 0.001)
        return 1 - easeOutZoomCurve((time - region.holdEnd) / span)
    }
}

// MARK: - Seamless Cursor Loop

/// Freeze the tail of the timeline and fly the cursor home along an
/// easeOutQuint path, settling on the opening position — so an autoplay loop
/// restart has zero pointer jump. (Interaction telemetry stays untouched; only
/// the rendered pointer returns.)
func appendLoopReturn(
    _ timeline: inout [CursorFrame],
    videoDuration: TimeInterval,
    homeX: Double, homeY: Double,
    profile: CursorMotionProfile
) {
    guard profile.loopFreezeDuration > 0.1,
          videoDuration > profile.loopFreezeDuration + 0.8,
          !timeline.isEmpty else { return }

    let freeze = profile.loopFreezeDuration
    let settle = min(profile.loopSettleDuration, freeze * 0.4)
    let returnStart = videoDuration - freeze
    let returnDuration = max(freeze - settle, 0.2)

    let (frameAtReturn, _) = cursorAt(time: returnStart, in: timeline)
    let fromX = frameAtReturn.x
    let fromY = frameAtReturn.y
    let fromType = frameAtReturn.cursorType
    let homeType = timeline.first?.cursorType ?? "arrow"

    if timeline.contains(where: { $0.isClicking && $0.timestamp > returnStart - 0.25 }) {
        print("  WARNING: click lands inside the loop-return tail; extend the script's final rest")
    }

    timeline.removeAll { $0.timestamp > returnStart }

    let steps = max(Int(returnDuration * 120), 12)
    var prevX = fromX, prevY = fromY
    for step in 1...steps {
        let progress = Double(step) / Double(steps)
        let eased = easeOutQuintCurve(progress)
        let t = returnStart + returnDuration * progress
        let x = fromX + (homeX - fromX) * eased
        let y = fromY + (homeY - fromY) * eased
        let stepDur = returnDuration / Double(steps)
        let velocity = ((x - prevX) * (x - prevX) + (y - prevY) * (y - prevY)).squareRoot() / stepDur
        prevX = x; prevY = y
        timeline.append(CursorFrame(
            timestamp: t, x: x, y: y, velocity: velocity, isClicking: false,
            isScrollTarget: false, opacity: 1.0,
            cursorType: progress < 0.5 ? fromType : homeType))
    }
    var t = returnStart + returnDuration
    while t < videoDuration + 0.5 {
        t += 1.0 / 60.0
        timeline.append(CursorFrame(
            timestamp: t, x: homeX, y: homeY, velocity: 0, isClicking: false,
            isScrollTarget: false, opacity: 1.0, cursorType: homeType))
    }
}

// MARK: - Motion Blur Cursor Drawing

/// Draw an anchored cursor sprite at canvas-logical (x, y), through the active
/// zoom transform, in a CG bottom-up context. The hotspot — not the sprite
/// corner — lands exactly on the pointer coordinate, and the sprite scales
/// with the camera so it stays glued to the UI pixels under it.
func drawCursorSprite(
    ctx: CGContext, sprite: CursorSprite,
    x: Double, y: Double, velocity: Double,
    prevX: Double, prevY: Double, scale: Int,
    canvasHeight: Int, transform: ZoomTransform = .identity,
    opacity: Double = 1.0, cursorScale: Double = 1.0,
    profile: CursorMotionProfile = .showcase
) {
    guard opacity > 0.01 else { return }

    let (zx, zy) = transform.applied(x: x, y: y)
    let sx = zx * Double(scale)
    let sy = Double(canvasHeight) - zy * Double(scale)
    let cursorW = Double(sprite.image.width) * cursorScale * transform.z
    let cursorH = Double(sprite.image.height) * cursorScale * transform.z
    let anchorOffsetX = sprite.anchorX * cursorW
    let anchorOffsetY = sprite.anchorY * cursorH

    func spriteRect(_ px: Double, _ py: Double) -> CGRect {
        CGRect(x: px - anchorOffsetX,
               y: py - cursorH + anchorOffsetY,
               width: cursorW, height: cursorH)
    }

    let dx = x - prevX
    let dy = y - prevY
    let dist = (dx * dx + dy * dy).squareRoot()

    var unitDx = 0.0, unitDy = 0.0
    if dist > 0.001 { unitDx = dx / dist; unitDy = -(dy / dist) }

    // Weighted sub-frame samples read as a continuous smear rather than a
    // trail of duplicate cursors. The cap deliberately stays subtle.
    let trailLength = min(velocity * 0.006, profile.cursorBlurMaxLength) * Double(scale) * transform.z
    let numGhosts = trailLength > 1 ? profile.cursorBlurSamples : 0

    if numGhosts > 0 && trailLength > 1.0 {
        for i in stride(from: numGhosts, through: 1, by: -1) {
            let t = Double(i) / Double(numGhosts + 1)
            let gx = sx - unitDx * trailLength * t
            let gy = sy - unitDy * trailLength * t
            let ghostAlpha = 0.075 * pow(1.0 - t, 2) * opacity
            ctx.setAlpha(CGFloat(ghostAlpha))
            ctx.draw(sprite.image, in: spriteRect(gx, gy))
        }
    }

    ctx.setAlpha(CGFloat(opacity * profile.cursorOpacity))
    ctx.draw(sprite.image, in: spriteRect(sx, sy))

    ctx.setAlpha(1.0)
}

struct ClickEvent {
    let timestamp: TimeInterval
    let x: Double
    let y: Double
}

func extractClickEvents(from timeline: [CursorFrame], leadTime: TimeInterval = 0) -> [ClickEvent] {
    var events: [ClickEvent] = []
    for i in 0..<timeline.count {
        let wasClicking = (i > 0) ? timeline[i - 1].isClicking : false
        if timeline[i].isClicking && !wasClicking {
            events.append(ClickEvent(
                timestamp: max(0, timeline[i].timestamp - leadTime),
                x: timeline[i].x,
                y: timeline[i].y))
        }
    }
    return events
}

func cursorClickScale(
    at currentTime: TimeInterval,
    clickEvents: [ClickEvent],
    profile: CursorMotionProfile
) -> Double {
    guard let event = clickEvents.last(where: { $0.timestamp <= currentTime }) else { return 1 }
    let elapsed = currentTime - event.timestamp
    let pressEnd = profile.cursorPressDuration
    let reboundEnd = pressEnd + profile.cursorReboundDuration
    let settleEnd = reboundEnd + profile.cursorSettleDuration
    guard elapsed >= 0, elapsed < settleEnd else { return 1 }

    if elapsed < pressEnd {
        let t = EasingCurve.easeOut.apply(elapsed / max(pressEnd, 0.001))
        return 1 + (profile.cursorPressScale - 1) * t
    }
    if elapsed < reboundEnd {
        let t = EasingCurve.fluid.apply((elapsed - pressEnd) / max(profile.cursorReboundDuration, 0.001))
        return profile.cursorPressScale + (profile.cursorOvershootScale - profile.cursorPressScale) * t
    }
    let t = EasingCurve.fluid.apply((elapsed - reboundEnd) / max(profile.cursorSettleDuration, 0.001))
    return profile.cursorOvershootScale + (1 - profile.cursorOvershootScale) * t
}

/// Animated click ripple, Recordly-style: the ring blooms outward on an
/// ease-out-cubic radius while alpha and stroke fade on the mirrored cubic,
/// delayed so it reads as the *result* of the press, not a preamble. Rendered
/// through the active zoom transform so it stays centered on the clicked UI.
func drawClickRipples(
    ctx: CGContext, clickEvents: [ClickEvent], currentTime: TimeInterval,
    paddingLogical: Double, scale: Int, canvasHeight: Int,
    transform: ZoomTransform = .identity,
    cursorHeightPx: Double = 0,
    profile: CursorMotionProfile = .showcase
) {
    let totalDuration = profile.rippleDuration
    let maxRadius = profile.rippleRadiusFactor > 0 && cursorHeightPx > 0
        ? cursorHeightPx * profile.rippleRadiusFactor
        : profile.rippleMaxRadius * Double(scale)

    for event in clickEvents {
        let elapsed = currentTime - event.timestamp - profile.rippleDelay
        guard elapsed >= 0 && elapsed < totalDuration else { continue }

        let progress = min(elapsed / totalDuration, 1.0)
        let expand = 1 - pow(1 - progress, 3)
        let fade = pow(1 - progress, 3)
        let radius = max(1.0, expand * maxRadius * transform.z)
        let alpha = 0.55 * fade
        let lineWidth = max(1.0, 2.2 * Double(scale) * fade)
        guard alpha > 0.01 else { continue }

        let (zx, zy) = transform.applied(x: event.x + paddingLogical, y: event.y + paddingLogical)
        let cx = zx * Double(scale)
        let cy = Double(canvasHeight) - zy * Double(scale)
        let rect = CGRect(
            x: cx - radius, y: cy - radius,
            width: radius * 2, height: radius * 2)

        ctx.saveGState()
        ctx.setAlpha(CGFloat(alpha))
        ctx.setStrokeColor(CGColor(gray: 1, alpha: 1))
        ctx.setLineWidth(CGFloat(lineWidth))
        ctx.setShadow(offset: .zero, blur: CGFloat(5 * scale), color: CGColor(gray: 0, alpha: 0.25))
        ctx.strokeEllipse(in: rect)
        ctx.restoreGState()
    }
}

// MARK: - Tap Circle Drawing (iOS)

func drawTapIndicators(ctx: CGContext, taps: [TapEvent], currentTime: TimeInterval, scale: Int, videoHeight: Int) {
    let tapDuration = 0.3
    for tap in taps {
        let elapsed = currentTime - tap.timestamp
        guard elapsed >= 0 && elapsed < tapDuration else { continue }

        let t = EasingCurve.easeOut.apply(elapsed / tapDuration)
        let radius = (8.0 + 16.0 * t) * Double(scale)
        let alpha = 0.5 * (1.0 - t)

        let cx = tap.x * Double(scale)
        let cy = tap.y * Double(scale)

        let rect = CGRect(x: cx - radius, y: cy - radius,
                          width: radius * 2, height: radius * 2)

        ctx.setStrokeColor(CGColor(gray: 0, alpha: CGFloat(alpha * 0.4)))
        ctx.setLineWidth(2.0 * CGFloat(scale))
        ctx.strokeEllipse(in: rect)

        ctx.setFillColor(CGColor(gray: 1, alpha: CGFloat(alpha)))
        ctx.fillEllipse(in: rect)
    }
}

// MARK: - Touch Cursor Drawing (iOS)
//
// Soft filled circle that mimics a fingertip contact point, similar to
// Screen Studio / ShowTime style. No sprite needed — drawn procedurally.

/// Radius of the touch dot in logical points (pre-scale).
private let touchDotRadius: Double = 44

/// Draw a soft, filled touch dot centered at (x, y) in logical coordinates.
/// The dot is a semi-transparent white circle with a subtle shadow — no
/// hard outlines. `opacity` controls overall visibility (used for fade-in/out).
func drawTouchCursor(
    ctx: CGContext,
    x: Double, y: Double, scale: Int,
    canvasHeight: Int, opacity: Double = 1.0
) {
    guard opacity > 0.01 else { return }

    let s = Double(scale)
    let sx = x * s
    let sy = Double(canvasHeight) - y * s
    let r = touchDotRadius * s

    ctx.saveGState()

    // Soft shadow
    ctx.setShadow(offset: CGSize(width: 0, height: r * 0.06),
                  blur: CGFloat(r * 0.5),
                  color: CGColor(gray: 0, alpha: 0.3))

    // Outer fill: soft semi-transparent white
    ctx.setAlpha(CGFloat(opacity))
    ctx.setFillColor(CGColor(gray: 1, alpha: 0.45))
    ctx.fillEllipse(in: CGRect(x: sx - r, y: sy - r, width: r * 2, height: r * 2))

    // Inner bright core (slightly smaller, higher opacity) for a fingertip look
    ctx.setShadow(offset: .zero, blur: 0)
    let innerR = r * 0.55
    ctx.setFillColor(CGColor(gray: 1, alpha: 0.7))
    ctx.fillEllipse(in: CGRect(x: sx - innerR, y: sy - innerR,
                                width: innerR * 2, height: innerR * 2))

    ctx.restoreGState()
}

/// Draw click ripples mapped to iOS screen coordinates within the device frame.
func drawClickRipplesIOS(
    ctx: CGContext, clickEvents: [ClickEvent], currentTime: TimeInterval,
    screenOffsetX: Int, screenOffsetY: Int,
    screenW: Int, screenH: Int,
    scriptW: Double, scriptH: Double,
    scale: Int, canvasHeight: Int
) {
    let expandDuration = 0.35
    let fadeOutStart = 0.25
    let totalDuration = 0.45
    let minRadius = 2.0 * Double(scale)
    let maxRadius = 20.0 * Double(scale)
    let lineWidth = 2.0 * Double(scale)

    for event in clickEvents {
        let elapsed = currentTime - event.timestamp
        guard elapsed >= 0 && elapsed < totalDuration else { continue }

        let expandT = min(elapsed / expandDuration, 1.0)
        let eased = EasingCurve.easeInOut.apply(expandT)
        let radius = minRadius + (maxRadius - minRadius) * eased

        let alpha: Double
        if elapsed < fadeOutStart {
            alpha = min(eased * 2.0, 0.6)
        } else {
            let fadeT = (elapsed - fadeOutStart) / (totalDuration - fadeOutStart)
            alpha = 0.6 * max(1.0 - fadeT * fadeT, 0)
        }
        guard alpha > 0.01 else { continue }

        let cx = Double(screenOffsetX) + event.x * Double(screenW) / scriptW
        let cy = Double(canvasHeight) - (Double(screenOffsetY) + event.y * Double(screenH) / scriptH)
        let rect = CGRect(
            x: cx - radius, y: cy - radius,
            width: radius * 2, height: radius * 2)

        ctx.saveGState()
        ctx.setAlpha(CGFloat(alpha))
        ctx.setStrokeColor(CGColor(gray: 1, alpha: 1))
        ctx.setLineWidth(CGFloat(lineWidth))
        ctx.strokeEllipse(in: rect)

        ctx.setAlpha(CGFloat(alpha * 0.15))
        ctx.setFillColor(CGColor(gray: 1, alpha: 1))
        ctx.fillEllipse(in: rect)
        ctx.restoreGState()
    }
}

// MARK: - Pixel Buffer Helpers

func pixelBufferFromImage(_ image: CGImage, pool: CVPixelBufferPool) -> CVPixelBuffer? {
    var pb: CVPixelBuffer?
    CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb)
    guard let pixelBuffer = pb else { return nil }

    CVPixelBufferLockBaseAddress(pixelBuffer, [])
    let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
    let width = CVPixelBufferGetWidth(pixelBuffer)
    let height = CVPixelBufferGetHeight(pixelBuffer)
    let cs = CGColorSpaceCreateDeviceRGB()

    guard let ctx = CGContext(data: baseAddress, width: width, height: height,
                              bitsPerComponent: 8, bytesPerRow: bytesPerRow,
                              space: cs,
                              bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else {
        CVPixelBufferUnlockBaseAddress(pixelBuffer, [])
        return nil
    }

    ctx.interpolationQuality = .high
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    CVPixelBufferUnlockBaseAddress(pixelBuffer, [])
    return pixelBuffer
}

/// Cheap average luma via an 8×8 downsample — used to detect dead lead frames.
func averageLuminance(of image: CGImage) -> Double {
    let size = 8
    guard let ctx = CGContext(data: nil, width: size, height: size,
                              bitsPerComponent: 8, bytesPerRow: size * 4,
                              space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return 255 }
    ctx.interpolationQuality = .low
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
    guard let data = ctx.data else { return 255 }
    let px = data.bindMemory(to: UInt8.self, capacity: size * size * 4)
    var total = 0.0
    for i in 0..<(size * size) {
        let r = Double(px[i * 4]), g = Double(px[i * 4 + 1]), b = Double(px[i * 4 + 2])
        total += 0.299 * r + 0.587 * g + 0.114 * b
    }
    return total / Double(size * size)
}

func imageFromSampleBuffer(_ sampleBuffer: CMSampleBuffer) -> CGImage? {
    guard let imageBuffer = CMSampleBufferGetImageBuffer(sampleBuffer) else { return nil }
    CVPixelBufferLockBaseAddress(imageBuffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(imageBuffer, .readOnly) }

    let width = CVPixelBufferGetWidth(imageBuffer)
    let height = CVPixelBufferGetHeight(imageBuffer)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(imageBuffer)
    let baseAddress = CVPixelBufferGetBaseAddress(imageBuffer)
    let cs = CGColorSpaceCreateDeviceRGB()

    guard let ctx = CGContext(data: baseAddress, width: width, height: height,
                              bitsPerComponent: 8, bytesPerRow: bytesPerRow,
                              space: cs,
                              bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { return nil }
    return ctx.makeImage()
}

// MARK: - Zoom Mode

enum ZoomMode: String {
    case fullPage
    case loupe
    /// Camera zoom derived from pointer telemetry: click clusters become
    /// full-frame zoom regions with a cursor-follow camera. No hand-authored
    /// zoom spec — the mouse is the heuristic.
    case auto
    /// Cursor overlay only — no loupe or camera zoom.
    case none
}

// MARK: - Zoom Timeline

struct ZoomKeyframe {
    let timestamp: TimeInterval
    let zoom: Double      // 1.0 = no zoom, 1.5 = 50% zoom
    let focusX: Double    // center of zoom in canvas coords (logical)
    let focusY: Double
    let mode: ZoomMode    // loupe for clicks, fullPage for scroll/section highlights
}

/// Maps cursor-space coordinates to canvas-logical coordinates for zoom focus.
struct ZoomCoordinateMapping {
    let offsetX: Double
    let offsetY: Double
    let scaleX: Double
    let scaleY: Double

    /// Identity mapping: cursor coords + padding = canvas coords (macOS default).
    static func identity(padding: Double) -> ZoomCoordinateMapping {
        ZoomCoordinateMapping(offsetX: padding, offsetY: padding, scaleX: 1.0, scaleY: 1.0)
    }

    /// iOS mapping: cursor coords are in top-down script-space, which aligns
    /// with CGImage.cropping's top-left origin — no Y flip needed.
    static func iOS(
        padding: Double, screenOffsetX: Double, screenOffsetY: Double,
        screenW: Double, screenH: Double, scriptW: Double, scriptH: Double,
        canvasH: Double
    ) -> ZoomCoordinateMapping {
        ZoomCoordinateMapping(
            offsetX: padding + screenOffsetX,
            offsetY: padding + screenOffsetY,
            scaleX: screenW / scriptW,
            scaleY: screenH / scriptH)
    }

    func map(x: Double, y: Double) -> (Double, Double) {
        (offsetX + x * scaleX, offsetY + y * scaleY)
    }
}

/// Generates zoom keyframes for clicks (loupe) and scroll targets (fullPage).
/// Clicks zoom in before the click so the target is magnified when clicked.
/// Scroll targets use fullPage zoom to highlight the section being scrolled to.
func generateZoomTimeline(
    cursorFrames: [CursorFrame], paddingLogical: Double,
    canvasW: Double, canvasH: Double,
    mapping: ZoomCoordinateMapping? = nil,
    profile: CursorMotionProfile = .showcase
) -> [ZoomKeyframe] {
    let coordMap = mapping ?? .identity(padding: paddingLogical)
    var keyframes: [ZoomKeyframe] = []
    let holdDur = profile.loupeHoldDuration
    let zoomOutDur = profile.loupeExitDuration
    let preClickLead = profile.loupeLeadDuration

    func appendZoom(at time: TimeInterval, focusX: Double, focusY: Double, mode: ZoomMode) {
        let zoomStart = max(0, time - preClickLead)
        let zoomPeak = time
        let holdEnd = zoomPeak + holdDur
        let zoomEnd = holdEnd + zoomOutDur

        while let last = keyframes.last, last.timestamp >= zoomStart {
            keyframes.removeLast()
        }
        if !keyframes.isEmpty {
            let (z, _, _, _) = zoomAt(time: zoomStart, in: keyframes, canvasW: canvasW, canvasH: canvasH)
            keyframes.append(ZoomKeyframe(timestamp: zoomStart, zoom: z, focusX: focusX, focusY: focusY, mode: mode))
        } else {
            keyframes.append(ZoomKeyframe(timestamp: zoomStart, zoom: 1.0, focusX: focusX, focusY: focusY, mode: mode))
        }
        keyframes.append(ZoomKeyframe(timestamp: zoomPeak, zoom: profile.loupePeak, focusX: focusX, focusY: focusY, mode: mode))
        keyframes.append(ZoomKeyframe(timestamp: holdEnd, zoom: profile.loupePeak, focusX: focusX, focusY: focusY, mode: mode))
        keyframes.append(ZoomKeyframe(timestamp: zoomEnd, zoom: 1.0, focusX: focusX, focusY: focusY, mode: mode))
    }

    var prevClicking = false
    var prevScrollTarget = false
    for frame in cursorFrames {
        if frame.isClicking && !prevClicking {
            let (focusX, focusY) = coordMap.map(x: frame.x, y: frame.y)
            appendZoom(at: frame.timestamp, focusX: focusX, focusY: focusY, mode: .loupe)
        }
        if frame.isScrollTarget && !prevScrollTarget {
            let (focusX, focusY) = coordMap.map(x: frame.x, y: frame.y)
            appendZoom(at: frame.timestamp, focusX: focusX, focusY: focusY, mode: .fullPage)
        }
        prevClicking = frame.isClicking
        prevScrollTarget = frame.isScrollTarget
    }
    return keyframes
}

func zoomAt(time: TimeInterval, in keyframes: [ZoomKeyframe], canvasW: Double, canvasH: Double) -> (zoom: Double, focusX: Double, focusY: Double, mode: ZoomMode) {
    guard !keyframes.isEmpty else { return (1.0, canvasW / 2, canvasH / 2, .loupe) }

    // Find the segment we're in
    var lo = 0, hi = keyframes.count - 1
    while lo < hi {
        let mid = (lo + hi + 1) / 2
        if keyframes[mid].timestamp <= time {
            lo = mid
        } else {
            hi = mid - 1
        }
    }

    let k0 = keyframes[lo]
    if lo == keyframes.count - 1 {
        return (k0.zoom, k0.focusX, k0.focusY, k0.mode)
    }

    let k1 = keyframes[lo + 1]
    let segDur = k1.timestamp - k0.timestamp
    let t = segDur > 0 ? (time - k0.timestamp) / segDur : 1.0
    let clampedT = min(max(t, 0), 1)

    // A normalized critically-damped response gives both zoom and focus a
    // soft launch and a clean landing without the rubbery overshoot of a
    // generic spring or the abrupt midpoint velocity change of easeInOut.
    let zoom0 = k0.zoom, zoom1 = k1.zoom
    let et = zoom0 == zoom1 ? clampedT : EasingCurve.fluid.apply(clampedT)

    let zoom = zoom0 + (zoom1 - zoom0) * et
    let focusEt = EasingCurve.fluid.apply(clampedT)
    let focusX = k0.focusX + (k1.focusX - k0.focusX) * focusEt
    let focusY = k0.focusY + (k1.focusY - k0.focusY) * focusEt

    return (zoom, focusX, focusY, k0.mode)
}

// MARK: - Zoom Rendering

func makeCircularFeatherMask(diameter: Int, featherFraction: Double) -> CGImage? {
    let size = max(2, diameter)
    let colorSpace = CGColorSpaceCreateDeviceGray()
    guard let ctx = CGContext(
        data: nil, width: size, height: size,
        bitsPerComponent: 8, bytesPerRow: size,
        space: colorSpace, bitmapInfo: CGImageAlphaInfo.none.rawValue
    ) else { return nil }
    let feather = min(max(featherFraction, 0), 0.45)
    let colors = [
        CGColor(gray: 1, alpha: 1),
        CGColor(gray: 1, alpha: 1),
        CGColor(gray: 0, alpha: 1),
    ] as CFArray
    guard let gradient = CGGradient(
        colorsSpace: colorSpace,
        colors: colors,
        locations: [0, 1 - feather, 1]
    ) else { return nil }
    let center = CGPoint(x: Double(size) / 2, y: Double(size) / 2)
    ctx.drawRadialGradient(
        gradient,
        startCenter: center, startRadius: 0,
        endCenter: center, endRadius: CGFloat(size) / 2,
        options: []
    )
    return ctx.makeImage()
}

/// Applies the current zoom state to a composited frame. Returns the zoomed
/// image, or `nil` if no zoom is active (zoom <= 1.001).
///
/// - `.fullPage`: crops around the focus and scales up to fill the canvas.
/// - `.loupe`: draws a circular magnified inset at the focus, leaving the
///   rest of the frame at 1x.
func applyZoom(
    baseImage: CGImage, mode: ZoomMode,
    zoom: Double, focusX: Double, focusY: Double,
    canvasW: Int, canvasH: Int, scale: Int, cs: CGColorSpace,
    profile: CursorMotionProfile = .showcase
) -> CGImage? {
    guard zoom > 1.001 else { return nil }
    let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue

    switch mode {
    case .auto, .none:
        // Auto camera zoom renders in the frame loop (subpixel scale + shared
        // overlay transform); it never routes through keyframe zoom.
        return nil
    case .fullPage:
        let viewW = Double(canvasW) / zoom
        let viewH = Double(canvasH) / zoom
        let focusXpx = focusX * Double(scale)
        let focusYpx = focusY * Double(scale)
        var srcMinX = focusXpx - viewW / 2
        var srcMinY = focusYpx - viewH / 2
        srcMinX = min(max(srcMinX, 0), Double(canvasW) - viewW)
        srcMinY = min(max(srcMinY, 0), Double(canvasH) - viewH)
        let srcRect = CGRect(x: srcMinX, y: srcMinY, width: viewW, height: viewH)

        guard let cropped = baseImage.cropping(to: srcRect),
              let ctx = CGContext(data: nil, width: canvasW, height: canvasH,
                                  bitsPerComponent: 8, bytesPerRow: canvasW * 4,
                                  space: cs, bitmapInfo: bitmapInfo) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: canvasW, height: canvasH))
        return ctx.makeImage()

    case .loupe:
        let loupeRadius = profile.loupeRadiusLogical * Double(scale)
        let magnification = profile.loupeMagnification

        // Alpha follows the same build curve as magnification.
        let loupeAlpha = CGFloat(min(1.0, (zoom - 1.0) / max(profile.loupePeak - 1.0, 0.001)))

        let focusXpx = focusX * Double(scale)
        let focusYpx = focusY * Double(scale)

        // Region of the base image that will be magnified inside the loupe
        let srcRadius = loupeRadius / magnification
        var srcCenterX = focusXpx
        var srcCenterY = focusYpx
        srcCenterX = min(max(srcCenterX, srcRadius), Double(canvasW) - srcRadius)
        srcCenterY = min(max(srcCenterY, srcRadius), Double(canvasH) - srcRadius)
        let srcRect = CGRect(
            x: srcCenterX - srcRadius, y: srcCenterY - srcRadius,
            width: srcRadius * 2, height: srcRadius * 2)

        guard let magnifiedCrop = baseImage.cropping(to: srcRect),
              let ctx = CGContext(data: nil, width: canvasW, height: canvasH,
                                  bitsPerComponent: 8, bytesPerRow: canvasW * 4,
                                  space: cs, bitmapInfo: bitmapInfo) else { return nil }
        ctx.interpolationQuality = .high

        // Draw the full 1x base frame
        ctx.draw(baseImage, in: CGRect(x: 0, y: 0, width: canvasW, height: canvasH))

        // focusYpx is in image-space (top-left origin) but CGContext draws
        // with bottom-left origin, so flip Y for the drawing position.
        let flippedFocusY = Double(canvasH) - focusYpx
        let loupeCenterX = min(max(focusXpx, loupeRadius + 4), Double(canvasW) - loupeRadius - 4)
        let loupeCenterY = min(max(flippedFocusY, loupeRadius + 4), Double(canvasH) - loupeRadius - 4)
        let loupeRect = CGRect(
            x: loupeCenterX - loupeRadius, y: loupeCenterY - loupeRadius,
            width: loupeRadius * 2, height: loupeRadius * 2)

        ctx.saveGState()
        ctx.setAlpha(loupeAlpha)
        ctx.beginTransparencyLayer(auxiliaryInfo: nil)

        // Drop shadow behind the loupe
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -3 * scale),
                      blur: CGFloat(profile.loupeShadowBlur * Double(scale)),
                      color: CGColor(gray: 0, alpha: profile.loupeShadowAlpha))
        ctx.setFillColor(CGColor(gray: 0, alpha: 1))
        ctx.fillEllipse(in: loupeRect)
        ctx.restoreGState()

        // Feather the last part of the callout so the content blends into the
        // frame instead of ending at a hard magnifying-glass edge.
        ctx.saveGState()
        if profile.loupeFeatherFraction > 0,
           let mask = makeCircularFeatherMask(
            diameter: max(2, Int(loupeRadius * 2)),
            featherFraction: profile.loupeFeatherFraction
           ) {
            ctx.clip(to: loupeRect, mask: mask)
        } else {
            ctx.addEllipse(in: loupeRect)
            ctx.clip()
        }
        ctx.draw(magnifiedCrop, in: loupeRect)
        ctx.restoreGState()

        // A restrained hairline keeps the loupe legible on light and dark UI.
        let borderWidth = profile.loupeBorderWidth * Double(scale)
        ctx.setStrokeColor(CGColor(gray: 1, alpha: 0.72))
        ctx.setLineWidth(CGFloat(borderWidth))
        ctx.strokeEllipse(in: loupeRect.insetBy(dx: CGFloat(borderWidth / 2), dy: CGFloat(borderWidth / 2)))

        ctx.endTransparencyLayer()
        ctx.restoreGState()

        return ctx.makeImage()
    }
}

// MARK: - Timeline Lookup

func cursorAt(time: TimeInterval, in timeline: [CursorFrame]) -> (CursorFrame, CursorFrame?) {
    var lo = 0, hi = timeline.count - 1
    while lo < hi {
        let mid = (lo + hi + 1) / 2
        if timeline[mid].timestamp <= time {
            lo = mid
        } else {
            hi = mid - 1
        }
    }
    let current = timeline[lo]
    let prev = lo > 0 ? timeline[lo - 1] : nil
    return (current, prev)
}

// MARK: - Device Frame Interior Mask
// Matches the logic from iphone-frame.swift: scan each row of the device frame
// to find the opaque bezel edges, inset slightly, and fill between them.
// The resulting grayscale image (white = inside device screen) is used with
// CGContext.clip(to:mask:) so video frames never bleed outside the rounded corners.

func buildInteriorMask(frame: CGImage) -> CGImage? {
    let w = frame.width, h = frame.height
    let rgbCS = CGColorSpaceCreateDeviceRGB()

    guard let readCtx = CGContext(data: nil, width: w, height: h,
                                  bitsPerComponent: 8, bytesPerRow: w * 4, space: rgbCS,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
          let srcData = (readCtx.draw(frame, in: CGRect(x: 0, y: 0, width: w, height: h)),
                         readCtx.data).1
    else { return nil }
    let src = srcData.bindMemory(to: UInt8.self, capacity: w * h * 4)

    let grayCS = CGColorSpaceCreateDeviceGray()
    guard let maskCtx = CGContext(data: nil, width: w, height: h,
                                  bitsPerComponent: 8, bytesPerRow: w, space: grayCS,
                                  bitmapInfo: CGImageAlphaInfo.none.rawValue),
          let maskData = maskCtx.data
    else { return nil }
    let mask = maskData.bindMemory(to: UInt8.self, capacity: w * h)
    for i in 0..<(w * h) { mask[i] = 0 }

    let alphaThreshold: UInt8 = 200
    let inset = 3

    for row in 0..<h {
        var leftEdge = -1, rightEdge = -1
        for x in 0..<w {
            let a = src[(row * w + x) * 4 + 3]
            if a >= alphaThreshold {
                if leftEdge == -1 { leftEdge = x }
                rightEdge = x
            }
        }
        if leftEdge != -1 && rightEdge != -1 {
            let safeLeft = min(leftEdge + inset, w - 1)
            let safeRight = max(rightEdge - inset, 0)
            if safeLeft <= safeRight {
                for x in safeLeft...safeRight { mask[row * w + x] = 255 }
            }
        }
    }
    return maskCtx.makeImage()
}

// MARK: - Hotkey Text Overlay

/// Draws a hotkey pill matching the subtitle overlay style: same font, bottom
/// position, and frosted backdrop as the karaoke/subtitle text overlay.
func drawHotkeyPill(ctx: CGContext, sourceImage: CGImage,
                    label: String, canvasW: Int, canvasH: Int, scale: Int, opacity: Double) {
    guard opacity > 0 else { return }

    let s = CGFloat(scale)
    let fontSize: CGFloat = 44 * s
    let font = CTFontCreateWithName(".AppleSystemUIFontRounded-Semibold" as CFString, fontSize, nil)
    let foreColor = CGColor(gray: 1, alpha: CGFloat(opacity))
    let ctAttrs: [CFString: Any] = [
        kCTFontAttributeName: font,
        kCTForegroundColorAttributeName: foreColor
    ]
    let attrStr = CFAttributedStringCreate(nil, label as CFString, ctAttrs as CFDictionary)!
    let line = CTLineCreateWithAttributedString(attrStr)
    let bounds = CTLineGetBoundsWithOptions(line, .useOpticalBounds)

    let fontAscent = CTFontGetAscent(font)
    let fontDescent = CTFontGetDescent(font)
    let fontHeight = fontAscent + fontDescent
    let linePadH: CGFloat = 12 * s
    let linePadV: CGFloat = 12 * s
    let lineRadius: CGFloat = 16 * s
    let bottomMargin: CGFloat = 200 * s

    let pillW = bounds.width + linePadH * 2
    let pillH = fontHeight + linePadV * 2
    let pillX = (CGFloat(canvasW) - pillW) / 2
    let pillY = bottomMargin - linePadV

    let pillRect = CGRect(x: pillX, y: pillY, width: pillW, height: pillH)
    let pillPath = CGPath(roundedRect: pillRect, cornerWidth: lineRadius, cornerHeight: lineRadius, transform: nil)

    ctx.saveGState()
    ctx.setAlpha(CGFloat(opacity))
    ctx.beginTransparencyLayer(auxiliaryInfo: nil)

    // Blurred backdrop (simple Gaussian via CIFilter if available, otherwise solid)
    if let ciInput = CIImage(cgImage: sourceImage) as CIImage?,
       let blur = CIFilter(name: "CIGaussianBlur") {
        let clamped = ciInput.clampedToExtent()
        blur.setValue(clamped, forKey: kCIInputImageKey)
        blur.setValue(80.0 * Double(scale), forKey: kCIInputRadiusKey)
        if let blurred = blur.outputImage {
            let ciCtx = CIContext()
            if let blurredCG = ciCtx.createCGImage(blurred, from: pillRect) {
                ctx.saveGState()
                ctx.addPath(pillPath)
                ctx.clip()
                ctx.draw(blurredCG, in: pillRect)
                ctx.restoreGState()
            }
        }
    }

    // Dark tint overlay
    ctx.setFillColor(CGColor(gray: 0, alpha: 0.45))
    ctx.addPath(pillPath)
    ctx.fillPath()

    // Text centered horizontally and vertically within the pill
    let textX = (CGFloat(canvasW) - bounds.width) / 2 - bounds.origin.x
    let pillCenterY = pillY + pillH / 2
    let textY = pillCenterY - (fontAscent - fontDescent) / 2
    ctx.textPosition = CGPoint(x: textX, y: textY)
    CTLineDraw(line, ctx)

    ctx.endTransparencyLayer()
    ctx.restoreGState()
}

// MARK: - Main Processing Pipeline

func processVideo(inputPath: String, outputPath: String, script: RecordingScript,
                   cursorSprite: CGImage?, deviceFrame: CGImage? = nil,
                   resolvedPositions: [Int: CGPoint] = [:],
                   actionTimings: [Int: ActionTimingLogEntry] = [:],
                   zoomMode: ZoomMode = .auto,
                   backgroundImage: CGImage? = nil,
                   cursorPreDelay: TimeInterval = 0.5,
                   motionProfile: CursorMotionProfile = .showcase) {
    let inputURL = URL(fileURLWithPath: inputPath)
    let outputURL = URL(fileURLWithPath: outputPath)

    let asset = AVURLAsset(url: inputURL)

    guard let videoTrack = asset.tracks(withMediaType: .video).first else {
        print("ERROR: No video track in \(inputPath)")
        exit(1)
    }

    let platformLower = script.platform.lowercased()
    let isMacOS = platformLower == "macos" || platformLower == "mac" || platformLower == "web"
    let naturalSize = videoTrack.naturalSize
    let videoWidth = Int(naturalSize.width)
    let videoHeight = Int(naturalSize.height)
    let frameRate = videoTrack.nominalFrameRate
    let scale = videoWidth > 2000 ? 2 : 1

    // iPhone 16 Pro device frame constants (from frame-video-ios.sh / iphone-frame.swift)
    let iosFrameW = 1406, iosFrameH = 2822
    let iosScreenX = 102, iosScreenY = 100
    let iosScreenW = 1206, iosScreenH = 2622

    // Both platforms: padded canvas with gradient background
    let paddingLogical: Double = 80
    let paddingPx = Int(paddingLogical * Double(scale))
    let canvasW: Int
    let canvasH: Int
    if isMacOS {
        canvasW = videoWidth + paddingPx * 2
        canvasH = videoHeight + paddingPx * 2
    } else if deviceFrame != nil {
        canvasW = iosFrameW + paddingPx * 2
        canvasH = iosFrameH + paddingPx * 2
    } else {
        canvasW = videoWidth
        canvasH = videoHeight
    }

    print("  Video: \(videoWidth)x\(videoHeight) @ \(Int(frameRate))fps")
    print("  Platform: \(isMacOS ? "macOS (cursor + motion blur + zoom)" : "iOS (tap indicators + device frame)")")
    print("  Canvas: \(canvasW)x\(canvasH) (padding \(paddingPx)px)")
    if !resolvedPositions.isEmpty {
        print("  Resolved MCP positions: \(resolvedPositions.count)")
    }
    if !actionTimings.isEmpty {
        print("  Action timings: \(actionTimings.count)")
    }
    fflush(stdout)

    // Generate timeline / tap events
    let startX = Double(videoWidth / scale) / 2.0
    let startY = Double(videoHeight / scale) / 2.0
    let scriptActions = script.flattenedActions()

    // The positions and timing logs are keyed by raw-recording action indices,
    // but when the script has been through narration resolution, actions get
    // inserted (waits for audio gaps) which shifts all indices. Remap by
    // matching interactive actions sequentially: the Nth click/scroll in the
    // raw log corresponds to the Nth click/scroll in the resolved script.
    let remappedPositions: [Int: CGPoint]
    let remappedTimings: [Int: ActionTimingLogEntry]
    if !resolvedPositions.isEmpty || !actionTimings.isEmpty {
        // Position-bearing types: actions that record element coordinates.
        // Native: mcpCall. Web: click, scroll.
        let positionTypes: Set<ActionType> = [.mcpCall, .click, .scroll]
        let rawPosIndices = resolvedPositions.keys.sorted()
        let resolvedPosIndices = scriptActions.enumerated().compactMap { (i, a) in
            positionTypes.contains(a.type) ? i : nil
        }
        var indexMap: [Int: Int] = [:]
        for (nth, rawIdx) in rawPosIndices.enumerated() {
            if nth < resolvedPosIndices.count {
                indexMap[rawIdx] = resolvedPosIndices[nth]
            }
        }

        // Timing-mappable types: anything except wait (narration resolver
        // inserts synthetic waits that can't be reliably matched).
        let mappableTypes: Set<String> = [
            "mcpCall", "keyPress", "waitForElement", "checkpoint",
            "click", "scroll", "navigate", "waitForSelector", "verify",
            "type", "moveTo",
        ]
        var typeToResolvedIndices: [String: [Int]] = [:]
        for (i, a) in scriptActions.enumerated() {
            let key = a.type.rawValue
            if mappableTypes.contains(key) {
                typeToResolvedIndices[key, default: []].append(i)
            }
        }
        var timingMap: [Int: Int] = [:]
        var rawTypeCounters: [String: Int] = [:]
        for rawIdx in actionTimings.keys.sorted() {
            let entry = actionTimings[rawIdx]!
            let key = entry.actionType
            guard mappableTypes.contains(key) else { continue }
            let nth = rawTypeCounters[key, default: 0]
            rawTypeCounters[key] = nth + 1
            if let resolved = typeToResolvedIndices[key], nth < resolved.count {
                timingMap[rawIdx] = resolved[nth]
            }
        }
        remappedPositions = Dictionary(uniqueKeysWithValues: resolvedPositions.compactMap { (rawIdx, pos) in
            indexMap[rawIdx].map { ($0, pos) }
        })
        remappedTimings = Dictionary(uniqueKeysWithValues: actionTimings.compactMap { (rawIdx, entry) in
            timingMap[rawIdx].map { ($0, entry) }
        })
        if remappedPositions.count != resolvedPositions.count || remappedTimings.count != actionTimings.count {
            print("  WARNING: Index remap dropped entries: \(resolvedPositions.count)→\(remappedPositions.count) positions, \(actionTimings.count)→\(remappedTimings.count) timings")
        }
    } else {
        remappedPositions = resolvedPositions
        remappedTimings = actionTimings
    }

    // Both platforms use the cursor timeline when positions are available.
    // iOS falls back to legacy tap events only if no positions were recorded.
    let hasPositions = !remappedPositions.isEmpty
    let useCursorTimeline = isMacOS || hasPositions

    var timeline = useCursorTimeline ? generateCursorTimeline(
        actions: scriptActions, startX: startX, startY: startY,
        preDelay: cursorPreDelay,
        resolvedPositions: remappedPositions, actionTimings: remappedTimings,
        fadeWhenIdle: motionProfile.fadeCursorWhenIdle) : []
    let videoDuration = CMTimeGetSeconds(asset.duration)
    if isMacOS && !timeline.isEmpty {
        appendLoopReturn(
            &timeline, videoDuration: videoDuration,
            homeX: startX, homeY: startY, profile: motionProfile)
    }
    let tapEvents = (!isMacOS && !hasPositions) ? generateTapEvents(
        actions: scriptActions, preDelay: cursorPreDelay,
        actionTimings: remappedTimings) : []
    let zoomMapping: ZoomCoordinateMapping? = (!isMacOS && deviceFrame != nil) ? .iOS(
        padding: paddingLogical,
        screenOffsetX: Double(iosScreenX) / Double(scale),
        screenOffsetY: Double(iosScreenY) / Double(scale),
        screenW: Double(iosScreenW) / Double(scale),
        screenH: Double(iosScreenH) / Double(scale),
        scriptW: Double(script.windowWidth ?? 402),
        scriptH: Double(script.windowHeight ?? 874),
        canvasH: Double(canvasH) / Double(scale)
    ) : nil
    let useAutoZoom = zoomMode == .auto && isMacOS && useCursorTimeline
    let zoomKeyframes = (useCursorTimeline && !useAutoZoom && zoomMode != .none) ? generateZoomTimeline(
        cursorFrames: timeline, paddingLogical: paddingLogical,
        canvasW: Double(canvasW), canvasH: Double(canvasH),
        mapping: zoomMapping, profile: motionProfile) : []
    let clickEvents = useCursorTimeline ? extractClickEvents(from: timeline) : []

    // Mouse-derived camera regions: every click and scroll focus becomes a
    // zoom candidate; clustering, target bounds, and the loop tail decide
    // what survives and how deep each shot frames.
    var autoZoomRegions: [AutoZoomRegion] = []
    if useAutoZoom {
        func actionBox(_ action: RecordingAction) -> CGRect? {
            guard let bx = action.targetX, let by = action.targetY,
                  let bw = action.targetW, let bh = action.targetH,
                  bw > 1, bh > 1 else { return nil }
            return CGRect(x: bx + paddingLogical, y: by + paddingLogical, width: bw, height: bh)
        }
        // clickEvents / scroll markers appear in the same order as their
        // actions, so target boxes zip by occurrence index.
        let clickBoxes = scriptActions.filter { $0.type == .click }.map(actionBox)
        let scrollBoxes = scriptActions.filter { $0.type == .scroll }.map(actionBox)

        var events: [AutoZoomEvent] = clickEvents.enumerated().map { index, event in
            AutoZoomEvent(
                timestamp: event.timestamp,
                x: event.x + paddingLogical, y: event.y + paddingLogical,
                box: index < clickBoxes.count ? clickBoxes[index] : nil)
        }
        // A scroll is a sustained interaction: emit one event spanning the whole
        // contiguous run of scroll-target frames so the camera holds the shot
        // for the entire scroll rather than exiting at its first frame and
        // re-entering on the next one.
        var scrollIndex = 0
        var prevScrollTarget = false
        var lastTimestamp: TimeInterval = 0
        for frame in timeline {
            if frame.isScrollTarget && !prevScrollTarget {
                events.append(AutoZoomEvent(
                    timestamp: frame.timestamp,
                    x: frame.x + paddingLogical, y: frame.y + paddingLogical,
                    box: scrollIndex < scrollBoxes.count ? scrollBoxes[scrollIndex] : nil))
                scrollIndex += 1
            }
            if !frame.isScrollTarget && prevScrollTarget, !events.isEmpty {
                events[events.count - 1].endTimestamp = lastTimestamp
            }
            prevScrollTarget = frame.isScrollTarget
            lastTimestamp = frame.timestamp
        }
        if prevScrollTarget, !events.isEmpty {
            events[events.count - 1].endTimestamp = lastTimestamp
        }

        // Deliberate hovers over a resolved element (recorded target bounds)
        // are "look at this" moments: they initiate and sustain zoom just like
        // clicks, so a popover tour holds one steady shot. Bare coordinate
        // moves (e.g. parking at a screen edge) stay out of the zoom story.
        for (index, action) in scriptActions.enumerated() where action.type == .moveTo {
            guard let box = actionBox(action),
                  let timing = remappedTimings[index],
                  let x = action.x, let y = action.y else { continue }
            events.append(AutoZoomEvent(
                timestamp: cursorPreDelay + timing.endTime,
                x: x + paddingLogical, y: y + paddingLogical,
                box: box))
        }

        autoZoomRegions = buildAutoZoomRegions(
            events: events, videoDuration: videoDuration,
            canvasW: Double(canvasW) / Double(scale),
            canvasH: Double(canvasH) / Double(scale),
            profile: motionProfile)
    }
    let autoZoomCamera = AutoZoomCamera()

    // Build hotkey overlay intervals from actions that have a hotkeyLabel.
    struct HotkeyInterval {
        let startTime: TimeInterval
        let endTime: TimeInterval
        let label: String
    }
    var hotkeyIntervals: [HotkeyInterval] = []
    for (i, action) in scriptActions.enumerated() {
        guard let label = action.hotkeyLabel, !label.isEmpty else { continue }
        if let timing = remappedTimings[i] {
            let fadeBuffer = 0.3
            hotkeyIntervals.append(HotkeyInterval(
                startTime: timing.startTime - fadeBuffer,
                endTime: timing.endTime + 1.0,
                label: label
            ))
        }
    }

    if useCursorTimeline {
        let cursorType = isMacOS ? "cursor" : "touch cursor"
        print("  \(cursorType.capitalized) timeline: \(timeline.count) frames, zoom keyframes: \(zoomKeyframes.count), click events: \(clickEvents.count)")
        if !hotkeyIntervals.isEmpty {
            print("  Hotkey overlays: \(hotkeyIntervals.count)")
        }
    } else {
        print("  Tap events (legacy): \(tapEvents.count)")
    }

    // Pre-compute the interior mask for device frame clipping (iOS only).
    // This grayscale image is white inside the device screen and black outside,
    // following the frame's rounded corners exactly.
    var interiorMask: CGImage?
    if let deviceFrame = deviceFrame {
        interiorMask = buildInteriorMask(frame: deviceFrame)
        if interiorMask != nil {
            print("  Built interior mask for device frame clipping")
        } else {
            print("  WARNING: Could not build interior mask, video may bleed at corners")
        }
    }

    // Set up reader
    guard let reader = try? AVAssetReader(asset: asset) else {
        print("ERROR: Cannot create asset reader"); exit(1)
    }

    let readerSettings: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ]
    let readerOutput = AVAssetReaderTrackOutput(track: videoTrack, outputSettings: readerSettings)
    readerOutput.alwaysCopiesSampleData = false
    reader.add(readerOutput)

    // Audio passthrough (if present in the source)
    let audioTrack = asset.tracks(withMediaType: .audio).first
    var audioReaderOutput: AVAssetReaderTrackOutput?
    if let audio = audioTrack {
        let audioOutput = AVAssetReaderTrackOutput(track: audio, outputSettings: nil)
        audioOutput.alwaysCopiesSampleData = false
        reader.add(audioOutput)
        audioReaderOutput = audioOutput
        print("  Audio track detected, will passthrough")
    }

    // Scale output to 4K max while preserving aspect ratio
    let maxOutputWidth = 3840
    let outputW: Int
    let outputH: Int
    if canvasW > maxOutputWidth {
        let scaleFactor = Double(maxOutputWidth) / Double(canvasW)
        outputW = maxOutputWidth
        outputH = Int(round(Double(canvasH) * scaleFactor / 2.0)) * 2
    } else {
        outputW = canvasW
        outputH = canvasH
    }

    if outputW != canvasW || outputH != canvasH {
        print("  Output scaled: \(canvasW)x\(canvasH) -> \(outputW)x\(outputH)")
    }

    // Set up writer
    try? FileManager.default.removeItem(at: outputURL)
    guard let writer = try? AVAssetWriter(outputURL: outputURL, fileType: .mp4) else {
        print("ERROR: Cannot create asset writer"); exit(1)
    }

    let writerSettings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: outputW,
        AVVideoHeightKey: outputH,
        AVVideoCompressionPropertiesKey: [
            AVVideoQualityKey: 0.85,
            AVVideoMaxKeyFrameIntervalKey: 30,
            AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
        ]
    ]
    let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: writerSettings)
    writerInput.expectsMediaDataInRealTime = false

    let pbAttrs: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: outputW,
        kCVPixelBufferHeightKey as String: outputH,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: writerInput,
        sourcePixelBufferAttributes: pbAttrs)
    writer.add(writerInput)

    var audioWriterInput: AVAssetWriterInput?
    if audioReaderOutput != nil {
        let aInput = AVAssetWriterInput(mediaType: .audio, outputSettings: nil)
        aInput.expectsMediaDataInRealTime = false
        writer.add(aInput)
        audioWriterInput = aInput
    }

    reader.startReading()
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)

    // Presentation-scale system cursor sprites with true hotspots. A custom
    // --cursor image (legacy) only overrides the arrow.
    let canvasLogicalW = Double(canvasW) / Double(scale)
    let cursorHeightLogical = motionProfile.cursorHeightFraction > 0
        ? min(max(canvasLogicalW * motionProfile.cursorHeightFraction, 40), 88)
        : Double(motionProfile.cursorSizeLogical)
    let cursorHeightPx = cursorHeightLogical * Double(scale)
    var spriteSet: [String: CursorSprite] = [:]
    if isMacOS {
        if let custom = cursorSprite {
            spriteSet["arrow"] = CursorSprite(image: custom, anchorX: 0.08, anchorY: 0.08)
        } else {
            spriteSet = buildSystemCursorSprites(cursorHeightPx: cursorHeightPx)
        }
        if spriteSet["arrow"] == nil, let fallback = generateDefaultCursor(size: Int(cursorHeightPx)) {
            spriteSet["arrow"] = CursorSprite(image: fallback, anchorX: 0.09, anchorY: 0.05)
        }
        print("  Cursor sprites: [\(spriteSet.keys.sorted().joined(separator: ", "))] at \(Int(cursorHeightLogical))px logical")
        if useAutoZoom {
            print("  Auto zoom regions: \(autoZoomRegions.count)")
            for region in autoZoomRegions {
                print(String(
                    format: "    zoom %.2fs → %.2fs (exit %.2fs) %.2fx%@",
                    region.fullStart, region.holdEnd, region.exitEnd,
                    region.scale, region.locked ? " locked" : ""))
            }
        }
    }
    var frameCount = 0

    let cornerRadius = 14.0 * Double(scale)

    // AVFoundation can surface a leading sample that ffmpeg's edit-list
    // handling hides, and it decodes to black — one dead frame that flashes
    // on every autoplay loop. Drop near-black frames in the first 250ms until
    // real content appears.
    var sawRealContent = false

    while let sampleBuffer = readerOutput.copyNextSampleBuffer() {
        guard CMSampleBufferGetNumSamples(sampleBuffer) > 0 else { continue }
        guard let sourceImage = imageFromSampleBuffer(sampleBuffer) else { continue }

        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        let timeSec = CMTimeGetSeconds(pts)

        if !sawRealContent {
            if timeSec < 0.25 && averageLuminance(of: sourceImage) < 40 {
                print(String(format: "  Dropped near-black lead frame @ %.3fs", timeSec))
                continue
            }
            sawRealContent = true
        }

        let cs = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(data: nil, width: canvasW, height: canvasH,
                                  bitsPerComponent: 8, bytesPerRow: canvasW * 4,
                                  space: cs,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { continue }

        if isMacOS {
            if let wallpaper = backgroundImage {
                drawBackgroundFill(ctx: ctx, image: wallpaper, canvasW: canvasW, canvasH: canvasH)
            } else {
                // Default: dark gradient background
                let gradientColors = [
                    CGColor(red: 0x1a/255, green: 0x1a/255, blue: 0x2e/255, alpha: 1),
                    CGColor(red: 0x0f/255, green: 0x0f/255, blue: 0x1a/255, alpha: 1)
                ] as CFArray
                guard let gradient = CGGradient(
                    colorsSpace: cs, colors: gradientColors, locations: [0, 1]) else { continue }
                ctx.drawLinearGradient(
                    gradient,
                    start: CGPoint(x: 0, y: canvasH),
                    end: CGPoint(x: 0, y: 0),
                    options: [])
            }

            // Window rect in canvas (padded)
            let windowRect = CGRect(x: paddingPx, y: paddingPx, width: videoWidth, height: videoHeight)
            // Create rounded-window image (for shadow to follow shape)
            guard let windowCtx = CGContext(data: nil, width: videoWidth, height: videoHeight,
                                            bitsPerComponent: 8, bytesPerRow: videoWidth * 4,
                                            space: cs,
                                            bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { continue }
            let winPath = CGPath(roundedRect: CGRect(x: 0, y: 0, width: Double(videoWidth), height: Double(videoHeight)),
                                cornerWidth: cornerRadius, cornerHeight: cornerRadius, transform: nil)
            windowCtx.saveGState()
            windowCtx.addPath(winPath)
            windowCtx.clip()
            windowCtx.draw(sourceImage, in: CGRect(x: 0, y: 0, width: videoWidth, height: videoHeight))
            windowCtx.restoreGState()
            guard let roundedWindow = windowCtx.makeImage() else { continue }

            // Draw window with macOS-style drop shadow (offset y:10, blur ~30px, black 40%)
            ctx.saveGState()
            ctx.setShadow(offset: CGSize(width: 0, height: -10), blur: 30,
                         color: CGColor(gray: 0, alpha: 0.4))
            ctx.draw(roundedWindow, in: windowRect)
            ctx.restoreGState()

            let (frame, prevFrame) = cursorAt(time: timeSec, in: timeline)
            var transform = ZoomTransform.identity

            if useAutoZoom {
                // Camera zoom: scale the whole composed frame with subpixel
                // interpolation (no crop rounding), then draw the pointer and
                // ripples through the same transform so they track the UI.
                transform = autoZoomCamera.transform(
                    at: timeSec, regions: autoZoomRegions,
                    cursorX: frame.x + paddingLogical, cursorY: frame.y + paddingLogical,
                    canvasW: canvasLogicalW, canvasH: Double(canvasH) / Double(scale),
                    profile: motionProfile)
                if transform.z > 1.0005, let baseImage = ctx.makeImage() {
                    let z = transform.z
                    let destX = -transform.srcMinX * Double(scale) * z
                    let destY = Double(canvasH) - (Double(canvasH) - transform.srcMinY * Double(scale)) * z
                    ctx.clear(CGRect(x: 0, y: 0, width: canvasW, height: canvasH))
                    ctx.interpolationQuality = .high
                    ctx.draw(baseImage, in: CGRect(
                        x: destX, y: destY,
                        width: Double(canvasW) * z, height: Double(canvasH) * z))
                }
            } else if let baseImage = ctx.makeImage(), !zoomKeyframes.isEmpty {
                // Legacy loupe/fullPage keyframe modes.
                let (zoom, focusX, focusY, kfMode) = zoomAt(
                    time: timeSec, in: zoomKeyframes,
                    canvasW: Double(canvasW), canvasH: Double(canvasH)
                )
                if let zoomed = applyZoom(
                    baseImage: baseImage, mode: kfMode,
                    zoom: zoom, focusX: focusX, focusY: focusY,
                    canvasW: canvasW, canvasH: canvasH, scale: scale, cs: cs,
                    profile: motionProfile
                ) {
                    ctx.clear(CGRect(x: 0, y: 0, width: canvasW, height: canvasH))
                    ctx.draw(zoomed, in: CGRect(x: 0, y: 0, width: canvasW, height: canvasH))
                }
            }

            // Cursor overlay (drawn in CG bottom-up coords, no context flip needed)
            if let sprite = spriteSet[frame.cursorType] ?? spriteSet["arrow"] {
                let cx = frame.x + paddingLogical
                let cy = frame.y + paddingLogical
                let px = (prevFrame?.x ?? frame.x) + paddingLogical
                let py = (prevFrame?.y ?? frame.y) + paddingLogical
                drawCursorSprite(
                    ctx: ctx, sprite: sprite,
                    x: cx, y: cy, velocity: frame.velocity,
                    prevX: px, prevY: py, scale: scale,
                    canvasHeight: canvasH, transform: transform,
                    opacity: frame.opacity,
                    cursorScale: cursorClickScale(
                        at: timeSec, clickEvents: clickEvents, profile: motionProfile
                    ),
                    profile: motionProfile)
            }

            drawClickRipples(
                ctx: ctx, clickEvents: clickEvents, currentTime: timeSec,
                paddingLogical: paddingLogical, scale: scale, canvasHeight: canvasH,
                transform: transform, cursorHeightPx: cursorHeightPx,
                profile: motionProfile)

            var outputImage = ctx.makeImage()

            // Draw hotkey label pill on top of everything
            if !hotkeyIntervals.isEmpty, var img = outputImage {
                for interval in hotkeyIntervals {
                    guard timeSec >= interval.startTime && timeSec <= interval.endTime else { continue }
                    let fadeIn = min((timeSec - interval.startTime) / 0.25, 1.0)
                    let fadeOut = min((interval.endTime - timeSec) / 0.25, 1.0)
                    let opacity = min(fadeIn, fadeOut)
                    if opacity > 0, let hotkeyCtx = CGContext(
                        data: nil, width: canvasW, height: canvasH,
                        bitsPerComponent: 8, bytesPerRow: canvasW * 4,
                        space: cs,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
                    ) {
                        hotkeyCtx.draw(img, in: CGRect(x: 0, y: 0, width: canvasW, height: canvasH))
                        drawHotkeyPill(ctx: hotkeyCtx, sourceImage: img, label: interval.label,
                                       canvasW: canvasW, canvasH: canvasH, scale: scale, opacity: opacity)
                        if let result = hotkeyCtx.makeImage() {
                            img = result
                        }
                    }
                }
                outputImage = img
            }

            guard let composited = outputImage else { continue }

            while !writerInput.isReadyForMoreMediaData {
                usleep(10_000)
            }

            if let pool = adaptor.pixelBufferPool,
               let pb = pixelBufferFromImage(composited, pool: pool) {
                adaptor.append(pb, withPresentationTime: pts)
            }
        } else if let deviceFrame = deviceFrame {
            // iOS with device frame — same compositing as iphone-frame.swift:
            // gradient background → mask-clipped video → device frame on top → tap indicators

            let frameRect = CGRect(
                x: paddingPx, y: canvasH - paddingPx - iosFrameH,
                width: iosFrameW, height: iosFrameH)
            let screenRect = CGRect(
                x: paddingPx + iosScreenX,
                y: canvasH - paddingPx - iosScreenY - iosScreenH,
                width: iosScreenW, height: iosScreenH)

            // 1. Dark gradient background
            let gradientColors = [
                CGColor(red: 0x1a/255, green: 0x1a/255, blue: 0x2e/255, alpha: 1),
                CGColor(red: 0x0f/255, green: 0x0f/255, blue: 0x1a/255, alpha: 1)
            ] as CFArray
            if let gradient = CGGradient(colorsSpace: cs, colors: gradientColors, locations: [0, 1]) {
                ctx.drawLinearGradient(gradient,
                    start: CGPoint(x: 0, y: canvasH), end: CGPoint(x: 0, y: 0), options: [])
            }

            // 2. Drop shadow behind device (drawn as the frame image with shadow enabled,
            //    so the shadow follows the actual device silhouette including Dynamic Island)
            ctx.saveGState()
            ctx.setShadow(offset: CGSize(width: 0, height: -8), blur: 40,
                         color: CGColor(gray: 0, alpha: 0.45))
            ctx.draw(deviceFrame, in: frameRect)
            ctx.restoreGState()

            // 3. Draw video clipped to the interior mask so it can't bleed outside rounded corners
            if let mask = interiorMask {
                ctx.saveGState()
                // The mask is at device-frame resolution — position it within the padded canvas
                ctx.clip(to: frameRect, mask: mask)
                ctx.draw(sourceImage, in: screenRect)
                ctx.restoreGState()
            } else {
                ctx.draw(sourceImage, in: screenRect)
            }

            // 4. Device frame on top (bezel, notch, buttons — its alpha hides everything underneath)
            ctx.draw(deviceFrame, in: frameRect)

            // Magnify the app/device before drawing the synthetic fingertip,
            // keeping the pointer scale stable just like the desktop path.
            if let baseImage = ctx.makeImage(), !zoomKeyframes.isEmpty {
                let (zoom, focusX, focusY, kfMode) = zoomAt(
                    time: timeSec, in: zoomKeyframes,
                    canvasW: Double(canvasW), canvasH: Double(canvasH)
                )
                if let zoomed = applyZoom(
                    baseImage: baseImage, mode: kfMode,
                    zoom: zoom, focusX: focusX, focusY: focusY,
                    canvasW: canvasW, canvasH: canvasH, scale: scale, cs: cs,
                    profile: motionProfile
                ) {
                    ctx.clear(CGRect(x: 0, y: 0, width: canvasW, height: canvasH))
                    ctx.draw(zoomed, in: CGRect(x: 0, y: 0, width: canvasW, height: canvasH))
                }
            }

            // 5. Touch cursor or legacy tap indicators
            let scriptW = Double(script.windowWidth ?? 402)
            let scriptH = Double(script.windowHeight ?? 874)

            if useCursorTimeline {
                let (frame, _) = cursorAt(time: timeSec, in: timeline)
                let cursorCanvasX = Double(paddingPx + iosScreenX) + frame.x * Double(iosScreenW) / scriptW
                let cursorCanvasY = Double(paddingPx + iosScreenY) + frame.y * Double(iosScreenH) / scriptH
                drawTouchCursor(ctx: ctx,
                                x: cursorCanvasX / Double(scale),
                                y: cursorCanvasY / Double(scale),
                                scale: scale, canvasHeight: canvasH, opacity: frame.opacity)

                drawClickRipplesIOS(
                    ctx: ctx, clickEvents: clickEvents, currentTime: timeSec,
                    screenOffsetX: paddingPx + iosScreenX, screenOffsetY: paddingPx + iosScreenY,
                    screenW: iosScreenW, screenH: iosScreenH,
                    scriptW: scriptW, scriptH: scriptH,
                    scale: scale, canvasHeight: canvasH)
            } else {
                ctx.saveGState()
                ctx.translateBy(x: 0, y: CGFloat(canvasH))
                ctx.scaleBy(x: 1, y: -1)
                for tap in tapEvents {
                    let elapsed = timeSec - tap.timestamp
                    guard elapsed >= 0 && elapsed < 0.3 else { continue }
                    let t = EasingCurve.easeOut.apply(elapsed / 0.3)
                    let radius = (8.0 + 16.0 * t) * Double(scale)
                    let alpha = 0.5 * (1.0 - t)
                    let tapCanvasX = Double(paddingPx + iosScreenX) + tap.x * Double(iosScreenW) / scriptW
                    let tapCanvasY = Double(paddingPx + iosScreenY) + tap.y * Double(iosScreenH) / scriptH
                    let rect = CGRect(x: tapCanvasX - radius, y: tapCanvasY - radius,
                                      width: radius * 2, height: radius * 2)
                    ctx.setStrokeColor(CGColor(gray: 0, alpha: CGFloat(alpha * 0.4)))
                    ctx.setLineWidth(2.0 * CGFloat(scale))
                    ctx.strokeEllipse(in: rect)
                    ctx.setFillColor(CGColor(gray: 1, alpha: CGFloat(alpha)))
                    ctx.fillEllipse(in: rect)
                }
                ctx.restoreGState()
            }

            let outputImage = ctx.makeImage()
            guard let composited = outputImage else { continue }
            while !writerInput.isReadyForMoreMediaData { usleep(10_000) }
            if let pool = adaptor.pixelBufferPool,
               let pb = pixelBufferFromImage(composited, pool: pool) {
                adaptor.append(pb, withPresentationTime: pts)
            }
        } else {
            // iOS without device frame
            ctx.draw(sourceImage, in: CGRect(x: 0, y: 0, width: videoWidth, height: videoHeight))

            if useCursorTimeline {
                let (frame, _) = cursorAt(time: timeSec, in: timeline)
                drawTouchCursor(ctx: ctx,
                                x: frame.x, y: frame.y,
                                scale: scale, canvasHeight: canvasH, opacity: frame.opacity)
                drawClickRipples(
                    ctx: ctx, clickEvents: clickEvents, currentTime: timeSec,
                    paddingLogical: 0, scale: scale, canvasHeight: videoHeight,
                    profile: motionProfile)
            } else {
                ctx.saveGState()
                ctx.translateBy(x: 0, y: CGFloat(videoHeight))
                ctx.scaleBy(x: 1, y: -1)
                drawTapIndicators(ctx: ctx, taps: tapEvents, currentTime: timeSec,
                                  scale: scale, videoHeight: videoHeight)
                ctx.restoreGState()
            }

            guard let composited = ctx.makeImage() else { continue }
            while !writerInput.isReadyForMoreMediaData { usleep(10_000) }
            if let pool = adaptor.pixelBufferPool,
               let pb = pixelBufferFromImage(composited, pool: pool) {
                adaptor.append(pb, withPresentationTime: pts)
            }
        }

        frameCount += 1
        if frameCount % 120 == 0 {
            print("  Processed \(frameCount) frames (\(String(format: "%.1f", timeSec))s)...")
            fflush(stdout)
        }
    }

    writerInput.markAsFinished()

    // Drain any remaining audio samples
    if let audioOutput = audioReaderOutput, let audioInput = audioWriterInput {
        while let audioBuf = audioOutput.copyNextSampleBuffer() {
            while !audioInput.isReadyForMoreMediaData { usleep(10_000) }
            audioInput.append(audioBuf)
        }
        audioInput.markAsFinished()
    }

    let semaphore = DispatchSemaphore(value: 0)
    writer.finishWriting { semaphore.signal() }
    semaphore.wait()

    reader.cancelReading()

    let fileSize = (try? FileManager.default.attributesOfItem(atPath: outputPath)[.size] as? Int) ?? 0
    let sizeMB = String(format: "%.1f", Double(fileSize) / (1024 * 1024))
    print("  Overlay complete: \(frameCount) frames, \(outputW)x\(outputH) -> \(outputPath) (\(sizeMB)MB)")
    fflush(stdout)
}

// MARK: - Entry Point

@main
struct CursorOverlay {
    static func main() {
        let args = CommandLine.arguments
        guard args.count >= 4 else {
            print("Usage: cursor-overlay <raw.mp4> <action-script.json> <output.mp4> [--cursor <cursor.png>] [--positions <positions.json>] [--timings <timing.json>] [--frame <device-frame.png>] [--background <wallpaper>] [--zoom-mode auto|fullPage|loupe|none] [--motion-profile showcase|classic]")
            exit(1)
        }

        let inputPath = args[1]
        let scriptPath = args[2]
        let outputPath = args[3]

        var cursorPath: String? = nil
        if let idx = args.firstIndex(of: "--cursor"), idx + 1 < args.count {
            cursorPath = args[idx + 1]
        }

        var positionsPath: String? = nil
        if let idx = args.firstIndex(of: "--positions"), idx + 1 < args.count {
            positionsPath = args[idx + 1]
        }

        var framePath: String? = nil
        if let idx = args.firstIndex(of: "--frame"), idx + 1 < args.count {
            framePath = args[idx + 1]
        }
        var timingsPath: String? = nil
        if let idx = args.firstIndex(of: "--timings"), idx + 1 < args.count {
            timingsPath = args[idx + 1]
        }

        guard let script = loadScript(at: scriptPath) else { exit(1) }

        let sprite = loadCursorSprite(path: cursorPath)
        if cursorPath != nil && sprite == nil {
            print("WARNING: Failed to load cursor sprite, using generated default")
        }

        let deviceFrame = loadCursorSprite(path: framePath)
        if framePath != nil && deviceFrame == nil {
            print("WARNING: Failed to load device frame from \(framePath!)")
        } else if deviceFrame != nil {
            print("  Device frame: \(deviceFrame!.width)x\(deviceFrame!.height)")
        }

        var resolvedPositions: [Int: CGPoint] = [:]
        if let pp = positionsPath {
            resolvedPositions = loadPositionLog(at: pp)
            if resolvedPositions.isEmpty {
                print("WARNING: Position log at \(pp) is empty or unreadable")
            }
        } else {
            let autoPath = inputPath.replacingOccurrences(of: ".mp4", with: "-positions.json")
            let autoPositions = loadPositionLog(at: autoPath)
            if !autoPositions.isEmpty {
                resolvedPositions = autoPositions
                print("  Auto-loaded position log: \(autoPath)")
            }
        }

        var actionTimings: [Int: ActionTimingLogEntry] = [:]
        if let tp = timingsPath {
            actionTimings = loadActionTimingLog(at: tp)
            if actionTimings.isEmpty {
                print("WARNING: Timing log at \(tp) is empty or unreadable")
            }
        } else {
            let autoPath = inputPath.replacingOccurrences(of: ".mp4", with: "-timing.json")
            let autoTimings = loadActionTimingLog(at: autoPath)
            if !autoTimings.isEmpty {
                actionTimings = autoTimings
                print("  Auto-loaded timing log: \(autoPath)")
            }
        }

        var zoomMode: ZoomMode = .auto
        if let idx = args.firstIndex(of: "--zoom-mode"), idx + 1 < args.count {
            guard let parsed = ZoomMode(rawValue: args[idx + 1]) else {
                print("ERROR: Invalid zoom mode '\(args[idx + 1])'. Use 'auto', 'fullPage', 'loupe', or 'none'.")
                exit(1)
            }
            zoomMode = parsed
        }

        var backgroundPath: String? = nil
        if let idx = args.firstIndex(of: "--background"), idx + 1 < args.count {
            backgroundPath = args[idx + 1]
        }
        let backgroundImage = loadBackgroundImage(path: backgroundPath)
        if backgroundPath != nil {
            if backgroundImage != nil {
                print("  Background: \(backgroundPath!)")
            } else {
                print("WARNING: Failed to load background from \(backgroundPath!)")
            }
        }

        var cursorPreDelay: TimeInterval = 0.5
        if let idx = args.firstIndex(of: "--pre-delay"), idx + 1 < args.count {
            cursorPreDelay = Double(args[idx + 1]) ?? 0.5
        }

        var motionProfileName: MotionProfileName = .showcase
        if let idx = args.firstIndex(of: "--motion-profile"), idx + 1 < args.count {
            guard let parsed = MotionProfileName(rawValue: args[idx + 1]) else {
                print("ERROR: Invalid motion profile '\(args[idx + 1])'. Use 'showcase' or 'classic'.")
                exit(1)
            }
            motionProfileName = parsed
        }
        let motionProfile = CursorMotionProfile.named(motionProfileName)

        print("Cursor overlay processing... (zoom: \(zoomMode.rawValue), motion: \(motionProfileName.rawValue), pre-delay: \(cursorPreDelay)s)")
        fflush(stdout)
        processVideo(inputPath: inputPath, outputPath: outputPath,
                     script: script, cursorSprite: sprite, deviceFrame: deviceFrame,
                     resolvedPositions: resolvedPositions, actionTimings: actionTimings,
                     zoomMode: zoomMode, backgroundImage: backgroundImage,
                     cursorPreDelay: cursorPreDelay, motionProfile: motionProfile)
    }
}
