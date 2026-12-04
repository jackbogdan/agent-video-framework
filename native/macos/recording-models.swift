// Shared models for the scripted screen recording pipeline.
// Used by both screen-record-mac.swift and screen-record-ios.swift.

import CoreGraphics
import Foundation
import Security

// MARK: - Easing Curves

enum EasingCurve: String, Codable {
    case linear
    case easeIn
    case easeOut
    case easeInOut
    /// A normalized critically-damped response for showcase cursor motion.
    /// It starts and lands softly without overshoot while still covering most
    /// of the distance early enough for the viewer to track the destination.
    case fluid

    func apply(_ t: Double) -> Double {
        switch self {
        case .linear:
            return t
        case .easeIn:
            return t * t * t
        case .easeOut:
            let inv = 1.0 - t
            return 1.0 - inv * inv * inv
        case .easeInOut:
            if t < 0.5 {
                return 4.0 * t * t * t
            } else {
                let f = -2.0 * t + 2.0
                return 1.0 - f * f * f / 2.0
            }
        case .fluid:
            let clamped = min(max(t, 0), 1)
            let response = 1.0 - exp(-6.0 * clamped) * (1.0 + 6.0 * clamped)
            let settled = 1.0 - exp(-6.0) * 7.0
            return response / settled
        }
    }
}

// MARK: - Action Types

enum ActionType: String, Codable {
    case wait
    case moveTo
    case click
    case doubleClick
    case rightClick
    case scroll
    case type
    case keyPress
    case drag
    case tap            // iOS only
    case swipe          // iOS only
    case mcpCall        // Call a Click MCP tool via HTTP
    case waitForElement // Poll MCP until a native UI element appears
    case verify         // Call an MCP tool and assert expected values in the response
    case checkpoint     // Capture screenshot + state snapshot with optional assertions
    case navigate       // Web: page.goto(url)
    case waitForSelector // Web: page.waitForSelector(selector)
}

// MARK: - Recording Action

struct RecordingAction: Codable {
    let type: ActionType

    var x: Double?
    var y: Double?

    var toX: Double?
    var toY: Double?

    var duration: Double?
    /// Pointer travel time before click/scroll actions. Kept separate from the
    /// action's post-interaction dwell duration.
    var cursorDuration: Double?
    /// Optional directing beat after the pointer arrives and before the click
    /// fires. Use this when the viewer should register a control before it is
    /// activated; runtime timing logs keep the pause exact in post-production.
    var attentionDuration: Double?

    var easing: EasingCurve?

    /// System cursor sprite the pointer should show once it arrives on this
    /// action's target (sampled from the live UI's CSS cursor at record time).
    var cursorType: String?

    /// Viewport bounding box of the action's target element at record time
    /// (logical px). Drives dynamic auto-zoom depth: small targets get a
    /// tighter, element-centered locked zoom.
    var targetX: Double?
    var targetY: Double?
    var targetW: Double?
    var targetH: Double?

    var text: String?

    /// Key code name for keyPress actions (e.g. "return", "escape", "tab")
    var key: String?
    /// Modifier flags for keyPress: ["command", "shift", "option", "control"]
    var modifiers: [String]?

    var deltaX: Double?
    var deltaY: Double?

    /// Direction for iOS swipe actions
    var direction: String?

    /// MCP tool name for mcpCall actions
    var toolName: String?
    /// MCP tool parameters for mcpCall actions (JSON-encodable key-value pairs)
    var toolParams: [String: MCPParamValue]?

    /// Accessibility identifier for waitForElement actions
    var identifier: String?
    /// Accessibility label for waitForElement actions
    var label: String?
    /// Max seconds to poll before giving up (waitForElement / mcpCall). Default: 10s / 15s.
    var timeout: Double?
    /// Seconds between poll attempts for waitForElement. Default: 0.3s.
    var pollInterval: Double?

    /// Number of retry attempts on failure (mcpCall, waitForElement). Default: 0 for most, 2 for mcpCall.
    var retries: Int?
    /// If true, continue executing subsequent actions even if this one fails. Default: true for mcpCall.
    var continueOnFailure: Bool?

    /// Expected key-value pairs for `verify` and `checkpoint` actions.
    var expected: [String: MCPParamValue]?

    /// Post-action state assertions — verified via `get_window_state` after execution.
    /// Keys must match fields in the MCP `get_window_state` response (e.g. "isFeedVisible", "feedLayoutMode").
    var postAssert: [String: MCPParamValue]?

    /// Human-readable label for `checkpoint` actions, used as the filename stem.
    var name: String?

    /// Keyboard shortcut label shown as a centered overlay pill during this action
    /// (e.g. "⌘Y"). Renders as text instead of triggering a cursor zoom.
    var hotkeyLabel: String?

    /// CSS selector for web actions (navigate, click, scroll, waitForSelector, verify)
    var selector: String?
    /// URL for web navigate actions
    var url: String?
    /// Human-readable description for web actions (shown in logs)
    var description: String?

    var resolvedEasing: EasingCurve { easing ?? .fluid }
    var resolvedDuration: Double { duration ?? 0.3 }
    var resolvedCursorDuration: Double { cursorDuration ?? 0.45 }
    var resolvedAttentionDuration: Double { attentionDuration ?? 0 }
    var resolvedTimeout: Double { timeout ?? 10.0 }
    var resolvedPollInterval: Double { pollInterval ?? 0.3 }
    var resolvedRetries: Int { retries ?? (type == .mcpCall ? 2 : 0) }
    var resolvedContinueOnFailure: Bool {
        continueOnFailure ?? (type == .mcpCall || type == .waitForElement || type == .checkpoint)
    }
}

/// Wrapper to decode heterogeneous JSON values in toolParams.
enum MCPParamValue: Codable, Equatable {
    case string(String)
    case int(Int)
    case double(Double)
    case bool(Bool)

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if let b = try? container.decode(Bool.self) { self = .bool(b); return }
        if let i = try? container.decode(Int.self) { self = .int(i); return }
        if let d = try? container.decode(Double.self) { self = .double(d); return }
        if let s = try? container.decode(String.self) { self = .string(s); return }
        throw DecodingError.typeMismatch(MCPParamValue.self, .init(codingPath: decoder.codingPath, debugDescription: "Unsupported param type"))
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let s): try container.encode(s)
        case .int(let i): try container.encode(i)
        case .double(let d): try container.encode(d)
        case .bool(let b): try container.encode(b)
        }
    }

    var anyValue: Any {
        switch self {
        case .string(let s): return s
        case .int(let i): return i
        case .double(let d): return d
        case .bool(let b): return b
        }
    }
}

// MARK: - Checkpoint Models

struct CheckpointAssertion: Codable {
    let key: String
    let expected: String
    let actual: String
    let pass: Bool
}

struct CheckpointResult: Codable {
    let index: Int
    let name: String
    let status: String
    let screenshot: String?
    let state: String?
    let assertions: [CheckpointAssertion]
    let continueOnFailure: Bool
}

