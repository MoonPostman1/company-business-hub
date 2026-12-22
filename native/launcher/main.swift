import AppKit
import SwiftUI

private let root = Bundle.main.bundleURL.deletingLastPathComponent().resolvingSymlinksInPath()
private let env = ProcessInfo.processInfo.environment
private let enterprise = !(env["HUB_USERS_FILE"] ?? "").isEmpty
private let hubHome = env["HUB_HOME"].flatMap { $0.isEmpty ? nil : URL(fileURLWithPath: $0, relativeTo: root) } ?? root
private let invites = hubHome.appendingPathComponent("secrets/员工激活码", isDirectory: true)
private let hubPort = Int(env["HUB_PORT"] ?? "") ?? 3095
private let path = ["/usr/local/bin", "/opt/homebrew/bin", NSHomeDirectory()+"/.docker/bin",
                    "/Applications/Docker.app/Contents/Resources/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin",
                    env["PATH"] ?? ""].joined(separator: ":")

private let hubURL = "http://127.0.0.1:\(hubPort)/"

enum Probe { case ready, offline, occupied, otherMode }

private final class LocalOnly: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private let http: URLSession = {
    let c = URLSessionConfiguration.ephemeral
    c.httpShouldSetCookies = false
    c.httpCookieStorage = nil
    c.urlCache = nil
    c.timeoutIntervalForResource = 3
    return URLSession(configuration: c, delegate: LocalOnly(), delegateQueue: nil)
}()

func probe() async -> Probe {
    guard (1...65535).contains(hubPort), let url = URL(string: hubURL + "api/health") else { return .occupied }
    do {
        let (data, response) = try await http.data(for: URLRequest(url: url, timeoutInterval: 2))
        let status = (response as? HTTPURLResponse)?.statusCode
        guard status == 200, let obj = try? JSONSerialization.jsonObject(with: data) as? [String:Any],
              obj["app"] as? String == "lzx-hub-v1", obj["engine"] as? String == "harness",
              let demo = obj["demo"] as? Bool else { return .occupied }
        let login = obj["login"] as? String
        return !demo && login == (enterprise ? "token" : "password") ? .ready : .otherMode
    } catch let error as URLError where error.code == .cannotConnectToHost {
        return .offline
    } catch { return .occupied }
}

enum Status: Equatable {
    case idle, loading, ready, failed(String)
    var busy: Bool { self == .loading }
    var error: String? { if case let .failed(text) = self { return text }; return nil }
}

@MainActor
final class Launcher: NSObject, ObservableObject, NSApplicationDelegate, NSWindowDelegate {
    @Published var state: Status = .idle
    private var owned: Process?
    private var window: NSWindow!
    private var quitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let app = NSMenu()
        app.addItem(withTitle: "退出总启动器", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let firstItem = NSMenuItem()
        menu.addItem(firstItem)
        firstItem.submenu = app
        NSApp.mainMenu = menu
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 490, height: 360),
                          styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "LZX Work 总启动器"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = true
        window.isReleasedWhenClosed = false
        window.delegate = self
        let panel = NSHostingView(rootView: Panel(launcher: self))
        window.contentView = panel
        window.setContentSize(panel.fittingSize)
        window.center()
        show()
        launch()
    }

    func show() {
        window.deminiaturize(nil)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        // Reopening from Finder or the Dock shows controls, never starts a second instance.
        if state.error != nil { launch() }
        return true
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        if let p = owned, p.isRunning { p.terminate() }
    }

    func launch(route: String = "") {
        guard !quitting, !state.busy else { return }
        state = .loading
        Task { await start(route: route) }
    }

    private func start(route: String) async {
        let manager = FileManager.default
        func fail(_ message: String) { state = .failed(message) }
        func ready() {
            state = .ready
            if let url = URL(string: hubURL + route), !NSWorkspace.shared.open(url) {
                fail("请在浏览器打开 " + hubURL)
            }
        }
        switch await probe() {
        case .ready: ready(); return
        case .occupied: fail("端口 \(hubPort) 被占用或无响应，请检查后重试。"); return
        case .otherMode: fail("此端口运行旧版本或其他登录模式，请先关闭原服务。"); return
        case .offline: break
        }
        guard !quitting else { return }
        guard manager.fileExists(atPath: root.appendingPathComponent("hub/launch.mjs").path),
              manager.fileExists(atPath: root.appendingPathComponent("hub/harness/plugin/index.js").path) else {
            fail("请把总启动器放回业务中台项目根目录。"); return
        }
        guard path.split(separator: ":").contains(where: { manager.isExecutableFile(atPath: String($0)+"/node") }) else {
            fail("未找到 Node.js，请安装 22.18 或更高版本。"); return
        }
        let proc: Process
        if let running = owned, running.isRunning {
            proc = running
        } else {
            proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/bin/zsh")
            proc.arguments = ["./native/launcher/start-hub.zsh"]
            proc.currentDirectoryURL = root
            proc.environment = env.merging(["PATH":path]) { _,new in new }
            proc.standardInput = FileHandle.nullDevice
            proc.standardOutput = FileHandle.nullDevice
            proc.standardError = FileHandle.nullDevice
            proc.terminationHandler = { [weak self] child in
                Task { @MainActor in
                    guard let self, !self.quitting, self.owned === child else { return }
                    self.owned = nil
                    if self.state == .ready { self.state = .idle }
                }
            }
            do { try proc.run(); owned = proc }
            catch { fail("无法启动，请检查目录和执行权限。"); return }
        }
        for _ in 0..<360 {
            try? await Task.sleep(nanoseconds: 500_000_000)
            if quitting { return }
            if await probe() == .ready { ready(); return }
            if !proc.isRunning {
                switch proc.terminationStatus {
                case 40: fail("未找到 Docker，请检查本机安装。")
                case 41: fail("请启动 Colima 或 Docker Desktop 后重试。")
                case 42: fail("请检查 Docker Compose 是否已安装。")
                default: fail("启动未完成，请检查数据库和项目依赖。")
                }
                return
            }
        }
        fail("准备时间较长，可稍后重试。")
    }
}

