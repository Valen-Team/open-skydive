import AppKit
import ApplicationServices

// Both roles run the same binary. Only the foreground role issues AX requests.
let app = NSApplication.shared
let args = CommandLine.arguments
let target = args.count == 3 && args[1] == "--target"
let scenario = args.last!
guard args.count == 3, target || args[1] == "--run",
      ["cooperative", "activate", "stop", "unknown"].contains(scenario) else {
    print("Usage: probe --run cooperative|activate|stop|unknown")
    exit(2)
}
if !target && !AXIsProcessTrusted() {
    print("Accessibility permission unavailable. No action dispatched.")
    exit(2)
}
app.setActivationPolicy(.regular)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 300, height: 100),
                      styleMask: [.titled], backing: .buffered, defer: false)
window.title = target ? "AX probe — target" : "AX probe — typing"
window.center()
window.setFrameOrigin(NSPoint(x: window.frame.minX + (target ? 160 : -160), y: window.frame.minY))
let field = NSTextField(frame: NSRect(x: 20, y: 55, width: 260, height: 26))
window.contentView!.addSubview(field)
let buttonTitle = "Increment probe counter"
var count = 0
var events: [String] = []
var recording = false
let parentPID = getppid()

func observe(_ name: Notification.Name, _ object: AnyObject, _ label: String) {
    _ = NotificationCenter.default.addObserver(forName: name, object: object, queue: .main) { _ in
        if recording { events.append(label) }
    }
}
observe(NSApplication.didBecomeActiveNotification, app, "active")
observe(NSApplication.didResignActiveNotification, app, "inactive")
observe(NSWindow.didBecomeKeyNotification, window, "key")
observe(NSWindow.didResignKeyNotification, window, "resigned")
observe(NSControl.textDidEndEditingNotification, field, "editing-ended")

class Counter: NSObject {
    @objc func increment() {
        count += 1
        if scenario == "activate" {
            app.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
        }
    }
}
let counter = Counter()
func startTarget() {
    let button = NSButton(title: buttonTitle, target: counter, action: #selector(Counter.increment))
    button.frame = NSRect(x: 20, y: 10, width: 260, height: 34)
    window.contentView!.addSubview(button)
    window.orderFrontRegardless()
    // Return focus only after actually becoming key. The final snapshot alone should look clean.
    _ = NotificationCenter.default.addObserver(forName: NSWindow.didBecomeKeyNotification,
                                               object: window, queue: .main) { _ in
        if scenario == "activate" && count > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) {
                NSRunningApplication(processIdentifier: parentPID)?.activate(options: [])
            }
        }
    }
    DispatchQueue.global().async {
        while let command = readLine() {
            DispatchQueue.main.async {
                if command == "arm" {
                    recording = true
                    print("ready \(count)")
                } else if command == "verify" {
                    // Withhold the observation in the fault case. Only the later audit sees it.
                    if scenario != "unknown" { print("observed \(count)") }
                } else if command == "audit" {
                    print("\(count) \(field.stringValue.isEmpty) \(events.joined(separator: ","))")
                    exit(0)
                }
                fflush(stdout)
            }
        }
        exit(2) // Parent closed its pipe.
    }
}

func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

func findButton(_ element: AXUIElement, depth: Int = 0) -> AXUIElement? {
    if attribute(element, kAXRoleAttribute) as? String == kAXButtonRole,
       attribute(element, kAXTitleAttribute) as? String == buttonTitle { return element }
    if depth < 4, let children = attribute(element, kAXChildrenAttribute) as? [AXUIElement] {
        for child in children {
            if let button = findButton(child, depth: depth + 1) { return button }
        }
    }
    return nil
}

let child = Process(), commands = Pipe(), replies = Pipe()
func send(_ command: String) {
    commands.fileHandleForWriting.write(Data((command + "\n").utf8))
}

func fail(_ message: String) -> Never {
    print("\(scenario) FAIL \(message)")
    if child.isRunning { child.terminate() }
    exit(1)
}

func focused() -> Bool {
    app.isActive && window.isKeyWindow && field.currentEditor() != nil &&
        window.firstResponder === field.currentEditor() &&
        NSWorkspace.shared.frontmostApplication?.processIdentifier == getpid()
}

func typeLocal(_ character: String, code: UInt16) {
    guard focused() else { events.append("typing-skipped"); return }
    // Send only through this application's responder chain, never the system event stream.
    for kind in [NSEvent.EventType.keyDown, .keyUp] {
        let event = NSEvent.keyEvent(with: kind, location: .zero, modifierFlags: [],
            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
            context: nil, characters: character, charactersIgnoringModifiers: character,
            isARepeat: false, keyCode: code)!
        app.sendEvent(event)
    }
}
var attempts = 0
var result: AXError?
var moved = false
var sampling: Timer?
var button: AXUIElement?
var cancelled = false
var outcome: String?
var verificationTimedOut = false
var origin = NSPoint.zero