struct CheckpointReport: Codable {
    var checkpoints: [CheckpointResult] = []

    var summary: CheckpointSummary {
        let passed = checkpoints.filter { $0.status == "pass" }.count
        let failed = checkpoints.count - passed
        let hardFailures = checkpoints.filter { $0.status == "fail" && !$0.continueOnFailure }.count
        return CheckpointSummary(total: checkpoints.count, passed: passed, failed: failed, hardFailures: hardFailures)
    }

    struct CheckpointSummary: Codable {
        let total: Int
        let passed: Int
        let failed: Int
        let hardFailures: Int
    }

    func writeJSON(to path: String) {
        let wrapper: [String: Any] = [
            "checkpoints": checkpoints.map { cp -> [String: Any] in
                var dict: [String: Any] = [
                    "index": cp.index,
                    "name": cp.name,
                    "status": cp.status,
                    "continueOnFailure": cp.continueOnFailure,
                    "assertions": cp.assertions.map { a in
                        ["key": a.key, "expected": a.expected, "actual": a.actual, "pass": a.pass] as [String: Any]
                    }
                ]
                if let s = cp.screenshot { dict["screenshot"] = s }
                if let s = cp.state { dict["state"] = s }
                return dict
            },
            "summary": [
                "total": summary.total,
                "passed": summary.passed,
                "failed": summary.failed,
                "hardFailures": summary.hardFailures
            ] as [String: Any]
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: wrapper, options: [.prettyPrinted, .sortedKeys]) else { return }
        try? data.write(to: URL(fileURLWithPath: path))
        print("  Wrote checkpoint report: \(path) (\(checkpoints.count) checkpoints, \(summary.hardFailures) hard failures)")
    }
}

// MARK: - Action Timing Log

/// Runtime timing for an executed action, relative to the start of the
/// recording action phase (seconds).
struct ActionTimingLogEntry: Codable {
    let actionIndex: Int
    let actionType: String
    let startTime: Double
    let endTime: Double
    /// Observed time when the real pointer finished moving to its target.
    var pointerArriveTime: Double? = nil
    /// Observed time when the real input event triggered the UI mutation.
    var triggerTime: Double? = nil
}

func writeActionTimingLog(_ entries: [ActionTimingLogEntry], to path: String) {
    let sorted = entries.sorted { $0.actionIndex < $1.actionIndex }
    guard let data = try? JSONEncoder().encode(sorted) else { return }
    try? data.write(to: URL(fileURLWithPath: path))
    print("  Wrote action timing log: \(path) (\(sorted.count) entries)")
}

func loadActionTimingLog(at path: String) -> [Int: ActionTimingLogEntry] {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
          let entries = try? JSONDecoder().decode([ActionTimingLogEntry].self, from: data) else {
        return [:]
    }
    var result: [Int: ActionTimingLogEntry] = [:]
    for entry in entries {
        result[entry.actionIndex] = entry
    }
    return result
}

// MARK: - State Log

struct StateLogEntry: Codable {
    let actionIndex: Int
    let actionType: String
    let timestamp: Double
    let state: [String: String]
}

func writeStateLog(_ entries: [StateLogEntry], to path: String) {
    guard let data = try? JSONEncoder().encode(entries) else { return }
    try? data.write(to: URL(fileURLWithPath: path))
    print("  Wrote state log: \(path) (\(entries.count) entries)")
}

/// Which action types are considered "interactions" that should trigger state logging.
func isInteractionActionType(_ type: ActionType) -> Bool {
    switch type {
    case .mcpCall, .tap, .keyPress: return true
    default: return false
    }
}

/// Flatten a `get_window_state` dict into a `[String: String]` summary for logging.
func flattenStateForLog(_ state: [String: Any]) -> [String: String] {
    var flat: [String: String] = [:]
    for (k, v) in state {
        if k == "spaces" || k == "frame" || k == "activeSpace" { continue }
        flat[k] = "\(v)"
    }
    return flat
}

// MARK: - Narration Config

struct NarrationConfig: Codable {
    var voiceId: String?
    var modelId: String?
    var style: String?
    /// Seconds of silence inserted between segments for breathing room. Default 0.8s.
    var segmentGap: Double?

    var resolvedModelId: String { modelId ?? "eleven_multilingual_v2" }
    var resolvedSegmentGap: Double { segmentGap ?? 0.8 }
}

// MARK: - Narration Manifest (Audio-First Pipeline)

/// Per-character alignment data from ElevenLabs TTS with-timestamps endpoint.
struct CharacterAlignment: Codable {
    let characters: [String]
    let startTimes: [Double]
    let endTimes: [Double]
}

/// A single word with its timing within a TTS clip (audio-local time).
struct WordTiming: Codable {
    let word: String
    let startTime: Double
    let endTime: Double
}

/// Word timings for a narration segment, mapped to video-global time.
struct SegmentWordTimeline: Codable {
    let segmentIndex: Int
    let words: [WordTiming]
    /// When this segment's audio starts relative to the video's recording timeline.
    let videoStartTime: Double
}

struct NarrationClip: Codable {
    let index: Int
    let text: String
    let duration: Double
    let file: String
    let timing: String
    /// Character-level alignment from ElevenLabs TTS (nil for silent/cached clips).
    var alignment: CharacterAlignment?
}

struct NarrationManifest: Codable {
    let voiceId: String
    let modelId: String
    let segmentGap: Double
    let clips: [NarrationClip]

    static func load(from path: String) -> NarrationManifest? {
        guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)) else { return nil }
        return try? JSONDecoder().decode(NarrationManifest.self, from: data)
    }
}

/// Reads the original recording JSON + clip manifest and produces a resolved
/// flat action list where wait durations are derived from measured clip durations.
struct SegmentBoundary: Codable {
    let segmentIndex: Int
    let firstActionIndex: Int
    let lastActionIndex: Int
    let timing: String
}

func resolveTimingFromManifest(
    script: RecordingScript,
    manifest: NarrationManifest
) -> (actions: [RecordingAction], boundaries: [SegmentBoundary]) {
    guard let segments = script.segments else {
        return (script.flattenedActions(), [])
    }

    let segmentGap = manifest.segmentGap
    var allActions: [RecordingAction] = []
    var boundaries: [SegmentBoundary] = []

    for (i, segment) in segments.enumerated() {
        if i > 0 && segmentGap > 0.01 {
            allActions.append(RecordingAction(type: .wait, duration: segmentGap))
        }

        let clip = manifest.clips.first(where: { $0.index == i })
        let clipDur = clip?.duration ?? 0
        let timing = segment.resolvedTiming
        let firstIdx = allActions.count

        switch timing {
        case .before:
            if clipDur > 0 {
                allActions.append(RecordingAction(type: .wait, duration: clipDur))
            }
            allActions.append(contentsOf: segment.actions)

        case .during:
            let actionsDur = segment.actions.reduce(0.0) { $0 + $1.resolvedDuration }
            allActions.append(contentsOf: segment.actions)
            let gap = clipDur - actionsDur
            if gap > 0.1 {
                allActions.append(RecordingAction(type: .wait, duration: gap))
            }
        }

        boundaries.append(SegmentBoundary(
            segmentIndex: i, firstActionIndex: firstIdx,
            lastActionIndex: allActions.count - 1, timing: timing.rawValue))
    }

    return (allActions, boundaries)
}

