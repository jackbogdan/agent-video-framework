// Karaoke / Subtitle Overlay Post-Processor
// Burns word-level highlighted captions (karaoke) or plain white text
// (subtitles) onto a video using timing data from ElevenLabs TTS character
// alignment.
//
// Compile (with recording-models.swift):
//   swiftc Comms/Scripts/recording-models.swift Comms/Scripts/karaoke-overlay.swift \
//         -o .build/recording/karaoke-overlay -parse-as-library -O
//
// Usage:
//   karaoke-overlay <input.mp4> <output.mp4>
//       --manifest <manifest.json> --segment-map <segment-map.json>
//       --timings <timing.json> [--style brand|minimal|bold]
//       [--mode karaoke|subtitles] [--script <recording-script.json>]

import AVFoundation
import CoreGraphics
import CoreImage
import CoreText
import Foundation

// MARK: - Overlay Mode

enum OverlayMode: String {
    case karaoke
    case subtitles
}

// MARK: - Style Presets

enum KaraokeStyle: String {
    case brand, minimal, bold

    var fontName: String {
        switch self {
        case .brand: return ".AppleSystemUIFontRounded-Semibold"
        case .minimal: return ".AppleSystemUIFont-Medium"
        case .bold: return ".AppleSystemUIFontRounded-Bold"
        }
    }

    func fontSize(scale: Int) -> CGFloat {
        let base: CGFloat = switch self {
        case .brand: 44
        case .minimal: 37
        case .bold: 49
        }
        return base * CGFloat(scale)
    }

    var textColor: CGColor {
        CGColor(gray: 1, alpha: 1)
    }

    var activeTextColor: CGColor {
        switch self {
        case .brand: return CGColor(gray: 1, alpha: 1)
        case .minimal: return CGColor(gray: 1, alpha: 1)
        case .bold: return CGColor(gray: 1, alpha: 1)
        }
    }

    var activeBackgroundColor: CGColor {
        switch self {
        case .brand:
            return CGColor(red: 0x7C / 255.0, green: 0x3A / 255.0, blue: 0xED / 255.0, alpha: 0.9)
        case .minimal:
            return CGColor(gray: 1, alpha: 0.2)
        case .bold:
            return CGColor(red: 0xF5 / 255.0, green: 0x9E / 255.0, blue: 0x0B / 255.0, alpha: 0.95)
        }
    }

    var pastTextOpacity: CGFloat {
        switch self {
        case .brand: return 0.55
        case .minimal: return 0.5
        case .bold: return 0.6
        }
    }

    var futureTextOpacity: CGFloat {
        switch self {
        case .brand: return 0.85
        case .minimal: return 0.7
        case .bold: return 0.8
        }
    }

    func pillCornerRadius(scale: Int) -> CGFloat {
        switch self {
        case .brand: return 12 * CGFloat(scale)
        case .minimal: return 8 * CGFloat(scale)
        case .bold: return 14 * CGFloat(scale)
        }
    }

    func pillPadding(scale: Int) -> (h: CGFloat, v: CGFloat) {
        let s = CGFloat(scale)
        switch self {
        case .brand: return (6 * s, 6 * s)
        case .minimal: return (4 * s, 4 * s)
        case .bold: return (8 * s, 8 * s)
        }
    }

    /// Semi-transparent tint drawn on top of the blurred backdrop.
    var lineBackgroundTint: CGColor? {
        switch self {
        case .brand: return CGColor(gray: 0, alpha: 0.45)
        case .minimal: return nil
        case .bold: return CGColor(gray: 0, alpha: 0.5)
        }
    }

    /// Gaussian blur radius for the backdrop behind text (in points, pre-scale).
    var blurRadius: CGFloat {
        switch self {
        case .brand: return 80
        case .minimal: return 60
        case .bold: return 90
        }
    }

    func lineCornerRadius(scale: Int) -> CGFloat {
        16 * CGFloat(scale)
    }

    func linePadding(scale: Int) -> (h: CGFloat, v: CGFloat) {
        let s = CGFloat(scale)
        return (12 * s, 12 * s)
    }

