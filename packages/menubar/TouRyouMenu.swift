// TouRyou のメニューバー表示（macOS 専用。#291）。
//
// - `~/.touryou/current/bin/touryou supervisor status --json` を一定の間隔で読み、リポジトリごとの状態の一覧を出す。
// - 操作は 3 つだけ: 状態画面を開く（touryou ui --config）・daemon の起動し直し（touryou supervisor restart --config。確認つき）・メニューを閉じる。
// - apply・uninstall は出さない。トークン・stateDir は扱わない（status --json にも出ない）。
// - Dock には出さない（.accessory）。supervisor が起こす（packages/cli/src/menubar.ts）。
import AppKit
import Foundation

let touryouPath = NSHomeDirectory() + "/.touryou/current/bin/touryou"
let refreshInterval: TimeInterval = 30

/// このメニューを起こしたときの版（入れ物の Info.plist）。`current` のリンクは版上げで付け替わるので、起動時に 1 回だけ読む。
/// 「入っている版」（supervisor status の installedVersion）と違うとき、メニューの部品が古いまま動いていると分かる。
let runningVersion = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String

/// メニューバーのアイコン（Contents/Resources/menubar-template.png と @2x。テンプレート画像なので、明るさ・暗さに合わせて色が付く）。なければ文字にする。
let menuBarIcon: NSImage? = {
    let image = Bundle.main.image(forResource: "menubar-template")
    image?.isTemplate = true
    return image
}()

struct Entry {
    let config: String
    let repoRoot: String
    let state: String
    let failureKind: String?
}

struct Snapshot {
    let supervisorLoaded: Bool
    let installedVersion: String?
    let entries: [Entry]
    let error: String?
}

/// touryou を実行して、終了コードと標準出力を返す。実行できなければ nil。
func runTouryou(_ args: [String]) -> (status: Int32, output: Data)? {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: touryouPath)
    process.arguments = args
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    do {
        try process.run()
    } catch {
        return nil
    }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    return (process.terminationStatus, data)
}

/// status --json を読む。終了コードは見ない（supervisor が動いていないときも、JSON は返る）。
func fetchSnapshot() -> Snapshot {
    guard let result = runTouryou(["supervisor", "status", "--json"]) else {
        return Snapshot(supervisorLoaded: false, installedVersion: nil, entries: [], error: "touryou を実行できない")
    }
    guard let json = try? JSONSerialization.jsonObject(with: result.output) as? [String: Any] else {
        return Snapshot(supervisorLoaded: false, installedVersion: nil, entries: [], error: "状態を読めない")
    }
    let supervisor = json["supervisor"] as? [String: Any]
    let loaded = supervisor?["loaded"] as? Bool ?? false
    let version = supervisor?["installedVersion"] as? String
    var entries: [Entry] = []
    let items = json["entries"] as? [[String: Any]] ?? []
    for item in items {
        guard let config = item["config"] as? String else { continue }
        let repoRoot = item["repoRoot"] as? String ?? config
        let state = item["state"] as? String ?? "unknown"
        let failure = item["startFailure"] as? [String: Any]
        let kind = failure?["kind"] as? String
        entries.append(Entry(config: config, repoRoot: repoRoot, state: state, failureKind: kind))
    }
    let error = json["error"] as? String
    return Snapshot(supervisorLoaded: loaded, installedVersion: version, entries: entries, error: error)
}

func repoName(_ entry: Entry) -> String {
    let name = (entry.repoRoot as NSString).lastPathComponent
    return name.isEmpty ? entry.repoRoot : name
}