// MARK: - Segment Timing

enum SegmentTiming: String, Codable {
    /// Narration plays while actions execute. If audio is longer, a wait is appended.
    case during
    /// Narration plays fully before actions begin.
    case before
}

// MARK: - Recording Segment

struct RecordingSegment: Codable {
    var narration: String?
    var timing: SegmentTiming?
    let actions: [RecordingAction]

    var resolvedTiming: SegmentTiming { timing ?? .during }
}

// MARK: - Scene Description

/// Describes the narrative framing for a recording: what the viewer sees at
/// the start, what they see at the end, and the story connecting the two.
/// This is metadata for script authors — the recorder doesn't execute it,
/// but `setupActions` should produce the `opening` state.
struct SceneDescription: Codable {
    /// What the viewer sees when the recording begins.
    /// Example: "A web page is open (designboom.com). The sidebar is visible with tabs listed."
    let opening: String
    /// What the viewer sees when the recording ends.
    /// Example: "The Feed is open in full layout, with a saved article highlighted."
    let closing: String
    /// One-sentence narrative arc connecting opening to closing.
    /// Example: "User discovers the Feed from a normal browsing session, explores layout and filter options, and saves an article."
    let arc: String
}

// MARK: - Recording Script

struct RecordingScript: Codable {
    let platform: String
    var app: String?
    var windowTitle: String?
    var simulatorName: String?
    var scheme: String?
    var demoMode: Bool?
    var windowWidth: Double?
    var windowHeight: Double?
    /// Narrative framing: what the viewer sees at open/close and the story arc.
    var scene: SceneDescription?
    var narration: NarrationConfig?
    /// If true (default), clear temp demo databases before launching the app
    /// so it starts with a fresh copy from the bundle.
    var resetDemoData: Bool?
    /// Actions that run before recording starts (window setup, appearance, etc.).
    /// These should produce the state described by `scene.opening`.
    var setupActions: [RecordingAction]?
    /// Segment-based actions with optional narration per segment.
    var segments: [RecordingSegment]?
    /// Flat action list (used by resolved/legacy scripts). Either segments or actions must be present.
    var actions: [RecordingAction]?

    var resolvedDemoMode: Bool { demoMode ?? true }
    var resolvedResetDemoData: Bool { resetDemoData ?? true }

    /// Returns a flat action list, preferring `actions` (resolved scripts) then flattening `segments`.
    func flattenedActions() -> [RecordingAction] {
        if let actions { return actions }
        return (segments ?? []).flatMap { $0.actions }
    }

    var hasNarration: Bool {
        narration != nil && segments?.contains(where: { $0.narration != nil }) == true
    }
}

// MARK: - Script Loading

func loadScript(at path: String) -> RecordingScript? {
    let url = URL(fileURLWithPath: path)
    guard let data = try? Data(contentsOf: url) else {
        print("ERROR: Cannot read script file: \(path)")
        return nil
    }
    do {
        return try JSONDecoder().decode(RecordingScript.self, from: data)
    } catch {
        print("ERROR: Cannot parse script JSON: \(path)")
        print("  Detail: \(error)")
        return nil
    }
}

// MARK: - .env File Reader

/// Parse a .env file, returning key-value pairs. Supports `KEY=VALUE` and
/// `KEY="VALUE"` forms, ignores comments and blank lines.
func loadDotEnv(at path: String) -> [String: String] {
    guard let contents = try? String(contentsOfFile: path, encoding: .utf8) else { return [:] }
    var env: [String: String] = [:]
    for line in contents.components(separatedBy: .newlines) {
        let trimmed = line.trimmingCharacters(in: .whitespaces)
        guard !trimmed.isEmpty, !trimmed.hasPrefix("#") else { continue }
        guard let eqIndex = trimmed.firstIndex(of: "=") else { continue }
        let key = String(trimmed[trimmed.startIndex..<eqIndex]).trimmingCharacters(in: .whitespaces)
        var value = String(trimmed[trimmed.index(after: eqIndex)...]).trimmingCharacters(in: .whitespaces)
        // Strip surrounding quotes
        if (value.hasPrefix("\"") && value.hasSuffix("\"")) ||
           (value.hasPrefix("'") && value.hasSuffix("'")) {
            value = String(value.dropFirst().dropLast())
        }
        env[key] = value
    }
    return env
}

// MARK: - ElevenLabs API Key

private func repoDotEnv() -> [String: String] {
    let scriptsDir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    let repoRoot = scriptsDir.deletingLastPathComponent().deletingLastPathComponent().path
    return loadDotEnv(at: "\(repoRoot)/.env")
}

func readElevenLabsAPIKey() -> String? {
    if let key = ProcessInfo.processInfo.environment["ELEVENLABS_API_KEY"], !key.isEmpty {
        return key
    }
    if let key = repoDotEnv()["ELEVENLABS_API_KEY"], !key.isEmpty {
        return key
    }
    return nil
}

func readElevenLabsVoiceId() -> String? {
    if let id = ProcessInfo.processInfo.environment["ELEVENLABS_VOICE_ID"], !id.isEmpty {
        return id
    }
    if let id = repoDotEnv()["ELEVENLABS_VOICE_ID"], !id.isEmpty {
        return id
    }
    return nil
}

// MARK: - MCP HTTP Client

let mcpBaseURL = "http://127.0.0.1:25425/mcp"

/// Read the auth token, trying multiple sources:
/// 1. The tmp file Click writes for the stdio bridge
/// 2. The Cursor MCP config (~/.cursor/mcp.json)
/// 3. Keychain (com.click.browser.mcp / mcp-auth-token)
func readMCPAuthToken() -> String? {
    // Source 1: tmp file
    let tokenPath = "/private/tmp/click-mcp-\(getuid())/.mcp-token"
    if let token = try? String(contentsOfFile: tokenPath, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
       !token.isEmpty {
        return token
    }

    // Source 2: Cursor MCP config
    let home = FileManager.default.homeDirectoryForCurrentUser.path
    let mcpConfigPath = "\(home)/.cursor/mcp.json"
    if let data = try? Data(contentsOf: URL(fileURLWithPath: mcpConfigPath)),
       let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
       let servers = json["mcpServers"] as? [String: Any],
       let click = servers["Click"] as? [String: Any],
       let headers = click["headers"] as? [String: String],
       let auth = headers["Authorization"],
       auth.hasPrefix("Bearer ") {
        return String(auth.dropFirst(7))
    }

    // Source 3: Keychain
    let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.click.browser.mcp",
        kSecAttrAccount as String: "mcp-auth-token",
        kSecReturnData as String: true,
        kSecMatchLimit as String: kSecMatchLimitOne
    ]
    var result: AnyObject?
    if SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
       let data = result as? Data,
       let token = String(data: data, encoding: .utf8) {
        return token
    }

    return nil
}

