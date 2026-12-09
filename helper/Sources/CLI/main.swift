// asiair-send: command-line front end of the Astro Plan Sender.
//
//   asiair-send dump                 list every control the ASIAIR app shows (read-only)
//   asiair-send check FILE           read a send file and show what would be sent
//   asiair-send send FILE [--plan N] send the plans in FILE into the ASIAIR app

import AppKit
import ApplicationServices
import Foundation

func fail(_ msg: String) -> Never {
    FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
    exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
guard let cmd = args.first else {
    print("usage: asiair-send dump | check FILE | send FILE [--plan NAME]")
    print("       rpc-read --host H --key FILE | rpc-send FILE --host H --key FILE [--relay MONITOR:PORT] [--plan NAME] [--yes]")
    print("       rpc-delete --host H --key FILE --plan-id N")
    exit(2)
}

// Value of a `--flag value` option, or nil.
func opt(_ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    return args[i + 1]
}
// The --host and --key the direct-send (4700) commands need.
func rpcHostKey() throws -> (host: String, keyPEM: String) {
    guard let host = opt("--host") else { fail("needs --host (the ASIAIR's address)") }
    guard let key = opt("--key") else { fail("needs --key (your RSA key PEM file)") }
    let pem = try String(contentsOfFile: (key as NSString).expandingTildeInPath, encoding: .utf8)
    return (host, pem)
}

do {
    switch cmd {
    case "dump":
        let a = try ASIAIRApp()
        let w = try a.requireWindow()
        func walk(_ n: AXNode, _ depth: Int) {
            print(String(repeating: "  ", count: depth) + n.description)
            if depth < 30 { for c in n.children { walk(c, depth + 1) } }
        }
        walk(w, 0)

    case "tap":  // tap X Y in window points (development aid)
        let a = try ASIAIRApp()
        guard args.count >= 3, let x = Double(args[1]), let y = Double(args[2]), let w = a.window?.frame else { fail("usage: asiair-send tap X Y") }
        a.activate()
        let p = CGPoint(x: w.minX + x, y: w.minY + y)
        print("before", NSEvent.mouseLocation, "tapping", p)
        // tap X Y [plain|hid|session|app] [holdMs] [nodrag]
        let style = args.count > 3 ? args[3] : "plain"
        let hold = args.count > 4 ? Int(args[4]) ?? 80 : 80
        let drag = !args.contains("nodrag")
        switch style {
        case "hid": Mouse.tap(at: p, route: .hid, holdMs: hold, drag: drag)
        case "session": Mouse.tap(at: p, route: .session, holdMs: hold, drag: drag)
        case "app": Mouse.tap(at: p, route: .app(a.running.processIdentifier), holdMs: hold, drag: drag)
        case "appold": Mouse.appTap(at: p, pid: a.running.processIdentifier)
        default: Mouse.click(at: p)
        }
        usleep(300_000)
        print("after", NSEvent.mouseLocation)

    case "plans":  // list the plans on the ASIAIR
        let sender = try Sender(log: { print($0) })
        sender.verbose = args.contains("--verbose")
        _ = try sender.air.requireWindow()
        sender.air.activate()
        try sender.ensurePlanPage()
        print(try sender.planNames())

    case "dumpall":  // every window and the app's own children (read-only)
        let a = try ASIAIRApp()
        func walk(_ n: AXNode, _ depth: Int) {
            print(String(repeating: "  ", count: depth) + n.description)
            for c in n.children { walk(c, depth + 1) }
        }
        let wins: [AXUIElement] = a.app.attr(kAXWindowsAttribute) ?? []
        print("windows: \(wins.count)")
        for w in wins { walk(AXNode(w), 0) }
        print("--- app children")
        for c in a.app.children { print(c.description) }
        if let f: AXUIElement = a.app.attr(kAXFocusedUIElementAttribute) { print("focused:", AXNode(f).description) }

    case "probe":  // development aid: evaluate a few lookups on the current screen
        let a = try ASIAIRApp()
        let els = a.elements()
        for l in args.dropFirst() {
            let hits = els.filter { $0.label == l }
            print("\(l): \(hits.count) \(hits.map { $0.role })")
        }

    case "delete-test-plans":  // development aid: remove plans named "Sender test …"
        let sender = try Sender(log: { print($0) })
        sender.verbose = args.contains("--verbose")
        sender.debugFolder = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        for name in try sender.planNames() where name.hasPrefix("Sender test ") {
            try sender.deletePlan(name)
        }

    case "show-plan":  // development aid (read-only): show-plan "<plan>" <target> … prints each target's lines
        guard args.count >= 3 else { fail("usage: show-plan <plan> <target> …") }
        let sender = try Sender(log: { print($0) })
        sender.verbose = args.contains("--verbose")
        try sender.showPlan(args[1], targets: Array(args.dropFirst(2)).filter { $0 != "--verbose" })

    case "dumpapp":  // development aid: list another app's window by bundle id
        guard args.count >= 2, let r = NSRunningApplication.runningApplications(withBundleIdentifier: args[1]).first else { fail("not running") }
        let app = AXNode(AXUIElementCreateApplication(r.processIdentifier))
        let wins: [AXUIElement] = app.attr(kAXWindowsAttribute) ?? []
        func walk(_ n: AXNode, _ depth: Int) {
            print(String(repeating: "  ", count: depth) + n.description)
            if depth < 30 { for c in n.children { walk(c, depth + 1) } }
        }
        for w in wins { walk(AXNode(w), 0) }

    case "mode":  // switch the main screen's mode (Preview, Plan, …)
        guard args.count >= 2 else { fail("usage: asiair-send mode NAME") }
        let sender = try Sender(log: { print($0) })
        sender.verbose = args.contains("--verbose")
        _ = try sender.air.requireWindow()
        sender.air.activate()
        try sender.switchMode(to: args[1])
        print("now in \(args[1]) mode")

    case "check":
        guard args.count >= 2 else { fail("usage: asiair-send check FILE") }
        let file = try PlanFile.load(URL(fileURLWithPath: args[1]))
        for p in file.plans { print(p.summary) }

    case "send":
        guard args.count >= 2 else { fail("usage: asiair-send send FILE [--plan NAME]") }
        var file = try PlanFile.load(URL(fileURLWithPath: args[1]))
        if let i = args.firstIndex(of: "--plan"), i + 1 < args.count {
            file.plans = file.plans.filter { $0.name == args[i + 1] }
            if file.plans.isEmpty { fail("No plan called \(args[i + 1]) in the file.") }
        }
        let sender = try Sender(log: { print($0) })
        sender.debugFolder = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        sender.verbose = args.contains("--verbose")
        try sender.send(file.plans)

    case "rpc-read":  // direct route, read-only: list the plans on the rig over 4700
        let (host, keyPEM) = try rpcHostKey()
        let air = AirRPC(host: host)
        try air.connect()
        defer { air.close() }
        try air.verify(keyPEM: keyPEM)
        let plans = try air.listPlans()
        print("\(plans.count) plan(s) on \(host):")
        for p in plans {
            print("  \(p["id"] ?? "?"): \(p["plan_name"] ?? "?")")
        }
        if !plans.isEmpty {
            let wheel = try air.wheelNames()
            if !wheel.isEmpty { print("wheel slots: \(wheel.joined(separator: ", "))") }
        }

    case "read-plans":  // read-only: the planner's import data for every plan on the rig, and the link back
        // read-plans --host H --key FILE [--relay MONITOR:PORT] [--back URL]
        let (host, keyPEM) = try rpcHostKey()
        let back = PlanRead.allowedBack(opt("--back") ?? "http://localhost:8765/") ?? URL(string: "http://localhost:8765/")!
        let req = ReadRequest(id: "cli", rigId: "", rigName: "", host: host, back: back)
        let r = try PlanRead.read(req, host: host, keyPEM: keyPEM, relay: opt("--relay"))
        print("\(r.plans) plan(s), \(r.targets) target(s), read \(r.route); link \(r.url.absoluteString.count) characters")
        print(r.url.absoluteString)

    case "rpc-send":  // direct route: write the plan(s) over 4700 (guarded)
        guard args.count >= 2, !args[1].hasPrefix("-") else { fail("usage: asiair-send rpc-send FILE --host H --key FILE [--relay MONITOR:PORT] [--plan NAME] [--yes]") }
        var file = try PlanFile.load(URL(fileURLWithPath: args[1]))
        if let name = opt("--plan") {
            file.plans = file.plans.filter { $0.name == name }
            if file.plans.isEmpty { fail("No plan called \(name) in the file.") }
        }
        let (host, keyPEM) = try rpcHostKey()
        let allowAny = args.contains("--yes")
        for plan in file.plans {
            let r = try DirectSend.send(plan, host: host, keyPEM: keyPEM, allowAnyName: allowAny, relay: opt("--relay"))
            print("sent \(r.name) as plan id \(r.planId) (\(r.targets) target(s), not selected) to \(host), \(r.route)")
        }

    case "rpc-delete":  // direct route: delete a test plan over 4700
        guard let idStr = opt("--plan-id"), let id = Int(idStr) else { fail("needs --plan-id N") }
        let (host, keyPEM) = try rpcHostKey()
        try DirectSend.deleteTest(planId: id, host: host, keyPEM: keyPEM)
        print("deleted plan id \(id) on \(host)")

    default:
        fail("unknown command \(cmd)")
    }
} catch {
    fail("Error: \(error)")
}