    func bottomMargin(scale: Int) -> CGFloat {
        200 * CGFloat(scale)
    }

    func wordSpacing(scale: Int) -> CGFloat {
        10 * CGFloat(scale)
    }
}

// MARK: - Caption Pages (TikTok-style)
//
// A "page" is a group of words shown together on screen. Words within a page
// are highlighted one at a time as they're spoken. The page stays visible from
// when its first word starts until the next page begins (or narration ends).
// This avoids the flicker/fade problems of per-line transitions.

struct CaptionPage {
    /// Each inner array is one visual line of words. Karaoke pages have one
    /// line; subtitle pages have two.
    let lines: [[WordTiming]]
    /// Flattened view of all words across all lines.
    var words: [WordTiming] { lines.flatMap { $0 } }
    /// When this page appears (first word's start time).
    let startTime: Double
    /// When the last word on this page finishes being spoken.
    let endTime: Double
    /// When this page should be replaced by the next (or hidden).
    /// For consecutive pages, this equals the next page's startTime.
    /// For the last page in a segment, this adds a hold duration.
    var displayEndTime: Double
}

/// Groups words into single-line pages, each fitting within `maxCharsPerLine`.
/// Consecutive pages within the same narration segment transition instantly
/// (no gap). A hold of 0.8s is added after the final page.
func groupIntoPages(_ words: [WordTiming], maxCharsPerLine: Int = 35) -> [CaptionPage] {
    var pages: [CaptionPage] = []
    var currentWords: [WordTiming] = []
    var currentLen = 0

    for word in words {
        let wordLen = word.word.count
        let separator = currentWords.isEmpty ? 0 : 1
        if currentLen + separator + wordLen > maxCharsPerLine && !currentWords.isEmpty {
            pages.append(CaptionPage(
                lines: [currentWords],
                startTime: currentWords.first!.startTime,
                endTime: currentWords.last!.endTime,
                displayEndTime: currentWords.last!.endTime))
            currentWords = []
            currentLen = 0
        }
        currentWords.append(word)
        currentLen += (currentLen > 0 ? 1 : 0) + wordLen
    }
    if !currentWords.isEmpty {
        pages.append(CaptionPage(
            lines: [currentWords],
            startTime: currentWords.first!.startTime,
            endTime: currentWords.last!.endTime,
            displayEndTime: currentWords.last!.endTime))
    }

    // Chain consecutive pages: each page stays visible until the next starts.
    // The last page holds for 0.8s after its final word.
    for i in 0..<pages.count {
        if i + 1 < pages.count {
            pages[i].displayEndTime = pages[i + 1].startTime
        } else {
            pages[i].displayEndTime = pages[i].endTime + 0.8
        }
    }

    return pages
}

/// Merges consecutive single-line pages into two-line pages. This halves the
/// number of page transitions, which is ideal for subtitles mode where
/// word-level highlighting isn't needed and fewer fades look cleaner.
func mergeIntoTwoLinePages(_ singleLinePages: [CaptionPage]) -> [CaptionPage] {
    var merged: [CaptionPage] = []
    var i = 0
    while i < singleLinePages.count {
        let first = singleLinePages[i]
        if i + 1 < singleLinePages.count {
            let second = singleLinePages[i + 1]
            merged.append(CaptionPage(
                lines: first.lines + second.lines,
                startTime: first.startTime,
                endTime: second.endTime,
                displayEndTime: second.displayEndTime))
            i += 2
        } else {
            merged.append(first)
            i += 1
        }
    }

    // Re-chain: each merged page stays visible until the next one starts.
    for j in 0..<merged.count {
        if j + 1 < merged.count {
            merged[j].displayEndTime = merged[j + 1].startTime
        } else {
            merged[j].displayEndTime = merged[j].endTime + 0.8
        }
    }

    return merged
}

// MARK: - Blur Helpers

private let ciContext = CIContext(options: [.useSoftwareRenderer: false])

