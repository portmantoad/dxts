// homunculus's driver for a native iOS app. One long UI test that takes commands from a
// folder in its own container (the Mac reads and writes it there) and answers in the same folder: no network, nothing
// to install. Commands, one JSON file each (cmd-<n>.json → out-<n>.json):
//   {"do": "launch", "bundle": "…"}            launch (or relaunch) the app
//   {"do": "snapshot"}                           the accessibility tree, with frames in points, and a screenshot PNG
//   {"do": "tap", "x": …, "y": …}                a tap at a point, in points from the screen's top left
//   {"do": "type", "text": "…"}                  type into what has keyboard focus
//   {"do": "swipe", "x": …, "y": …, "dx": …, "dy": …}
//   {"do": "screen"}                             the screen's size in points
//   {"do": "stop"}
import XCTest

final class DriverTests: XCTestCase {
    func testDrive() throws {
        // The runner is a sandboxed app on the simulator: it writes in its own container's tmp, which the Mac finds with
        // `simctl get_app_container <device> dev.homunculus.pilot.driver.xctrunner data`.
        let dir = ProcessInfo.processInfo.environment["HOMUNC_DRIVER_DIR"] ?? (NSTemporaryDirectory() + "homunc-driver")
        let fm = FileManager.default
        // a container kept from an earlier start (the simulator stayed booted) still holds its commands and answers:
        // cleared, so none is read or run again
        try? fm.removeItem(atPath: dir)
        try? fm.createDirectory(atPath: dir, withIntermediateDirectories: true)
        var app = XCUIApplication(bundleIdentifier: ProcessInfo.processInfo.environment["HOMUNC_APP"] ?? "dev.homunculus.pilot")
        var n = 0
        fm.createFile(atPath: "\(dir)/ready", contents: Data())
        while true {
            let cmdPath = "\(dir)/cmd-\(n).json"
            guard let data = fm.contents(atPath: cmdPath),
                  let cmd = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                Thread.sleep(forTimeInterval: 0.05); continue
            }
            var out: [String: Any] = ["n": n]
            switch cmd["do"] as? String {
            case "launch":
                if let b = cmd["bundle"] as? String { app = XCUIApplication(bundleIdentifier: b) }
                app.launch()
                out["ok"] = true
            case "snapshot":
                let snap = try app.snapshot()
                out["tree"] = node(snap)
                let shot = XCUIScreen.main.screenshot()
                let path = "\(dir)/shot-\(n).png"
                fm.createFile(atPath: path, contents: shot.pngRepresentation)
                out["screenshot"] = path
                out["screen"] = ["width": shot.image.size.width, "height": shot.image.size.height, "scale": shot.image.scale]
            case "tap":
                point(app, cmd["x"], cmd["y"]).tap()
                out["ok"] = true
            case "type":
                app.typeText(cmd["text"] as? String ?? "")
                out["ok"] = true
            case "swipe":
                let from = point(app, cmd["x"], cmd["y"])
                let to = from.withOffset(CGVector(dx: num(cmd["dx"]), dy: num(cmd["dy"])))
                from.press(forDuration: 0.05, thenDragTo: to)
                out["ok"] = true
            case "screen":
                let f = app.frame
                out["width"] = f.size.width; out["height"] = f.size.height
            case "stop":
                out["ok"] = true
                write(out, "\(dir)/out-\(n).json")
                return
            default:
                out["error"] = "unknown command"
            }
            write(out, "\(dir)/out-\(n).json")
            n += 1
        }
    }

    private func num(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }
    private func point(_ app: XCUIApplication, _ x: Any?, _ y: Any?) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: num(x), dy: num(y)))
    }
    private func node(_ s: XCUIElementSnapshot) -> [String: Any] {
        var d: [String: Any] = ["type": s.elementType.rawValue, "frame": [s.frame.origin.x, s.frame.origin.y, s.frame.size.width, s.frame.size.height],
                                "enabled": s.isEnabled, "selected": s.isSelected]
        if !s.label.isEmpty { d["label"] = s.label }
        if !s.identifier.isEmpty { d["id"] = s.identifier }
        if let v = s.value { d["value"] = "\(v)" }
        if let p = s.placeholderValue, !p.isEmpty { d["placeholder"] = p }
        if s.hasFocus { d["focus"] = true }
        let kids = s.children.map(node)
        if !kids.isEmpty { d["children"] = kids }
        return d
    }
    private func write(_ o: [String: Any], _ path: String) {
        let data = (try? JSONSerialization.data(withJSONObject: o)) ?? Data()
        FileManager.default.createFile(atPath: path + ".part", contents: data)
        try? FileManager.default.moveItem(atPath: path + ".part", toPath: path)
    }
}