private let brand = Color(red: 0.035, green: 0.43, blue: 0.36)

struct Panel: View {
    @ObservedObject var launcher: Launcher
    private var main: Status { launcher.state }

    func indicator(_ status: Status, onDark: Bool = false) -> some View {
        HStack(spacing: 5) {
            if status.busy {
                ProgressView().controlSize(.mini)
            } else {
                Circle().fill(status == .ready ? (onDark ? Color.mint : Color.green) :
                              status.error != nil ? Color.orange : Color.secondary).frame(width: 7, height: 7)
            }
            Text(status == .ready ? "已就绪" : status.busy ? "启动中" : status.error != nil ? "需检查" : "未启动")
                .font(.system(size: 12, weight: .medium))
        }
    }

    func shortcut(_ label: String, icon: String, route: String) -> some View {
        Button { launcher.launch(route: route) } label: {
            Label(label, systemImage: icon).frame(maxWidth: .infinity).padding(.vertical, 7)
                .background(Color.white.opacity(0.13), in: RoundedRectangle(cornerRadius: 8))
        }.buttonStyle(.plain).disabled(main.busy)
    }

    var body: some View {
        VStack(spacing: 14) {
            HStack(spacing: 9) {
                Image(nsImage: NSApp.applicationIconImage).resizable().frame(width: 42, height: 42)
                Text("LZX Work").font(.system(size: 21, weight: .bold))
                Text("总启动器").font(.system(size: 13)).foregroundStyle(.secondary)
                Spacer()
                Button { NSWorkspace.shared.open(root) } label: {
                    Label("项目目录", systemImage: "folder")
                }.buttonStyle(.plain).foregroundStyle(.secondary)
            }
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 10) {
                            Text("办公助手").font(.system(size: 22, weight: .semibold))
                            indicator(main, onDark: true)
                        }
                        Text(main.error ?? (main.busy ? "正在检查数据库和中台服务…" :
                            (enterprise ? "组织账号登录" : "员工账号登录") + "  ·  \(hubPort)"))
                            .font(.system(size: 12)).opacity(0.9).lineLimit(2)
                    }
                    Spacer()
                    Button { launcher.launch() } label: {
                        HStack(spacing: 6) {
                            Text(main.error != nil ? "重试" : main.busy ? "请稍候" : "进入工作台")
                            Image(systemName: "arrow.up.right")
                        }.font(.system(size: 13, weight: .semibold)).foregroundStyle(brand)
                         .padding(.horizontal, 15).padding(.vertical, 10)
                         .background(Color.white, in: Capsule())
                    }.buttonStyle(.plain).disabled(main.busy)
                }.frame(height: 58)
                HStack(spacing: 9) {
                    shortcut("工作概览", icon: "square.grid.2x2", route: "#home")
                    shortcut("审批中心", icon: "checklist", route: "#approval")
                    shortcut("消息中心", icon: "bell", route: "#messages")
                }
            }
            .padding(20).foregroundStyle(Color.white)
            .background(LinearGradient(colors: [Color(red: 0.055, green: 0.225, blue: 0.24),brand],
                                       startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 17))
            HStack {
                Label("DeepSeek Harness", systemImage: "sparkles").foregroundStyle(brand)
                Spacer()
                Text("业务办理须本人确认，差旅写入另行授权").foregroundStyle(.secondary)
            }.font(.system(size: 12)).padding(.horizontal, 3)
            Divider()
            HStack {
                if !enterprise {
                    Button {
                        NSWorkspace.shared.open(invites)
                    } label: {
                        Label("激活码文件夹", systemImage: "folder")
                    }.disabled(!FileManager.default.fileExists(atPath: invites.path))
                     .buttonStyle(.plain).foregroundStyle(brand).help("仅供本机管理员分发，每人一份")
                }
                Text("关窗后继续运行，退出仅停止本次启动的服务。")
                    .font(.system(size: 11)).foregroundStyle(.secondary)
                Spacer()
                Button("退出启动器") { NSApp.terminate(nil) }.buttonStyle(.plain)
            }.padding(.horizontal, 3)
        }
        .padding(.horizontal, 22).padding(.top, 36).padding(.bottom, 20)
        .frame(width: 510).fixedSize(horizontal: false, vertical: true).tint(brand)
    }
}

@main
struct Entry {
    @MainActor static func main() {
        let app = NSApplication.shared
        let launcher = Launcher()
        app.setActivationPolicy(.regular)
        app.delegate = launcher
        withExtendedLifetime(launcher) { app.run() }
    }
}