/// Applies a Gaussian blur to a rectangular region of `sourceImage`, returning
/// a CGImage of the blurred region. The `rect` is in CoreGraphics coordinates
/// (origin bottom-left), matching the drawing context.
func blurredRegion(of sourceImage: CGImage, rect: CGRect, radius: CGFloat, imageHeight: Int) -> CGImage? {
    let ciInput = CIImage(cgImage: sourceImage)
    let clamped = ciInput.clampedToExtent()

    guard let blur = CIFilter(name: "CIGaussianBlur") else { return nil }
    blur.setValue(clamped, forKey: kCIInputImageKey)
    blur.setValue(radius, forKey: kCIInputRadiusKey)
    guard let blurred = blur.outputImage else { return nil }

    // CIImage from CGImage has origin at bottom-left, same as our CG context,
    // so `rect` can be used directly.
    return ciContext.createCGImage(blurred, from: rect)
}

// MARK: - Core Text Helpers

func createCTFont(name: String, size: CGFloat) -> CTFont {
    // Try system font names first, fall back to system default
    if let font = CTFontCreateWithName(name as CFString, size, nil) as CTFont? {
        return font
    }
    return CTFontCreateWithName(".AppleSystemUIFont" as CFString, size, nil)
}

func measureWord(_ word: String, font: CTFont) -> CGFloat {
    let attrs: [CFString: Any] = [
        kCTFontAttributeName: font,
    ]
    let attrStr = CFAttributedStringCreate(nil, word as CFString, attrs as CFDictionary)!
    let line = CTLineCreateWithAttributedString(attrStr)
    let bounds = CTLineGetBoundsWithOptions(line, .useOpticalBounds)
    return ceil(bounds.width)
}

// MARK: - Karaoke Drawing

struct WordLayout {
    let word: WordTiming
    let x: CGFloat
    let width: CGFloat
}

struct LineLayout {
    let layouts: [WordLayout]
    let totalWidth: CGFloat
    let y: CGFloat
}

/// Finds the active page for the current time and draws it.
/// Pages fade in/out over short durations. In karaoke mode, the active word
/// gets a highlight pill. In subtitles mode, all text is white with no pill.
/// Multi-line pages stack lines vertically within a single blurred backdrop.
private let pageFadeDuration: Double = 0.2