/// Call a Click MCP tool via HTTP and return the response body.
/// Uses curl subprocess for reliable single-shot requests that avoid
/// connection reuse issues with the NWConnection-based MCP server.
func callMCPTool(name: String, params: [String: Any]) -> String {
    guard let token = readMCPAuthToken() else {
        print("    MCP: No auth token found. Is Click running with MCP server enabled?")
        return ""
    }

    let body: [String: Any] = [
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": [
            "name": name,
            "arguments": params
        ]
    ]

    guard let bodyData = try? JSONSerialization.data(withJSONObject: body),
          let bodyString = String(data: bodyData, encoding: .utf8) else {
        print("    MCP: Failed to serialize request for '\(name)'")
        return ""
    }

    let proc = Process()
    let pipe = Pipe()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/curl")
    proc.arguments = [
        "-s", "--max-time", "15",
        "-X", "POST", mcpBaseURL,
        "-H", "Content-Type: application/json",
        "-H", "Authorization: Bearer \(token)",
        "-d", bodyString
    ]
    proc.standardOutput = pipe
    proc.standardError = FileHandle.nullDevice
    try? proc.run()
    proc.waitUntilExit()

    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    return String(data: data, encoding: .utf8) ?? ""
}

/// Convenience to convert MCPParamValue dict to [String: Any] for JSON serialization.
func mcpParamsToDict(_ params: [String: MCPParamValue]?) -> [String: Any] {
    guard let params = params else { return [:] }
    var dict: [String: Any] = [:]
    for (k, v) in params { dict[k] = v.anyValue }
    return dict
}

/// Transient errors that warrant a retry (the element may not be registered yet).
private func isTransientMCPError(_ errorMessage: String) -> Bool {
    let lower = errorMessage.lowercased()
    return lower.contains("not found") || lower.contains("not registered") || lower.contains("no native ui elements")
}

/// Call an MCP tool with retry logic. Retries on empty responses (server
/// unreachable) AND on transient MCP errors (element not yet registered).
/// Returns the response body, or empty string after all retries exhausted.
func callMCPToolWithRetry(name: String, params: [String: Any], retries: Int, backoff: TimeInterval = 1.0) -> String {
    for attempt in 0...retries {
        let response = callMCPTool(name: name, params: params)
        if response.isEmpty {
            if attempt < retries {
                print("    MCP: Attempt \(attempt + 1) empty, retrying in \(backoff)s...")
                usleep(UInt32(backoff * 1_000_000))
            }
            continue
        }
        if let error = parseMCPError(from: response), isTransientMCPError(error) {
            if attempt < retries {
                print("    MCP: Attempt \(attempt + 1) transient error (\(error)), retrying in \(backoff)s...")
                usleep(UInt32(backoff * 1_000_000))
                continue
            }
        }
        return response
    }
    return ""
}

// MARK: - MCP Response Parsing

/// Check if a JSON-RPC MCP response contains a tool error (`isError: true`).
/// Returns the error message string if so, nil if the call succeeded.
func parseMCPError(from response: String) -> String? {
    guard let data = response.data(using: .utf8),
          let rpc = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let result = rpc["result"] as? [String: Any],
          let isError = result["isError"] as? Bool, isError,
          let content = result["content"] as? [[String: Any]] else { return nil }
    return content.first?["text"] as? String ?? "unknown error"
}

/// Extract the inner text JSON from a successful MCP response as a dictionary.
/// Useful for `verify` actions that need to check specific fields.
func parseMCPResultText(from response: String) -> [String: Any]? {
    guard let data = response.data(using: .utf8),
          let rpc = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let result = rpc["result"] as? [String: Any],
          let content = result["content"] as? [[String: Any]] else { return nil }
    for block in content {
        guard let text = block["text"] as? String,
              let innerData = text.data(using: .utf8),
              let inner = try? JSONSerialization.jsonObject(with: innerData) as? [String: Any] else { continue }
        return inner
    }
    return nil
}

// MARK: - Post-Assert Verification

struct PostAssertResult {
    let key: String
    let expected: String
    let actual: String
    let pass: Bool
}

/// Compare `postAssert` expectations against an actual `get_window_state` response dict.
/// Returns one `PostAssertResult` per key, with pass/fail and human-readable values.
func verifyPostAssert(expected: [String: MCPParamValue], stateResponse: [String: Any]) -> [PostAssertResult] {
    expected.map { key, expectedValue in
        let actualRaw = stateResponse[key]
        let pass: Bool
        let actualStr: String
        switch expectedValue {
        case .bool(let b):
            let actual = actualRaw as? Bool
            pass = actual == b
            actualStr = actual.map(String.init(describing:)) ?? "nil"
        case .int(let i):
            let actual = actualRaw as? Int
            pass = actual == i
            actualStr = actual.map(String.init(describing:)) ?? "nil"
        case .double(let d):
            let actual = actualRaw as? Double
            pass = actual == d
            actualStr = actual.map(String.init(describing:)) ?? "nil"
        case .string(let s):
            let actual = actualRaw as? String
            pass = actual == s
            actualStr = actual ?? "nil"
        }
        return PostAssertResult(
            key: key,
            expected: "\(expectedValue.anyValue)",
            actual: actualStr,
            pass: pass
        )
    }
}

// MARK: - Element Polling

/// Check whether an element with the given identifier or label exists in a snapshot_native_ui response.
/// When `requireOnScreen` is true, the element must also have `isOnScreen: "true"`.
func elementExistsInSnapshot(_ response: String, identifier: String?, label: String?, requireOnScreen: Bool = false) -> Bool {
    guard let data = response.data(using: .utf8),
          let rpc = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let result = rpc["result"] as? [String: Any],
          let content = result["content"] as? [[String: Any]] else { return false }

    for block in content {
        guard let text = block["text"] as? String,
              let innerData = text.data(using: .utf8),
              let elements = try? JSONSerialization.jsonObject(with: innerData) as? [[String: String]] else { continue }
        for el in elements {
            var matches = false
            if let id = identifier, !id.isEmpty, el["id"] == id { matches = true }
            if let lbl = label, !lbl.isEmpty, (el["label"] == lbl || el["id"] == lbl) { matches = true }
            if matches {
                if requireOnScreen, el["isOnScreen"] != "true" { continue }
                return true
            }
        }
    }
    return false
}

