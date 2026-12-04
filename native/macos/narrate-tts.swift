// narrate-tts.swift
// Audio-first narration pipeline: generates per-segment TTS clips and a manifest.
// The manifest (with measured durations) drives downstream recording timing.
//
// Usage:
//   narrate-tts <recording-script.json> <clips-dir>
//
// Outputs:
//   <clips-dir>/manifest.json   Clip manifest with measured durations
//   <clips-dir>/seg_0.mp3       Per-segment TTS audio files
//   <clips-dir>/seg_1.mp3       ...
//
// Compiled together with recording-models.swift (shares RecordingScript, etc.)

import Foundation

// MARK: - ElevenLabs API

struct ElevenLabsTimestampResponse: Codable {
    let audio_base64: String
    let alignment: Alignment?

    struct Alignment: Codable {
        let characters: [String]
        let character_start_times_seconds: [Double]
        let character_end_times_seconds: [Double]
    }
}

func callElevenLabsTTS(text: String, voiceId: String, modelId: String, apiKey: String) -> (audioData: Data, duration: Double, alignment: CharacterAlignment?)? {
    let url = URL(string: "https://api.elevenlabs.io/v1/text-to-speech/\(voiceId)/with-timestamps")!
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue(apiKey, forHTTPHeaderField: "xi-api-key")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.timeoutInterval = 60

    let body: [String: Any] = [
        "text": text,
        "model_id": modelId,
        "output_format": "mp3_44100_128"
    ]
    request.httpBody = try? JSONSerialization.data(withJSONObject: body)

    let semaphore = DispatchSemaphore(value: 0)
    var resultData: Data?
    var resultError: Error?

    URLSession.shared.dataTask(with: request) { data, response, error in
        resultData = data
        resultError = error
        semaphore.signal()
    }.resume()
    semaphore.wait()

    guard let data = resultData, resultError == nil else {
        print("  ERROR: ElevenLabs API request failed: \(resultError?.localizedDescription ?? "unknown")")
        return nil
    }

    guard let httpResp = try? JSONDecoder().decode(ElevenLabsTimestampResponse.self, from: data) else {
        let preview = String(data: data.prefix(500), encoding: .utf8) ?? "<binary>"
        print("  ERROR: Failed to decode ElevenLabs response: \(preview)")
        return nil
    }

    guard let audioData = Data(base64Encoded: httpResp.audio_base64) else {
        print("  ERROR: Failed to decode base64 audio")
        return nil
    }

    var duration: Double
    var charAlignment: CharacterAlignment?
    if let alignment = httpResp.alignment,
       let lastEnd = alignment.character_end_times_seconds.last {
        duration = lastEnd
        charAlignment = CharacterAlignment(
            characters: alignment.characters,
            startTimes: alignment.character_start_times_seconds,
            endTimes: alignment.character_end_times_seconds)
    } else {
        duration = Double(audioData.count) / 16000.0
    }

    return (audioData, duration, charAlignment)
}

// MARK: - Audio Duration via ffprobe

func getAudioDuration(filePath: String) -> Double? {
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/env")
    proc.arguments = ["ffprobe", "-v", "quiet", "-show_entries", "format=duration",
                      "-of", "default=noprint_wrappers=1:nokey=1", filePath]
    let pipe = Pipe()
    proc.standardOutput = pipe
    proc.standardError = FileHandle.nullDevice
    try? proc.run()
    proc.waitUntilExit()
    let output = String(data: pipe.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)?
        .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return Double(output)
}

// MARK: - Main