func drawKaraokeSubtitle(
    ctx: CGContext, sourceImage: CGImage,
    pages: [CaptionPage], currentTime: Double,
    style: KaraokeStyle, mode: OverlayMode,
    canvasWidth: Int, canvasHeight: Int, scale: Int
) {
    let font = createCTFont(name: style.fontName, size: style.fontSize(scale: scale))
    let spacing = style.wordSpacing(scale: scale)
    let pillPad = style.pillPadding(scale: scale)
    let pillRadius = style.pillCornerRadius(scale: scale)
    let linePad = style.linePadding(scale: scale)
    let lineRadius = style.lineCornerRadius(scale: scale)
    let bottomMargin = style.bottomMargin(scale: scale)
    let lineGap: CGFloat = 6 * CGFloat(scale)

    var activePage: CaptionPage?
    for page in pages {
        if currentTime >= page.startTime && currentTime < page.displayEndTime + pageFadeDuration {
            activePage = page
            break
        }
    }
    guard let page = activePage else { return }

    let elapsed = currentTime - page.startTime
    let remaining = page.displayEndTime - currentTime
    let fadeIn = min(1.0, elapsed / pageFadeDuration)
    let fadeOut = remaining >= 0 ? 1.0 : max(0.0, 1.0 + remaining / pageFadeDuration)
    let pageAlpha = min(fadeIn, fadeOut)

    let fontAscent = CTFontGetAscent(font)
    let fontDescent = CTFontGetDescent(font)
    let fontHeight = fontAscent + fontDescent
    let numLines = page.lines.count

    // Measure each line and compute per-line layouts
    var lineLayouts: [LineLayout] = []
    var maxLineWidth: CGFloat = 0

    for (lineIdx, lineWords) in page.lines.enumerated() {
        var layouts: [WordLayout] = []
        var w: CGFloat = 0
        for (i, word) in lineWords.enumerated() {
            let wordW = measureWord(word.word, font: font)
            if i > 0 { w += spacing }
            layouts.append(WordLayout(word: word, x: w, width: wordW))
            w += wordW
        }
        // Lines stack bottom-up: line 0 is topmost visually (highest y).
        let lineY = bottomMargin + CGFloat(numLines - 1 - lineIdx) * (fontHeight + lineGap)
        lineLayouts.append(LineLayout(layouts: layouts, totalWidth: w, y: lineY))
        maxLineWidth = max(maxLineWidth, w)
    }

    let totalHeight = CGFloat(numLines) * fontHeight + CGFloat(max(0, numLines - 1)) * lineGap
    let bgX = (CGFloat(canvasWidth) - maxLineWidth) / 2.0 - linePad.h
    let bgY = bottomMargin - linePad.v
    let bgRect = CGRect(
        x: bgX, y: bgY,
        width: maxLineWidth + linePad.h * 2,
        height: totalHeight + linePad.v * 2)
    let bgPath = CGPath(roundedRect: bgRect, cornerWidth: lineRadius, cornerHeight: lineRadius, transform: nil)

    ctx.saveGState()
    ctx.setAlpha(CGFloat(pageAlpha))
    ctx.beginTransparencyLayer(auxiliaryInfo: nil)

    // Blurred backdrop clipped to the rounded pill
    let blurR = style.blurRadius * CGFloat(scale)
    if let blurredPill = blurredRegion(of: sourceImage, rect: bgRect, radius: blurR, imageHeight: canvasHeight) {
        ctx.saveGState()
        ctx.addPath(bgPath)
        ctx.clip()
        ctx.draw(blurredPill, in: bgRect)
        ctx.restoreGState()
    }

    // Dark tint on top for contrast
    if let tint = style.lineBackgroundTint {
        ctx.setFillColor(tint)
        ctx.addPath(bgPath)
        ctx.fillPath()
    }

    // Draw words per line, centered horizontally within the pill
    for ll in lineLayouts {
        let lineX = (CGFloat(canvasWidth) - ll.totalWidth) / 2.0

        for layout in ll.layouts {
            let wordX = lineX + layout.x
            let word = layout.word

            let color: CGColor
            let alpha: CGFloat

            switch mode {
            case .karaoke:
                let isActive = currentTime >= word.startTime && currentTime < word.endTime
                let isPast = currentTime >= word.endTime

                if isActive {
                    let pillRect = CGRect(
                        x: wordX - pillPad.h,
                        y: ll.y - pillPad.v,
                        width: layout.width + pillPad.h * 2,
                        height: fontHeight + pillPad.v * 2)
                    let pillPath = CGPath(roundedRect: pillRect, cornerWidth: pillRadius, cornerHeight: pillRadius, transform: nil)
                    ctx.setFillColor(style.activeBackgroundColor)
                    ctx.addPath(pillPath)
                    ctx.fillPath()
                }

                if isActive {
                    color = style.activeTextColor
                    alpha = 1.0
                } else if isPast {
                    color = style.textColor
                    alpha = style.pastTextOpacity
                } else {
                    color = style.textColor
                    alpha = style.futureTextOpacity
                }

            case .subtitles:
                color = CGColor(gray: 1, alpha: 1)
                alpha = 1.0
            }

            let attrs: [CFString: Any] = [
                kCTFontAttributeName: font,
                kCTForegroundColorAttributeName: color,
            ]
            let attrStr = CFAttributedStringCreate(nil, word.word as CFString, attrs as CFDictionary)!
            let ctLine = CTLineCreateWithAttributedString(attrStr)

            ctx.saveGState()
            ctx.setAlpha(alpha)
            ctx.textPosition = CGPoint(x: wordX, y: ll.y + fontDescent)
            CTLineDraw(ctLine, ctx)
            ctx.restoreGState()
        }
    }

    ctx.endTransparencyLayer()
    ctx.restoreGState()
}