func finish(_ decision: String) {
    guard outcome == nil else { return }
    outcome = decision
    typeLocal("c", code: 8)
    send("audit")
}

func dispatchOnce() {
    guard !cancelled else { finish("stopped"); return }
    guard focused(), events.isEmpty, !moved, let button else { fail("preflight failed") }
    attempts += 1
    // Keep AppKit delivering focus notifications and local typing during the AX call.
    DispatchQueue.global().async {
        let status = AXUIElementPerformAction(button, kAXPressAction as CFString)
        DispatchQueue.main.async { result = status }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { typeLocal("b", code: 11) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
        send("verify")
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            guard outcome == nil else { return }
            verificationTimedOut = true
            finish("uncertain")
        }
    }
}

func exercise() {
    guard focused() else { fail("foreground setup failed") }
    origin = NSEvent.mouseLocation
    recording = true
    sampling = Timer.scheduledTimer(withTimeInterval: 0.01, repeats: true) { _ in
        if NSEvent.mouseLocation != origin { moved = true }
        if !focused() && !events.contains("focus-lost") { events.append("focus-lost") }
    }
    typeLocal("a", code: 0)
    guard field.stringValue == "a" else { fail("initial typing failed") }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { dispatchOnce() }
    if scenario == "stop" { cancelled = true }
}

func evaluate(_ line: String) {
    if NSEvent.mouseLocation != origin { moved = true }
    sampling?.invalidate()
    recording = false
    let parts = line.split(separator: " ", omittingEmptySubsequences: false)
    guard parts.count == 3, let delta = Int(parts[0]) else { fail("invalid audit") }
    let targetEmpty = parts[1] == "true"
    let targetEvents = parts[2].split(separator: ",")
    let stopped = scenario == "stop"
    let expected = stopped || events.contains("typing-skipped") ? "ac" : "abc"
    let matches = field.stringValue == expected
    let clean = events.isEmpty && targetEvents.isEmpty
    let detected = events.contains("resigned") && events.contains("key") &&
        targetEvents.contains("key") && targetEvents.contains("resigned")
    let validFocus = scenario == "activate" ? detected : clean
    let isolation = clean && focused() && matches && targetEmpty && !moved
    let ok = validFocus && focused() && matches && targetEmpty && !moved && attempts == (stopped ? 0 : 1) &&
        delta == attempts && (stopped || result == .success) &&
        verificationTimedOut == (scenario == "unknown") &&
        outcome == (stopped ? "stopped" : scenario == "unknown" ? "uncertain" : "verified")
    print("\(scenario) \(ok ? "PASS" : "FAIL") attempts=\(attempts) AX=\(result?.rawValue.description ?? "none")",
          "delta=\(delta) outcome=\(outcome ?? "missing") timedOut=\(verificationTimedOut) isolation=\(isolation ? "PASS" : "FAIL")",
          "foregroundEvents=\(events) targetEvents=\(targetEvents) finalFocus=\(focused())",
          "foreground=\(matches ? expected : "mismatch") targetEmpty=\(targetEmpty) pointerMoved=\(moved)")
    exit(ok ? 0 : 1)
}

func prepare(_ root: AXUIElement) {
    if let windows = attribute(root, kAXWindowsAttribute) as? [AXUIElement], windows.count == 1,
       let match = findButton(windows[0]) {
        button = match
        app.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(field)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { send("arm") }
    } else {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { prepare(root) }
    }
}

func startForeground() {
    child.executableURL = Bundle.main.executableURL!
    child.arguments = ["--target", scenario]
    child.standardInput = commands
    child.standardOutput = replies
    do { try child.run() } catch { fail(error.localizedDescription) }
    DispatchQueue.global().async {
        // Each line is a response to one command. Never interpret a late verification as an audit.
        var buffer = Data()
        while true {
            let chunk = replies.fileHandleForReading.availableData
            if chunk.isEmpty { break }
            buffer.append(chunk)
            while let end = buffer.firstIndex(of: 10) {
                let line = String(decoding: buffer[..<end], as: UTF8.self)
                buffer.removeSubrange(...end)
                DispatchQueue.main.async {
                    if line == "ready 0" { exercise() }
                    else if line.hasPrefix("observed ") {
                        finish(line == "observed 1" && result == .success ? "verified" : "uncertain")
                    } else if outcome != nil { evaluate(line) }
                    else { fail("unexpected target state") }
                }
            }
        }
        DispatchQueue.main.async { fail("target exited before audit") }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 10) { fail(attempts == 0 ? "setup timeout" : "uncertain after dispatch, no retry") }
    prepare(AXUIElementCreateApplication(child.processIdentifier))
}
DispatchQueue.main.async { target ? startTarget() : startForeground() }
app.run()