/// Poll the MCP server until an element with the given identifier/label appears, or timeout.
/// When `requireOnScreen` is true, waits until the element reports `isOnScreen: "true"`.
/// Returns true if the element was found (and visible, if required), false on timeout.
func pollForElement(identifier: String?, label: String?, timeout: Double, pollInterval: Double, requireOnScreen: Bool = false) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
        let response = callMCPTool(name: "snapshot_native_ui", params: [:])
        if elementExistsInSnapshot(response, identifier: identifier, label: label, requireOnScreen: requireOnScreen) {
            return true
        }
        usleep(UInt32(pollInterval * 1_000_000))
    }
    return false
}

// MARK: - Position Log I/O

struct PositionLogEntry: Codable {
    let actionIndex: Int
    let x: Int
    let y: Int
}

func loadPositionLog(at path: String) -> [Int: CGPoint] {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
          let entries = try? JSONDecoder().decode([PositionLogEntry].self, from: data) else {
        return [:]
    }
    var result: [Int: CGPoint] = [:]
    for e in entries {
        result[e.actionIndex] = CGPoint(x: Double(e.x), y: Double(e.y))
    }
    return result
}

// MARK: - Key Code Mapping

let keyCodeMap: [String: UInt16] = [
    "a": 0x00, "s": 0x01, "d": 0x02, "f": 0x03, "h": 0x04, "g": 0x05,
    "z": 0x06, "x": 0x07, "c": 0x08, "v": 0x09, "b": 0x0B, "q": 0x0C,
    "w": 0x0D, "e": 0x0E, "r": 0x0F, "y": 0x10, "t": 0x11, "1": 0x12,
    "2": 0x13, "3": 0x14, "4": 0x15, "6": 0x16, "5": 0x17, "9": 0x19,
    "7": 0x1A, "8": 0x1C, "0": 0x1D, "o": 0x1F, "u": 0x20, "i": 0x22,
    "p": 0x23, "l": 0x25, "j": 0x26, "k": 0x28, "n": 0x2D, "m": 0x2E,
    "return": 0x24, "tab": 0x30, "space": 0x31, "delete": 0x33,
    "escape": 0x35, "command": 0x37, "shift": 0x38, "capslock": 0x39,
    "option": 0x3A, "control": 0x3B, "rightshift": 0x3C,
    "rightoption": 0x3D, "rightcontrol": 0x3E,
    "left": 0x7B, "right": 0x7C, "down": 0x7D, "up": 0x7E,
    ",": 0x2B, ".": 0x2F, "/": 0x2C, ";": 0x29, "'": 0x27,
    "[": 0x21, "]": 0x1E, "\\": 0x2A, "-": 0x1B, "=": 0x18, "`": 0x32,
]

// MARK: - Cursor Timeline (for post-processing overlay)

struct CursorFrame {
    let timestamp: TimeInterval
    let x: Double
    let y: Double
    let velocity: Double
    let isClicking: Bool
    var isScrollTarget: Bool = false
    var opacity: Double = 1.0
    /// Sprite key: arrow, pointer, text, open-hand, closed-hand, resize-ew, resize-ns.
    var cursorType: String = "arrow"
}

/// Post-processes a cursor timeline to add fade-in/fade-out behavior:
/// the cursor fades out 0.5s after it stops moving, and fades in when it
/// starts moving again. This means it's only visible around interactions.
func applyCursorFade(to frames: inout [CursorFrame],
                     idleBeforeFade: TimeInterval = 0.5,
                     fadeDuration: TimeInterval = 0.15) {
    guard !frames.isEmpty else { return }

    let velocityThreshold = 5.0
    var lastMovingTime = frames[0].timestamp

    for i in 0..<frames.count {
        let frame = frames[i]
        if frame.velocity > velocityThreshold || frame.isClicking {
            lastMovingTime = frame.timestamp
        }

        let idleTime = frame.timestamp - lastMovingTime
        let opacity: Double
        if idleTime <= idleBeforeFade {
            opacity = 1.0
        } else {
            let fadeProgress = min((idleTime - idleBeforeFade) / fadeDuration, 1.0)
            opacity = 1.0 - fadeProgress
        }
        frames[i].opacity = opacity
    }

    // Second pass: fade-in when movement resumes. Walk backward from each
    // moving frame to add a fade-in ramp for frames that were faded out.
    let fadeInDuration = fadeDuration
    for i in 0..<frames.count {
        let frame = frames[i]
        guard frame.velocity > velocityThreshold || frame.isClicking else { continue }
        // Walk backward to add fade-in
        var j = i - 1
        while j >= 0 {
            let dt = frame.timestamp - frames[j].timestamp
            if dt > fadeInDuration { break }
            let ramp = dt / fadeInDuration
            frames[j].opacity = max(frames[j].opacity, ramp)
            j -= 1
        }
    }
}

struct TapEvent {
    let timestamp: TimeInterval
    let x: Double
    let y: Double
}