// MARK: - Pixel Buffer Helpers (same as cursor-overlay)

func karaokePixelBufferFromImage(_ image: CGImage, pool: CVPixelBufferPool) -> CVPixelBuffer? {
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

func karaokeImageFromSampleBuffer(_ sampleBuffer: CMSampleBuffer) -> CGImage? {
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

// MARK: - Main Processing Pipeline

func processKaraokeVideo(
    inputPath: String, outputPath: String,
    allPages: [CaptionPage],
    style: KaraokeStyle, mode: OverlayMode
) {
    let inputURL = URL(fileURLWithPath: inputPath)
    let outputURL = URL(fileURLWithPath: outputPath)

    let asset = AVURLAsset(url: inputURL)

    guard let videoTrack = asset.tracks(withMediaType: .video).first else {
        print("ERROR: No video track in \(inputPath)")
        exit(1)
    }

    let naturalSize = videoTrack.naturalSize
    let videoWidth = Int(naturalSize.width)
    let videoHeight = Int(naturalSize.height)
    let frameRate = videoTrack.nominalFrameRate
    let maxDimension = max(videoWidth, videoHeight)
    let scale = maxDimension > 2000 ? 2 : 1

    print("  Video: \(videoWidth)x\(videoHeight) @ \(Int(frameRate))fps")
    print("  Style: \(style.rawValue)")
    print("  Caption pages: \(allPages.count)")
    fflush(stdout)

    // Video reader — dedicated to video frames only
    guard let videoReader = try? AVAssetReader(asset: asset) else {
        print("ERROR: Cannot create video reader"); exit(1)
    }
    let readerSettings: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA
    ]
    let readerOutput = AVAssetReaderTrackOutput(track: videoTrack, outputSettings: readerSettings)
    readerOutput.alwaysCopiesSampleData = false
    videoReader.add(readerOutput)

    // Audio reader — separate to avoid blocking the video pipeline
    let audioTrack = asset.tracks(withMediaType: .audio).first
    var audioReader: AVAssetReader?
    var audioReaderOutput: AVAssetReaderTrackOutput?
    if let audio = audioTrack {
        audioReader = try? AVAssetReader(asset: asset)
        let audioOutput = AVAssetReaderTrackOutput(track: audio, outputSettings: nil)
        audioOutput.alwaysCopiesSampleData = false
        audioReader?.add(audioOutput)
        audioReaderOutput = audioOutput
    }

    // Writer
    try? FileManager.default.removeItem(at: outputURL)
    guard let writer = try? AVAssetWriter(outputURL: outputURL, fileType: .mp4) else {
        print("ERROR: Cannot create asset writer"); exit(1)
    }

    let writerSettings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: videoWidth,
        AVVideoHeightKey: videoHeight,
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
        kCVPixelBufferWidthKey as String: videoWidth,
        kCVPixelBufferHeightKey as String: videoHeight,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(
        assetWriterInput: writerInput,
        sourcePixelBufferAttributes: pbAttrs)
    writer.add(writerInput)

    var audioWriterInput: AVAssetWriterInput?
    if let audio = audioTrack {
        let formatHint = audio.formatDescriptions.first as! CMFormatDescription?
        let aInput = AVAssetWriterInput(mediaType: .audio, outputSettings: nil, sourceFormatHint: formatHint)
        aInput.expectsMediaDataInRealTime = false
        writer.add(aInput)
        audioWriterInput = aInput
    }

    videoReader.startReading()
    if videoReader.status != .reading {
        print("ERROR: Video reader failed to start: \(videoReader.error?.localizedDescription ?? "unknown")")
        exit(1)
    }
    audioReader?.startReading()
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)

    // Process video frames
    var frameCount = 0

    while let sampleBuffer = readerOutput.copyNextSampleBuffer() {
        guard CMSampleBufferGetNumSamples(sampleBuffer) > 0 else { continue }
        guard let sourceImage = karaokeImageFromSampleBuffer(sampleBuffer) else { continue }

        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        let timeSec = CMTimeGetSeconds(pts)

        let cs = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(data: nil, width: videoWidth, height: videoHeight,
                                  bitsPerComponent: 8, bytesPerRow: videoWidth * 4,
                                  space: cs,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue) else { continue }

        ctx.draw(sourceImage, in: CGRect(x: 0, y: 0, width: videoWidth, height: videoHeight))

        drawKaraokeSubtitle(
            ctx: ctx, sourceImage: sourceImage,
            pages: allPages, currentTime: timeSec,
            style: style, mode: mode,
            canvasWidth: videoWidth, canvasHeight: videoHeight,
            scale: scale)

        guard let composited = ctx.makeImage() else { continue }

        while !writerInput.isReadyForMoreMediaData {
            usleep(10_000)
        }

        if let pool = adaptor.pixelBufferPool,
           let pb = karaokePixelBufferFromImage(composited, pool: pool) {
            adaptor.append(pb, withPresentationTime: pts)
        }

        frameCount += 1
        if frameCount % 120 == 0 {
            print("  Processed \(frameCount) frames (\(String(format: "%.1f", timeSec))s)...")
            fflush(stdout)
        }
    }

    if videoReader.status == .failed {
        print("ERROR: Video reader failed: \(videoReader.error?.localizedDescription ?? "unknown")")
    }

    writerInput.markAsFinished()

    // Copy audio through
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

    videoReader.cancelReading()
    audioReader?.cancelReading()

    let fileSize = (try? FileManager.default.attributesOfItem(atPath: outputPath)[.size] as? Int) ?? 0
    let sizeMB = String(format: "%.1f", Double(fileSize) / (1024 * 1024))
    print("  Overlay complete: \(frameCount) frames -> \(outputPath) (\(sizeMB)MB)")
    fflush(stdout)
}