@main
struct NarrateTTS {
    static func main() {
        let args = CommandLine.arguments
        guard args.count >= 3 else {
            print("Usage: narrate-tts <recording-script.json> <clips-dir>")
            exit(1)
        }

        let inputPath = args[1]
        let clipsDir = args[2]

        guard let script = loadScript(at: inputPath) else { exit(1) }

        guard let segments = script.segments, !segments.isEmpty else {
            print("ERROR: Script has no segments. Use flat 'actions' directly with record.sh (no --narrate).")
            exit(1)
        }

        let narrationSegments = segments.filter { $0.narration != nil }
        if narrationSegments.isEmpty {
            print("WARNING: No segments have narration text. Producing empty manifest.")
        }

        let config = script.narration ?? NarrationConfig()

        guard let voiceId = config.voiceId ?? readElevenLabsVoiceId() else {
            print("ERROR: No voice ID found. Set voiceId in the script's narration config,")
            print("  or add ELEVENLABS_VOICE_ID to .env in the repo root.")
            exit(1)
        }

        guard let apiKey = readElevenLabsAPIKey() else {
            print("ERROR: No ElevenLabs API key found.")
            print("  Add ELEVENLABS_API_KEY to .env in the repo root, or set it as an environment variable.")
            exit(1)
        }

        let modelId = config.resolvedModelId
        let fm = FileManager.default

        try? fm.createDirectory(atPath: clipsDir, withIntermediateDirectories: true)

        // Load existing manifest for cache-hit detection
        let manifestPath = clipsDir + "/manifest.json"
        let existingManifest = NarrationManifest.load(from: manifestPath)

        print("Generating TTS for \(segments.count) segments (\(narrationSegments.count) narrated)...")
        print("  Voice: \(voiceId), Model: \(modelId)")
        if existingManifest != nil {
            print("  Existing manifest found -- will skip unchanged clips")
        }

        var clips: [NarrationClip] = []

        for (i, segment) in segments.enumerated() {
            let clipFile = "seg_\(i).mp3"
            let clipPath = clipsDir + "/" + clipFile

            guard let text = segment.narration, !text.isEmpty else {
                clips.append(NarrationClip(
                    index: i, text: "", duration: 0, file: clipFile,
                    timing: segment.resolvedTiming.rawValue))
                print("  [\(i + 1)/\(segments.count)] (no narration)")
                continue
            }

            // Cache hit: if clip exists and text matches, reuse it
            if let existing = existingManifest?.clips.first(where: { $0.index == i }),
               existing.text == text,
               fm.fileExists(atPath: clipPath),
               existing.duration > 0 {
                clips.append(existing)
                print("  [\(i + 1)/\(segments.count)] cached (\(String(format: "%.2f", existing.duration))s)")
                continue
            }

            print("  [\(i + 1)/\(segments.count)] \"\(text.prefix(60))...\"")

            guard let (audioData, apiDuration, alignment) = callElevenLabsTTS(
                text: text, voiceId: voiceId,
                modelId: modelId, apiKey: apiKey
            ) else {
                print("    FAILED -- inserting silence placeholder")
                clips.append(NarrationClip(
                    index: i, text: text, duration: 0, file: clipFile,
                    timing: segment.resolvedTiming.rawValue))
                continue
            }

            try? audioData.write(to: URL(fileURLWithPath: clipPath))

            let duration = getAudioDuration(filePath: clipPath) ?? apiDuration

            clips.append(NarrationClip(
                index: i, text: text, duration: duration, file: clipFile,
                timing: segment.resolvedTiming.rawValue,
                alignment: alignment))
            print("    -> \(String(format: "%.2f", duration))s (\(audioData.count / 1024)KB)")
        }

        // Write manifest
        let manifest = NarrationManifest(
            voiceId: voiceId,
            modelId: modelId,
            segmentGap: config.resolvedSegmentGap,
            clips: clips
        )

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        if let data = try? encoder.encode(manifest) {
            try? data.write(to: URL(fileURLWithPath: manifestPath))
            print("\n  Wrote manifest: \(manifestPath)")
        } else {
            print("ERROR: Failed to encode manifest")
            exit(1)
        }

        let totalNarration = clips.reduce(0.0) { $0 + $1.duration }
        print("  Total narration: \(String(format: "%.1f", totalNarration))s across \(clips.filter { $0.duration > 0 }.count) clips")
        print("\nDone. Clips ready for recording.")
    }
}