func generateCursorTimeline(
    actions: [RecordingAction],
    startX: Double, startY: Double,
    preDelay: TimeInterval = 0.5,
    resolvedPositions: [Int: CGPoint] = [:],
    actionTimings: [Int: ActionTimingLogEntry] = [:],
    fadeWhenIdle: Bool = true
) -> [CursorFrame] {
    let stepInterval: TimeInterval = 0.005
    var frames: [CursorFrame] = []
    var curX = startX
    var curY = startY
    var t = preDelay

    // (time, sprite key) switch points applied to frames in a final pass.
    // Travel longer than this reads as leaving the control, so the sprite
    // reverts to the arrow mid-flight and adopts the target's cursor on arrival.
    let arrowRevertDistance = 120.0
    var typeSwitches: [(TimeInterval, String)] = []

    func recordArrival(_ action: RecordingAction, from: (Double, Double), to: (Double, Double), moveStart: TimeInterval, arrival: TimeInterval) {
        guard let targetType = action.cursorType, !targetType.isEmpty else { return }
        let dist = (pow(to.0 - from.0, 2) + pow(to.1 - from.1, 2)).squareRoot()
        if dist > arrowRevertDistance {
            typeSwitches.append((moveStart, "arrow"))
        }
        typeSwitches.append((arrival, targetType))
    }

    func appendIdle(until targetTime: TimeInterval) {
        guard targetTime > t else { return }
        let dur = targetTime - t
        let steps = max(Int(dur / stepInterval), 1)
        let actualStep = dur / Double(steps)
        for _ in 0..<steps {
            t += actualStep
            frames.append(CursorFrame(
                timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
        }
    }

    frames.append(CursorFrame(timestamp: 0, x: curX, y: curY, velocity: 0, isClicking: false))
    let fillCount = max(Int(preDelay / stepInterval), 1)
    for i in 1...fillCount {
        frames.append(CursorFrame(
            timestamp: Double(i) * stepInterval,
            x: curX, y: curY, velocity: 0, isClicking: false))
    }

    // When the overlay script is narration-resolved, it has extra synthetic wait
    // actions that inflate the modeled timeline beyond the actual video duration.
    // We can't use the modeled durations for timeline placement — we must anchor
    // exclusively to the raw recording timings. For actions without timing entries
    // (synthetic narration waits), hold the cursor at its current position.
    let hasAnyTimings = !actionTimings.isEmpty

    for (actionIndex, action) in actions.enumerated() {
        if let timing = actionTimings[actionIndex] {
            // Jump to the measured start (works forward or backward from modeled time)
            let target = preDelay + timing.startTime
            if target > t {
                appendIdle(until: target)
            } else {
                t = target
            }
        } else if hasAnyTimings && action.type == .wait {
            // Synthetic wait with no recorded timing — skip its modeled duration.
            // Just hold cursor position at current time.
            continue
        }
        defer {
            if let timing = actionTimings[actionIndex] {
                let target = preDelay + timing.endTime
                if target > t {
                    appendIdle(until: target)
                } else {
                    t = target
                }
            }
        }

        switch action.type {
        case .wait:
            let dur = action.resolvedDuration
            let steps = max(Int(dur / stepInterval), 1)
            for _ in 1...steps {
                t += stepInterval
                frames.append(CursorFrame(
                    timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
            }

        case .moveTo:
            guard let tx = action.x, let ty = action.y else { continue }
            let dur: Double
            if let timing = actionTimings[actionIndex] {
                dur = max(timing.endTime - timing.startTime, stepInterval * 2)
            } else {
                dur = action.resolvedDuration
            }
            let easing = action.resolvedEasing
            let steps = max(Int(dur / stepInterval), 1)
            let actualStep = dur / Double(steps)
            let fromX = curX, fromY = curY
            let moveStart = t

            for i in 1...steps {
                let rawT = Double(i) / Double(steps)
                let et = easing.apply(rawT)
                let nx = fromX + (tx - fromX) * et
                let ny = fromY + (ty - fromY) * et
                t += actualStep
                let dx = nx - curX, dy = ny - curY
                let dist = (dx * dx + dy * dy).squareRoot()
                let vel = dist / actualStep
                curX = nx; curY = ny
                frames.append(CursorFrame(
                    timestamp: t, x: curX, y: curY, velocity: vel, isClicking: false))
            }
            recordArrival(action, from: (fromX, fromY), to: (tx, ty), moveStart: moveStart, arrival: t)

        case .click:
            if let tx = action.x, let ty = action.y, (tx != curX || ty != curY) {
                let moveDuration: TimeInterval
                if let arrival = actionTimings[actionIndex]?.pointerArriveTime {
                    moveDuration = max(preDelay + arrival - t, stepInterval)
                } else {
                    moveDuration = action.resolvedCursorDuration
                }
                let fromX = curX, fromY = curY
                let moveStart = t
                let moveFrames = interpolateMove(
                    fromX: curX, fromY: curY, toX: tx, toY: ty,
                    duration: moveDuration, easing: action.resolvedEasing, startTime: t, stepInterval: stepInterval)
                frames.append(contentsOf: moveFrames)
                t = moveFrames.last?.timestamp ?? t
                curX = tx; curY = ty
                recordArrival(action, from: (fromX, fromY), to: (tx, ty), moveStart: moveStart, arrival: t)
            } else if let targetType = action.cursorType, !targetType.isEmpty {
                typeSwitches.append((t, targetType))
            }
            if let trigger = actionTimings[actionIndex]?.triggerTime {
                appendIdle(until: preDelay + trigger)
            } else if action.resolvedAttentionDuration > 0 {
                appendIdle(until: t + action.resolvedAttentionDuration)
            } else {
                t += 0.01
            }
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))
            t += 0.05
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))
            t += 0.08
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))

        case .doubleClick:
            if let tx = action.x, let ty = action.y, (tx != curX || ty != curY) {
                let moveFrames = interpolateMove(
                    fromX: curX, fromY: curY, toX: tx, toY: ty,
                    duration: action.resolvedCursorDuration, easing: action.resolvedEasing, startTime: t, stepInterval: stepInterval)
                frames.append(contentsOf: moveFrames)
                t = moveFrames.last?.timestamp ?? t
                curX = tx; curY = ty
            }
            for _ in 0..<2 {
                t += 0.03; frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))
                t += 0.04; frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
            }
            t += 0.08
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))

        case .rightClick:
            if let tx = action.x, let ty = action.y, (tx != curX || ty != curY) {
                let moveFrames = interpolateMove(
                    fromX: curX, fromY: curY, toX: tx, toY: ty,
                    duration: action.resolvedCursorDuration, easing: action.resolvedEasing, startTime: t, stepInterval: stepInterval)
                frames.append(contentsOf: moveFrames)
                t = moveFrames.last?.timestamp ?? t
                curX = tx; curY = ty
            }
            t += 0.01
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))
            t += 0.05
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))
            t += 0.08
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))

        case .drag:
            guard let fx = action.x, let fy = action.y,
                  let tx = action.toX, let ty = action.toY else { continue }
            if fx != curX || fy != curY {
                let moveFrames = interpolateMove(
                    fromX: curX, fromY: curY, toX: fx, toY: fy,
                    duration: 0.2, easing: .fluid, startTime: t, stepInterval: stepInterval)
                frames.append(contentsOf: moveFrames)
                t = moveFrames.last?.timestamp ?? t
                curX = fx; curY = fy
            }
            t += 0.05
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))
            let dur = action.resolvedDuration
            let easing = action.resolvedEasing
            let steps = max(Int(dur / stepInterval), 1)
            let startX = curX, startY = curY
            for i in 1...steps {
                let rawT = Double(i) / Double(steps)
                let et = easing.apply(rawT)
                let nx = startX + (tx - startX) * et
                let ny = startY + (ty - startY) * et
                t += stepInterval
                let dx = nx - curX, dy = ny - curY
                let dist = (dx * dx + dy * dy).squareRoot()
                let vel = dist / stepInterval
                curX = nx; curY = ny
                frames.append(CursorFrame(
                    timestamp: t, x: curX, y: curY, velocity: vel, isClicking: true))
            }
            t += 0.08
            frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))

        case .scroll:
            if let pos = resolvedPositions[actionIndex] {
                let tx = Double(pos.x), ty = Double(pos.y)
                if tx != curX || ty != curY {
                    let fromX = curX, fromY = curY
                    let moveStart = t
                    let moveFrames = interpolateMove(
                        fromX: curX, fromY: curY, toX: tx, toY: ty,
                        duration: action.cursorDuration ?? 0.45, easing: action.resolvedEasing, startTime: t, stepInterval: stepInterval)
                    frames.append(contentsOf: moveFrames)
                    t = moveFrames.last?.timestamp ?? t
                    curX = tx; curY = ty
                    recordArrival(action, from: (fromX, fromY), to: (tx, ty), moveStart: moveStart, arrival: t)
                }
            }
            var scrollFrame = CursorFrame(
                timestamp: t + 0.01, x: curX, y: curY, velocity: 0, isClicking: false)
            scrollFrame.isScrollTarget = true
            frames.append(scrollFrame)
            let dur = action.resolvedDuration
            let steps = max(Int(dur / stepInterval), 1)
            // Flag the whole dwell, not just its first frame: consumers detect a
            // scroll on the rising edge (`isScrollTarget && !prevScrollTarget`),
            // so this is unchanged for them, but it also lets the auto-zoom
            // camera read how long the scroll actually holds the target.
            for _ in 1...steps {
                t += stepInterval
                var dwell = CursorFrame(
                    timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false)
                dwell.isScrollTarget = true
                frames.append(dwell)
            }

        case .type:
            let charCount = action.text?.count ?? 0
            let dur = Double(charCount) * 0.06
            let steps = max(Int(dur / stepInterval), 1)
            for _ in 1...steps {
                t += stepInterval
                frames.append(CursorFrame(
                    timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
            }

        case .keyPress:
            t += 0.08
            frames.append(CursorFrame(
                timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))

        case .tap:
            if let tx = action.x, let ty = action.y { curX = tx; curY = ty }
            t += action.resolvedDuration
            frames.append(CursorFrame(
                timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))

        case .swipe:
            t += action.resolvedDuration
            frames.append(CursorFrame(
                timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))

        case .waitForElement:
            // waitForElement is data-dependent at runtime and often resolves far
            // earlier than timeout; using timeout here causes cursor/zoom drift.
            // Use resolvedDuration (default 0.3s) as the modeled timeline cost.
            let dur = action.resolvedDuration
            let steps = max(Int(dur / stepInterval), 1)
            for _ in 1...steps {
                t += stepInterval
                frames.append(CursorFrame(
                    timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
            }

        case .mcpCall:
            let isClickTool = action.toolName == "click_native_element"
            if let pos = resolvedPositions[actionIndex] {
                let tx = Double(pos.x), ty = Double(pos.y)
                let dx = tx - curX, dy = ty - curY
                let dist = (dx * dx + dy * dy).squareRoot()
                let moveDur = min(max(dist / 2000.0, 0.2), 0.5)
                let hoverDwell: Double = isClickTool ? 0.8 : 0.3
                let moveSteps = max(Int(moveDur / stepInterval), 1)
                let fromX = curX, fromY = curY
                for i in 1...moveSteps {
                    let rawT = Double(i) / Double(moveSteps)
                    let et = EasingCurve.fluid.apply(rawT)
                    let nx = fromX + (tx - fromX) * et
                    let ny = fromY + (ty - fromY) * et
                    t += stepInterval
                    let dx = nx - curX, dy = ny - curY
                    let dist = (dx * dx + dy * dy).squareRoot()
                    let vel = dist / stepInterval
                    curX = nx; curY = ny
                    frames.append(CursorFrame(
                        timestamp: t, x: curX, y: curY, velocity: vel, isClicking: false))
                }
                let dwellSteps = max(Int(hoverDwell / stepInterval), 1)
                for _ in 1...dwellSteps {
                    t += stepInterval
                    frames.append(CursorFrame(
                        timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
                }
                if isClickTool {
                    t += 0.01
                    frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))
                    t += 0.05
                    frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: true))
                    t += 0.08
                    frames.append(CursorFrame(timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
                }

                let clickDur: Double = isClickTool ? 0.14 : 0
                let remaining = max(action.resolvedDuration - moveDur - hoverDwell - clickDur, 0)
                if remaining > 0 {
                    let waitSteps = max(Int(remaining / stepInterval), 1)
                    for _ in 1...waitSteps {
                        t += stepInterval
                        frames.append(CursorFrame(
                            timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
                    }
                }
            } else {
                t += action.resolvedDuration
                frames.append(CursorFrame(
                    timestamp: t, x: curX, y: curY, velocity: 0, isClicking: false))
            }

        case .verify, .checkpoint, .navigate, .waitForSelector:
            break
        }
    }

    if !typeSwitches.isEmpty {
        let sorted = typeSwitches.sorted { $0.0 < $1.0 }
        var switchIndex = 0
        var currentType = "arrow"
        for i in 0..<frames.count {
            while switchIndex < sorted.count && sorted[switchIndex].0 <= frames[i].timestamp + 1e-9 {
                currentType = sorted[switchIndex].1
                switchIndex += 1
            }
            frames[i].cursorType = currentType
        }
    }

    if fadeWhenIdle {
        applyCursorFade(to: &frames)
    }
    return frames
}

func generateTapEvents(
    actions: [RecordingAction],
    preDelay: TimeInterval = 0.5,
    actionTimings: [Int: ActionTimingLogEntry] = [:]
) -> [TapEvent] {
    var events: [TapEvent] = []
    var t = preDelay

    for (actionIndex, action) in actions.enumerated() {
        if let timing = actionTimings[actionIndex] {
            t = max(t, preDelay + timing.startTime)
        }
        defer {
            if let timing = actionTimings[actionIndex] {
                t = max(t, preDelay + timing.endTime)
            }
        }

        switch action.type {
        case .tap:
            if let x = action.x, let y = action.y {
                let tapTime = actionTimings[actionIndex].map { preDelay + $0.startTime } ?? t
                events.append(TapEvent(timestamp: tapTime, x: x, y: y))
            }
            t += action.resolvedDuration
        case .click:
            if let x = action.x, let y = action.y {
                let lead = actionTimings[actionIndex] == nil ? 0.15 : 0.10
                let tapTime = (actionTimings[actionIndex].map { preDelay + $0.startTime } ?? t) + lead
                events.append(TapEvent(timestamp: tapTime, x: x, y: y))
            }
            t += 0.15 + 0.05 + 0.08 + action.resolvedDuration
        case .wait, .scroll, .swipe, .waitForElement:
            t += action.resolvedDuration
        case .moveTo:
            t += action.resolvedDuration
        case .doubleClick:
            if let x = action.x, let y = action.y {
                let lead = actionTimings[actionIndex] == nil ? 0.15 : 0.10
                let tapTime = (actionTimings[actionIndex].map { preDelay + $0.startTime } ?? t) + lead
                events.append(TapEvent(timestamp: tapTime, x: x, y: y))
            }
            t += 0.15 + 0.14 + 0.08
        case .rightClick:
            t += 0.15 + 0.14
        case .drag:
            t += 0.2 + 0.05 + action.resolvedDuration + 0.08
        case .type:
            t += Double(action.text?.count ?? 0) * 0.06
        case .keyPress:
            t += 0.08
        case .mcpCall:
            t += action.resolvedDuration
        case .verify, .checkpoint, .navigate, .waitForSelector:
            break
        }
    }
    return events
}

// MARK: - MCP Response Position Parsing

/// Extract window-relative center from an MCP response containing "windowRelativeCenter".
func parseWindowRelativeCenter(from response: String) -> CGPoint? {
    guard let data = response.data(using: .utf8),
          let rpc = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let result = rpc["result"] as? [String: Any],
          let content = result["content"] as? [[String: Any]] else { return nil }

    for block in content {
        guard let text = block["text"] as? String,
              let innerData = text.data(using: .utf8),
              let inner = try? JSONSerialization.jsonObject(with: innerData) as? [String: Any],
              let center = inner["windowRelativeCenter"] as? [String: Any] else { continue }
        let x = (center["x"] as? Double) ?? (center["x"] as? Int).map(Double.init)
        let y = (center["y"] as? Double) ?? (center["y"] as? Int).map(Double.init)
        guard let xv = x, let yv = y else { continue }
        return CGPoint(x: xv, y: yv)
    }
    return nil
}

/// Extract absolute screen center from an MCP response containing "screenCenter"
/// (preferred) or "screenFrame" (fallback, supporting both {width,height} and {w,h} keys).
func parseScreenCenter(from response: String) -> CGPoint? {
    guard let data = response.data(using: .utf8),
          let rpc = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let result = rpc["result"] as? [String: Any],
          let content = result["content"] as? [[String: Any]] else { return nil }

    for block in content {
        guard let text = block["text"] as? String,
              let innerData = text.data(using: .utf8),
              let inner = try? JSONSerialization.jsonObject(with: innerData) as? [String: Any] else { continue }

        if let sc = inner["screenCenter"] as? [String: Any] {
            let x = (sc["x"] as? Double) ?? (sc["x"] as? Int).map(Double.init)
            let y = (sc["y"] as? Double) ?? (sc["y"] as? Int).map(Double.init)
            if let xv = x, let yv = y { return CGPoint(x: xv, y: yv) }
        }

        if let sf = inner["screenFrame"] as? [String: Any] {
            let x = (sf["x"] as? Double) ?? (sf["x"] as? Int).map(Double.init)
            let y = (sf["y"] as? Double) ?? (sf["y"] as? Int).map(Double.init)
            let w = (sf["width"] as? Double) ?? (sf["width"] as? Int).map(Double.init)
                ?? (sf["w"] as? Double) ?? (sf["w"] as? Int).map(Double.init)
            let h = (sf["height"] as? Double) ?? (sf["height"] as? Int).map(Double.init)
                ?? (sf["h"] as? Double) ?? (sf["h"] as? Int).map(Double.init)
            guard let xv = x, let yv = y, let wv = w, let hv = h else { continue }
            return CGPoint(x: xv + wv / 2, y: yv + hv / 2)
        }
    }
    return nil
}

/// Write resolved MCP positions to a sidecar JSON file for the overlay tool.
func writePositionLog(_ positions: [Int: CGPoint], to path: String) {
    let entries: [[String: Any]] = positions.sorted(by: { $0.key < $1.key }).map { idx, pt in
        ["actionIndex": idx, "x": Int(pt.x), "y": Int(pt.y)]
    }
    guard let data = try? JSONSerialization.data(withJSONObject: entries, options: .prettyPrinted) else { return }
    try? data.write(to: URL(fileURLWithPath: path))
    print("  Wrote position log: \(path) (\(positions.count) entries)")
}

// MARK: - Karaoke Word Timing

/// Groups character-level alignment into word-level timings.
/// Splits on whitespace; trailing punctuation attaches to the preceding word.
func wordTimings(from alignment: CharacterAlignment) -> [WordTiming] {
    let chars = alignment.characters
    let starts = alignment.startTimes
    let ends = alignment.endTimes
    guard chars.count == starts.count, chars.count == ends.count, !chars.isEmpty else {
        return []
    }

    var words: [WordTiming] = []
    var wordChars = ""
    var wordStart: Double?
    var wordEnd: Double = 0

    for i in 0..<chars.count {
        let ch = chars[i]
        if ch == " " {
            if !wordChars.isEmpty, let ws = wordStart {
                words.append(WordTiming(word: wordChars, startTime: ws, endTime: wordEnd))
                wordChars = ""
                wordStart = nil
            }
            continue
        }
        if wordStart == nil { wordStart = starts[i] }
        wordChars += ch
        wordEnd = ends[i]
    }
    if !wordChars.isEmpty, let ws = wordStart {
        words.append(WordTiming(word: wordChars, startTime: ws, endTime: wordEnd))
    }
    return words
}

/// Resolves word timings from audio-local time to video-global time
/// using segment boundaries and action timing logs.
///
/// `setupOffset`: The number of setupActions that precede the resolved actions
/// in the recorder's timing log. Segment boundary indices reference the
/// resolved actions array (0-based), but timing log keys include setup
/// actions. Pass the setupActions count so the lookup is offset correctly.
func resolveWordTimelines(
    manifest: NarrationManifest,
    segmentMap: [SegmentBoundary],
    actionTimings: [Int: ActionTimingLogEntry],
    setupOffset: Int = 0
) -> [SegmentWordTimeline] {
    var timelines: [SegmentWordTimeline] = []

    for clip in manifest.clips {
        guard clip.duration > 0,
              let alignment = clip.alignment else { continue }

        let words = wordTimings(from: alignment)
        guard !words.isEmpty else { continue }

        let segIdx = clip.index
        var videoStartTime = 0.0

        if segIdx < segmentMap.count {
            let boundary = segmentMap[segIdx]
            let first = boundary.firstActionIndex + setupOffset
            let last = boundary.lastActionIndex + setupOffset
            for ai in first...last {
                if let entry = actionTimings[ai] {
                    videoStartTime = entry.startTime
                    break
                }
            }
        }

        timelines.append(SegmentWordTimeline(
            segmentIndex: segIdx,
            words: words,
            videoStartTime: videoStartTime))
    }
    return timelines
}

/// Loads a segment boundary map from JSON.
func loadSegmentMap(at path: String) -> [SegmentBoundary]? {
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)) else { return nil }
    return try? JSONDecoder().decode([SegmentBoundary].self, from: data)
}

private func interpolateMove(
    fromX: Double, fromY: Double, toX: Double, toY: Double,
    duration: TimeInterval, easing: EasingCurve,
    startTime: TimeInterval, stepInterval: TimeInterval
) -> [CursorFrame] {
    var frames: [CursorFrame] = []
    let steps = max(Int(duration / stepInterval), 1)
    let actualStep = duration / Double(steps)
    var prevX = fromX, prevY = fromY
    var t = startTime

    for i in 1...steps {
        let rawT = Double(i) / Double(steps)
        let et = easing.apply(rawT)
        let nx = fromX + (toX - fromX) * et
        let ny = fromY + (toY - fromY) * et
        t += actualStep
        let dx = nx - prevX, dy = ny - prevY
        let dist = (dx * dx + dy * dy).squareRoot()
        let vel = dist / actualStep
        prevX = nx; prevY = ny
        frames.append(CursorFrame(
            timestamp: t, x: nx, y: ny, velocity: vel, isClicking: false))
    }
    return frames
}