func stateLabel(_ entry: Entry) -> String {
    if let kind = entry.failureKind {
        return kind == "backoff" ? "起動に失敗中（待機中）" : "起動に失敗中"
    }
    switch entry.state {
    case "running": return "動いている"
    case "absent": return "停止"
    case "unresponsive": return "応答なし"
    case "missing": return "設定ファイルがない"
    case "invalid": return "設定に問題がある"
    default: return entry.state
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    private let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var snapshot: Snapshot? = nil
    private var refreshing = false
    private var timer: Timer? = nil

    func applicationDidFinishLaunching(_ notification: Notification) {
        setStatusTitle(failing: false)
        rebuildMenu()
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval: refreshInterval, repeats: true) { _ in
            self.refresh()
        }
    }

    private func refresh() {
        if refreshing { return }
        refreshing = true
        DispatchQueue.global().async {
            let result = fetchSnapshot()
            DispatchQueue.main.async {
                self.snapshot = result
                self.refreshing = false
                self.rebuildMenu()
            }
        }
    }

    /// アイコンがあればアイコン（失敗のときは横に「!」）、なければ文字を出す。
    private func setStatusTitle(failing: Bool) {
        guard let button = statusItem.button else { return }
        if let icon = menuBarIcon {
            button.image = icon
            button.imagePosition = failing ? .imageLeft : .imageOnly
            button.title = failing ? "!" : ""
        } else {
            button.title = failing ? "TouRyou !" : "TouRyou"
        }
        button.toolTip = "TouRyou"
    }

    private func plainItem(_ title: String) -> NSMenuItem {
        // action がないので、押せない（表示だけ）
        return NSMenuItem(title: title, action: nil, keyEquivalent: "")
    }

    private func rebuildMenu() {
        let menu = NSMenu()
        if let snap = snapshot {
            let failing = snap.entries.contains { $0.failureKind != nil }
            setStatusTitle(failing: failing)
            if let error = snap.error {
                menu.addItem(plainItem("状態を読めない: \(error)"))
            } else if !snap.supervisorLoaded {
                menu.addItem(plainItem("supervisor が読み込まれていない"))
            }
            if snap.entries.isEmpty && snap.error == nil {
                menu.addItem(plainItem("登録されたリポジトリがない"))
            }
            for entry in snap.entries {
                let item = NSMenuItem(title: "\(repoName(entry))　\(stateLabel(entry))", action: nil, keyEquivalent: "")
                item.toolTip = entry.config
                let sub = NSMenu()
                let open = NSMenuItem(title: "状態画面を開く", action: #selector(openUI(_:)), keyEquivalent: "")
                open.target = self
                open.representedObject = entry.config
                sub.addItem(open)
                let restart = NSMenuItem(title: "daemon を起動し直す…", action: #selector(restartDaemon(_:)), keyEquivalent: "")
                restart.target = self
                restart.representedObject = entry.config
                sub.addItem(restart)
                item.submenu = sub
                menu.addItem(item)
            }
            if let version = snap.installedVersion {
                menu.addItem(NSMenuItem.separator())
                if let running = runningVersion, running != version {
                    // 版上げのあと、このメニューの部品は古い版のまま動いている
                    menu.addItem(plainItem("入っている版: \(version)（このメニューは \(running) のまま動いている）"))
                } else {
                    menu.addItem(plainItem("入っている版: \(version)"))
                }
            }
        } else {
            menu.addItem(plainItem("状態を読み込み中…"))
        }
        menu.addItem(NSMenuItem.separator())
        let quit = NSMenuItem(title: "メニューを閉じる", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
        quit.target = NSApp
        menu.addItem(quit)
        statusItem.menu = menu
    }

    @objc private func openUI(_ sender: NSMenuItem) {
        guard let config = sender.representedObject as? String else { return }
        DispatchQueue.global().async {
            _ = runTouryou(["ui", "--config", config])
        }
    }

    @objc private func restartDaemon(_ sender: NSMenuItem) {
        guard let config = sender.representedObject as? String else { return }
        let alert = NSAlert()
        alert.messageText = "daemon を起動し直しますか？"
        alert.informativeText = "\(config)\n\n動いている daemon に終了を送ります。supervisor が、次の周（約 30 秒後）に起こし直します。その間、daemon は止まります。"
        alert.addButton(withTitle: "起動し直す")
        alert.addButton(withTitle: "やめる")
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() != .alertFirstButtonReturn { return }
        DispatchQueue.global().async {
            _ = runTouryou(["supervisor", "restart", "--config", config])
            DispatchQueue.main.async {
                self.refresh()
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