// MARK: - Entry Point

@main
struct KaraokeOverlay {
    static func main() {
        let args = CommandLine.arguments
        guard args.count >= 3 else {
            print("Usage: karaoke-overlay <input.mp4> <output.mp4>")
            print("         --manifest <manifest.json> --segment-map <segment-map.json>")
            print("         --timings <timing.json> [--style brand|minimal|bold]")
            print("         [--mode karaoke|subtitles] [--script <recording-script.json>]")
            exit(1)
        }

        let inputPath = args[1]
        let outputPath = args[2]

        func argValue(_ flag: String) -> String? {
            guard let idx = args.firstIndex(of: flag), idx + 1 < args.count else { return nil }
            return args[idx + 1]
        }

        guard let manifestPath = argValue("--manifest") else {
            print("ERROR: --manifest is required")
            exit(1)
        }

        let segmentMapPath = argValue("--segment-map")
        let timingsPath = argValue("--timings")
        let scriptPath = argValue("--script")
        let styleName = argValue("--style") ?? "brand"
        let modeName = argValue("--mode") ?? "karaoke"

        let style = KaraokeStyle(rawValue: styleName) ?? {
            print("WARNING: Unknown style '\(styleName)', falling back to 'brand'")
            return .brand
        }()

        let mode = OverlayMode(rawValue: modeName) ?? {
            print("WARNING: Unknown mode '\(modeName)', falling back to 'karaoke'")
            return .karaoke
        }()

        // Load manifest
        guard let manifest = NarrationManifest.load(from: manifestPath) else {
            print("ERROR: Cannot load manifest from \(manifestPath)")
            exit(1)
        }

        let clipsWithAlignment = manifest.clips.filter { $0.alignment != nil }
        print("\(mode == .karaoke ? "Karaoke" : "Subtitle") overlay processing...")
        print("  Manifest: \(manifest.clips.count) clips (\(clipsWithAlignment.count) with alignment)")
        print("  Mode: \(mode.rawValue)")

        if clipsWithAlignment.isEmpty {
            print("ERROR: No clips have alignment data. Re-run narrate-tts to generate alignment.")
            print("  Cached clips won't have alignment data — delete the clips directory and re-run.")
            exit(1)
        }

        // Load segment map
        var segmentMap: [SegmentBoundary] = []
        if let path = segmentMapPath, let map = loadSegmentMap(at: path) {
            segmentMap = map
            print("  Segment map: \(segmentMap.count) segments")
        }

        // Load action timings
        var actionTimings: [Int: ActionTimingLogEntry] = [:]
        if let path = timingsPath {
            actionTimings = loadActionTimingLog(at: path)
            print("  Action timings: \(actionTimings.count) entries")
        }

        // Load original script for segment reconstruction if needed
        if segmentMap.isEmpty, let path = scriptPath, let script = loadScript(at: path) {
            if let segments = script.segments {
                let segmentGap = manifest.segmentGap
                var cursor = 1  // skip INTRO_PAD wait
                for (i, seg) in segments.enumerated() {
                    if i > 0 && segmentGap > 0.01 { cursor += 1 }
                    let first = cursor
                    let clip = manifest.clips.first { $0.index == i }
                    let clipDur = clip?.duration ?? 0
                    let timing = seg.resolvedTiming
                    if timing == .before && clipDur > 0 { cursor += 1 }
                    cursor += seg.actions.count
                    let actionsDur = seg.actions.reduce(0.0) { $0 + $1.resolvedDuration }
                    if timing == .during && clipDur - actionsDur > 0.1 { cursor += 1 }
                    segmentMap.append(SegmentBoundary(
                        segmentIndex: i, firstActionIndex: first,
                        lastActionIndex: cursor - 1, timing: timing.rawValue))
                }
                print("  Reconstructed segment map: \(segmentMap.count) segments")
            }
        }

        // Compute setup offset: native recorders include setupActions in the
        // timing log (indices start at setupActions.count), but the web
        // recorder runs setup off-camera (indices start at 0). Auto-detect
        // by checking the minimum timing index.
        var setupOffset = 0
        if let path = scriptPath, let script = loadScript(at: path) {
            let nSetup = script.setupActions?.count ?? 0
            if nSetup > 0 {
                let minIdx = actionTimings.keys.min() ?? 0
                if minIdx >= nSetup {
                    setupOffset = nSetup
                }
            }
        }
        if setupOffset > 0 {
            print("  Setup action offset: \(setupOffset)")
        }

        // Resolve word timelines
        let timelines = resolveWordTimelines(
            manifest: manifest, segmentMap: segmentMap,
            actionTimings: actionTimings, setupOffset: setupOffset)

        // Convert to caption pages with video-global timing.
        // For subtitles mode, consecutive single-line pages are merged into
        // two-line pages so there are fewer transitions.
        var allPages: [CaptionPage] = []
        for timeline in timelines {
            let offsetWords = timeline.words.map { w in
                WordTiming(
                    word: w.word,
                    startTime: w.startTime + timeline.videoStartTime,
                    endTime: w.endTime + timeline.videoStartTime)
            }
            var pages = groupIntoPages(offsetWords)
            if mode == .subtitles {
                pages = mergeIntoTwoLinePages(pages)
            }
            allPages.append(contentsOf: pages)
        }

        allPages.sort { $0.startTime < $1.startTime }

        // Chain pages across segments: if two pages are close together (<1s gap),
        // the earlier page stays visible until the next one starts.
        for i in 0..<allPages.count {
            if i + 1 < allPages.count {
                let gap = allPages[i + 1].startTime - allPages[i].endTime
                if gap < 1.0 {
                    allPages[i].displayEndTime = allPages[i + 1].startTime
                }
            }
        }

        print("  Total caption pages: \(allPages.count)")
        for (i, page) in allPages.enumerated() {
            let text = page.words.map(\.word).joined(separator: " ")
            print("    [\(i)] \(String(format: "%.1f", page.startTime))-\(String(format: "%.1f", page.displayEndTime))s: \"\(text.prefix(60))\"")
        }

        processKaraokeVideo(
            inputPath: inputPath, outputPath: outputPath,
            allPages: allPages, style: style, mode: mode)
    }
}
