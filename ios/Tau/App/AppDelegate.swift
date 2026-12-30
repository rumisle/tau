import UIKit
import Display
import NavigationBarImpl
import UIKitRuntimeUtils
import SwiftSignalKit
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    private var mainWindow: Window1!
    private var statusBarHost: ApplicationStatusBarHost?
    private var context: AppContext?
    private var themeDisposable: Disposable?
    private var appearanceDisposable: Disposable?
    private var notificationController: NotificationContainerController?
    private let answersDisposable = MetaDisposable()
    private var navigationController: NavigationController?

    // Apple's scene life cycle, which an app built with the iOS 27 SDK must adopt or it does not launch (it exits at
    // once): the app's state, its store and its pushes, at launch; its window when its one scene connects
    // (SceneDelegate), which is where Telegram's window stack is made.
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        TauTiming.startFrameMonitor()
        // Display only knows the NavigationBar protocol; the app picks the implementation, as Telegram's AppDelegate does.
        defaultNavigationBarImpl = { presentationData in
            return NavigationBarImpl(presentationData: presentationData)
        }
        installTelegramComponentFactories()

        let themeContext = ThemeContext()
        themeContext.observeTextSize()
        let context = AppContext(store: makeStore(), themeContext: themeContext)
        self.context = context
        LiveActivityController.shared.attach(store: context.store)
        ShareBridge.shared.attach(store: context.store)
        // Apple's pushes: set before launch finishes, so a tap or a reply that launched tau is delivered.
        UNUserNotificationCenter.current().delegate = self
        if context.store is MultiStore {
            PushRegistration.shared.start()
        }
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            PushRegistration.shared.refreshAuthorization()
            // As Telegram's handleDidBecomeActive: Telegram's shared display link runs in the foreground only, and one
            // made while the app was still launching (inactive, as a chat opened at launch makes it) thinks it is not.
            SharedDisplayLinkDriver.shared.updateForegroundState(true)
        }
        NotificationCenter.default.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
            SharedDisplayLinkDriver.shared.updateForegroundState(false)
        }
        return true
    }

    /// The one scene's configuration, as Info.plist's scene manifest names it: SceneDelegate.
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    /// The app's window in its scene: Telegram's window stack, a native window hosting Display's Window1, which drives
    /// layout (keyboard, status bar, safe areas) for every ViewController as a ContainerViewLayout. Made once.
    func connect(_ windowScene: UIWindowScene) -> UIWindow? {
        guard self.window == nil, let context = self.context else {
            return self.window
        }
        let themeContext = context.themeContext
        let (window, hostView) = nativeWindowHostView()
        window.windowScene = windowScene
        window.frame = windowScene.coordinateSpace.bounds
        let statusBarHost = ApplicationStatusBarHost(scene: windowScene)
        self.statusBarHost = statusBarHost
        self.mainWindow = Window1(hostView: hostView, statusBarHost: statusBarHost)
        self.window = window
        themeContext.observeSystemStyle(hostView.systemUserInterfaceStyle)

        let makeRoot: () -> (RootTabController, ChatListController) = {
            let chatList = ChatListController(context: context)
            let accounts = AccountsController(context: context)
            let root = RootTabController(context: context, tabs: [
                RootTabController.Tab(id: AnyHashable("accounts"), title: "Accounts", animation: "TabContacts", animationOffset: CGPoint(), controller: accounts),
                RootTabController.Tab(id: AnyHashable("chats"), title: "Chats", animation: "TabChats", animationOffset: CGPoint(x: 0.0, y: UIScreenPixel), controller: chatList),
                RootTabController.Tab(id: AnyHashable("settings"), title: "Settings", animation: "TabSettings", animationOffset: CGPoint(), controller: SettingsController(context: context)),
            ], selected: AnyHashable("chats"))
            accounts.badgeChanged = { [weak root] count in
                root?.setBadge(count > 0 ? "\(count)" : nil, for: AnyHashable("accounts"))
            }
            return (root, chatList)
        }
        let (root, chatList) = makeRoot()
        let navigationController = NavigationController(mode: .single, theme: context.theme.navigationControllerTheme)
        navigationController.setViewControllers([root], animated: false)
        context.replaceStore = { [weak self] _ in
            let (root, _) = makeRoot()
            navigationController.setViewControllers([root], animated: false)
            root.select(id: AnyHashable("settings"))
            self?.observeAnswers(context: context)
        }
        self.mainWindow.viewController = navigationController
        self.navigationController = navigationController
        // The intents' links (NewChatIntent: the Action button, a control, Siri), an intent that launched the app's too.
        TauIntents.handler = { [weak self] url in
            _ = self?.application(UIApplication.shared, open: url)
        }

        // Telegram's in-app notifications: banners over everything, in the window's top level.
        let notificationController = NotificationContainerController(context: context.telegram)
        self.notificationController = notificationController
        self.mainWindow.topLevelOverlayControllers = [notificationController]
        self.observeAnswers(context: context)

        context.telegramShared.mainWindow = self.mainWindow
        self.themeDisposable = (themeContext.theme |> deliverOnMainQueue).start(next: { theme in
            context.telegramShared.update(presentationData: theme.presentationData)
            hostView.containerView.backgroundColor = theme.chatList.backgroundColor
            navigationController.updateTheme(theme.navigationControllerTheme)
            LiveActivityController.shared.setAccent(theme.accent.rgb(for: theme.builtin))
        })
        // System controls (keyboard, menus) follow the theme; with Auto-Night they follow the phone, which drives it.
        // On each change of either: Auto-Night turned on with the theme unchanged must lift the override, or the
        // window keeps the phone's dark mode from the app until it is launched again.
        self.appearanceDisposable = (combineLatest(themeContext.theme, themeContext.settingsSignal) |> deliverOnMainQueue).start(next: { theme, settings in
            window.overrideUserInterfaceStyle = settings.autoNight ? .unspecified : (theme.overallDarkAppearance ? .dark : .light)
        })

        window.makeKeyAndVisible()
        self.applyDebugLaunchArguments(context: context, chatList: chatList, root: root, navigationController: navigationController)
        return window
    }

    /// A chat's new answer, as Telegram's ApplicationContext shows a message: not for the chat on screen, a banner for
    /// another while the app is in the foreground; a tap opens the chat.
    private func observeAnswers(context: AppContext) {
        self.answersDisposable.set((context.store.answers |> deliverOnMainQueue).start(next: { [weak self] answer in
            guard let self, UIApplication.shared.applicationState == .active, InAppNotificationSettings.banners else {
                return
            }
            // Not for the chat on screen, a new one too (its draft ID until the server made it). It may have the answer
            // as unread for a moment: what is seen is marked read as it shows, throttled (docs/reading-position.md).
            if let chat = self.navigationController?.topViewController as? ChatController, ((context.store as? MultiStore)?.realId(chat.conversationId) ?? chat.conversationId) == answer.conversationId {
                return
            }
            if InAppNotificationSettings.vibrate {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            let item = ChatNotificationItem(conversationId: answer.conversationId, title: answer.title, text: answer.text, theme: context.theme.presentationTheme, tapAction: { [weak self] in
                self?.notificationController?.removeItemsWithGroupingKey(answer.conversationId)
                self?.openChat(answer.conversationId, context: context)
                return false
            })
            self.notificationController?.enqueue(item)
        }))
    }

    /// Opens a chat over whatever is on screen, as Telegram's banner and push taps do; at one of its messages, marked.
    private func openChat(_ id: Int, context: AppContext, focus: ChatFocus? = nil) {
        guard let navigationController = self.navigationController else {
            return
        }
        if focus == nil, let chat = navigationController.topViewController as? ChatController, chat.conversationId == id {
            return
        }
        navigationController.pushViewController(ChatController(context: context, conversationId: id, focus: focus))
    }

    /// tau's links (TauLink, docs/links.md): what a push or the Live Activity opens (server/src/notifier.ts), a link
    /// tapped in a chat, or one from anywhere else. With scenes the system gives them to the scene (SceneDelegate), which
    /// passes them here.
    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        guard let link = TauLink(url) else {
            return false
        }
        switch link {
        case let .chat(server, conversation, entry, quote):
            self.withChat(serverId: server, local: conversation) { [weak self] id, context in
                // The message, its quoted words marked as a search's are.
                let terms = quote.map { [SearchTerm(tokens: $0.lowercased().split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init), prefix: false, variants: [])] } ?? []
                self?.openChat(id, context: context, focus: entry.map { ChatFocus(entryId: $0, terms: terms) })
            }
        case .accounts:
            guard let navigationController = self.navigationController, let root = navigationController.viewControllers.first as? RootTabController else {
                return false
            }
            navigationController.popToRoot(animated: false)
            root.select(id: AnyHashable("accounts"))
        case let .newChat(text, server, model):
            guard let context = self.context, let navigationController = self.navigationController else {
                return false
            }
            let store = context.store
            let slot = server.flatMap { TauLink.server($0, in: store)?.slot } ?? store.recentServers().first?.slot ?? 0
            let id = store.createConversation(server: slot)
            let chat = ChatController(context: context, conversationId: id)
            navigationController.pushViewController(chat)
            if let text, !text.isEmpty {
                Queue.mainQueue().after(0.5) {
                    chat.setDraft(text)
                }
            }
            // The model asked for, when the server has it ("provider/id" or the ID alone); else the server's default.
            if let model, let tauServer = store.server(slot) {
                let _ = (tauServer.models() |> take(1) |> deliverOnMainQueue).start(next: { models in
                    if let found = models.first(where: { "\($0.provider)/\($0.id)" == model }) ?? models.first(where: { $0.id == model }) {
                        store.configure(id, model: found, thinkingLevel: nil)
                    }
                })
            }
        }
        return true
    }

    /// The app's ID for a server's chat, once the server has said who it is (at launch it may not have yet).
    private func withChat(serverId: String?, local: Int, _ body: @escaping (Int, AppContext) -> Void) {
        guard let context = self.context else {
            return
        }
        // By the server's ID, or as links name it, its first characters.
        let find = { () -> TauServer? in
            guard let serverId, !serverId.isEmpty else {
                return nil
            }
            return TauLink.server(serverId, in: context.store)
        }
        if let server = find() {
            body(MultiStore.global(server.slot, local), context)
            return
        }
        // The servers' IDs come with their hellos; until then, a server cached from before.
        var attempts = 0
        func retry() {
            attempts += 1
            Queue.mainQueue().after(0.5) {
                if let server = find() {
                    body(MultiStore.global(server.slot, local), context)
                } else if attempts < 20 {
                    retry()
                } else if let server = context.store.servers.first {
                    body(MultiStore.global(server.slot, local), context)
                }
            }
        }
        retry()
    }

    // MARK: - Apple's push

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushRegistration.shared.didRegister(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NSLog("[tau] no APNs token: \(error.localizedDescription)")
    }

    /// Chats read on another device (docs/notifications.md): their notifications go, as Telegram's do.
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any], fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        guard let tau = userInfo["tau"] as? [String: Any], let server = tau["server"] as? String, let read = tau["read"] as? [Int], !read.isEmpty else {
            completionHandler(.noData)
            return
        }
        PushRegistration.shared.clearDelivered(serverId: server, localIds: read) {
            completionHandler(.newData)
        }
    }

    /// A reply from a notification: sent as from the chat's field, while iOS lets tau run, until the server has it.
    private func reply(_ text: String, serverId: String?, local: Int, completion: @escaping () -> Void) {
        var task = UIBackgroundTaskIdentifier.invalid
        var finished = false
        let finish = {
            guard !finished else {
                return
            }
            finished = true
            completion()
            if task != .invalid {
                UIApplication.shared.endBackgroundTask(task)
            }
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "tau.reply") {
            finish()
        }
        self.withChat(serverId: serverId, local: local) { id, context in
            // Woken in the background: a socket the server has closed meanwhile is replaced now, not after a ping.
            (context.store.server(of: id) as? ServerStore)?.wake()
            context.store.send(text, to: id)
            context.store.markSeen(id)
            // The outbox keeps it on disk and sends it once connected; until then, tau stays.
            let disposable = MetaDisposable()
            disposable.set((context.store.dialogsSignal() |> deliverOnMainQueue).start(next: { dialogs in
                guard let dialog = dialogs.first(where: { $0.id == id }) else {
                    return
                }
                if dialog.outgoing == nil || dialog.hasFailedMessage {
                    disposable.dispose()
                    // A moment for the Live Activity's start to reach the server.
                    Queue.mainQueue().after(1.0, finish)
                }
            }))
            Queue.mainQueue().after(25.0) {
                disposable.dispose()
                finish()
            }
        }
    }

    /// For screenshots and UI checks from the command line, e.g.
    /// `xcrun simctl launch booted <bundle ID> -openChat 2 -send "hello"`.
    private func applyDebugLaunchArguments(context: AppContext, chatList: ChatListController, root: RootTabController, navigationController: NavigationController) {
        let defaults = UserDefaults.standard
        // -theme classic|day|night|tintedNight (light and dark map to Classic and Tinted Night).
        if let name = defaults.string(forKey: "theme") {
            let aliases: [String: TauTheme.Builtin] = ["light": .classic, "dark": .tintedNight]
            if let builtin = aliases[name] ?? TauTheme.Builtin(rawValue: name) {
                context.themeContext.force(builtin)
            }
        }
        // -accent pink|blue|…: the app's accent.
        if let name = defaults.string(forKey: "accent"), let accent = TauTheme.Accent(rawValue: name) {
            context.themeContext.update { $0.accent = accent }
        }
        // -appearance YES, -dictationSettings YES: that settings screen on top.
        if defaults.bool(forKey: "appearance") || defaults.bool(forKey: "dictationSettings") {
            Queue.mainQueue().after(0.5) {
                navigationController.pushViewController(defaults.bool(forKey: "appearance") ? AppearanceController(context: context) : DictationController(context: context), animated: false)
            }
        }
        // -wrapCode YES|NO
        if defaults.object(forKey: "wrapCode") != nil {
            let value = defaults.bool(forKey: "wrapCode")
            context.themeContext.update { $0.wrapCode = value }
        }
        // -tab accounts|chats|settings
        if let tab = defaults.string(forKey: "tab") {
            Queue.mainQueue().after(0.3) {
                root.select(id: AnyHashable(tab))
            }
        }
        if defaults.object(forKey: "sendTo") != nil, let text = defaults.string(forKey: "send") {
            let conversationId = defaults.integer(forKey: "sendTo")
            Queue.mainQueue().after(1.0) {
                context.store.send(text, to: conversationId)
            }
        }
        if defaults.bool(forKey: "compose") {
            Queue.mainQueue().after(1.0) {
                chatList.compose()
            }
        }
        if defaults.object(forKey: "scrollTo") != nil, defaults.object(forKey: "openChat") != nil {
            context.store.setScrollState(ChatScrollState(messageId: defaults.integer(forKey: "scrollTo"), offset: 0.0), for: defaults.integer(forKey: "openChat"))
        }
        // -memory YES: Settings > Memory of the first server; -memoryFile /path: and that file; -memoryDreams YES: its dreams.
        if defaults.bool(forKey: "memory") || defaults.string(forKey: "memoryFile") != nil || defaults.bool(forKey: "memoryDreams") {
            Queue.mainQueue().after(0.8) {
                let slot = context.store.servers.first?.slot ?? 0
                navigationController.pushViewController(MemoryController(context: context, slot: slot), animated: false)
                if let path = defaults.string(forKey: "memoryFile") {
                    navigationController.pushViewController(MemoryFileController(context: context, slot: slot, path: path), animated: false)
                }
                if defaults.bool(forKey: "memoryDreams") {
                    navigationController.pushViewController(MemoryDreamsController(context: context, slot: slot), animated: false)
                }
            }
        }
        // -timers YES: Settings > Timers of the first server; -timer N: and that timer's page (docs/timers.md).
        if defaults.bool(forKey: "timers") || defaults.object(forKey: "timer") != nil {
            Queue.mainQueue().after(0.8) {
                let slot = context.store.servers.first?.slot ?? 0
                navigationController.pushViewController(TimersController(context: context, slot: slot), animated: false)
                if defaults.object(forKey: "timer") != nil {
                    let pending = TimerInfo(id: defaults.integer(forKey: "timer"), conversationId: 0, title: "Timer", schedule: "", state: .active, nextAt: nil, fires: 0, createdAt: Date())
                    navigationController.pushViewController(TimerController(context: context, slot: slot, timer: pending, known: false), animated: false)
                }
            }
        }
        // -pushChat N: open a chat from the list with the push animation, as a tap does.
        if defaults.object(forKey: "pushChat") != nil {
            let id = defaults.integer(forKey: "pushChat")
            Queue.mainQueue().after(1.0) {
                chatList.open(conversationId: id)
            }
        }
        // -newChat YES: a fresh draft chat in the server's default directory, as New Chat makes.
        let isNewChat = defaults.bool(forKey: "newChat")
        guard defaults.object(forKey: "openChat") != nil || isNewChat else {
            return
        }
        let conversationId = isNewChat ? context.store.createConversation(server: context.store.servers.first?.slot ?? 0) : defaults.integer(forKey: "openChat")
        if isNewChat {
            // A test's fresh chat: not what an earlier one left written.
            context.store.setInputDraft(nil, for: conversationId)
        }
        let chat = ChatController(context: context, conversationId: conversationId)
        navigationController.pushViewController(chat, animated: false)
        if defaults.bool(forKey: "chatMenu") {
            Queue.mainQueue().after(1.5) {
                chat.openChatMenuForTesting()
            }
        }
        if let draft = defaults.string(forKey: "draft") {
            Queue.mainQueue().after(0.6) {
                chat.setDraft(draft)
            }
        }
        if defaults.bool(forKey: "focus") {
            Queue.mainQueue().after(0.5) {
                chat.activateInput()
            }
        }
        if let text = defaults.string(forKey: "send"), defaults.object(forKey: "sendTo") == nil {
            Queue.mainQueue().after(1.0) {
                context.store.send(text, to: conversationId)
            }
        }
    }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
    /// In the foreground tau shows its own banners (and the server sends none then): nothing from the system.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([])
    }

    /// A tap opens the chat; Reply sends to it.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let tau = response.notification.request.content.userInfo["tau"] as? [String: Any]
        guard let local = tau?["id"] as? Int else {
            completionHandler()
            return
        }
        let serverId = tau?["server"] as? String
        if response.actionIdentifier == PushRegistration.replyAction, let text = (response as? UNTextInputNotificationResponse)?.userText.trimmingCharacters(in: .whitespacesAndNewlines) {
            guard !text.isEmpty else {
                completionHandler()
                return
            }
            self.reply(text, serverId: serverId, local: local, completion: completionHandler)
            return
        }
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
            self.withChat(serverId: serverId, local: local) { [weak self] id, context in
                self?.openChat(id, context: context)
            }
        }
        completionHandler()
    }
}

/// The app's one window scene (Apple's scene life cycle): its window, and the links it is opened with, at launch and
/// after.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene, let app = UIApplication.shared.delegate as? AppDelegate else {
            return
        }
        self.window = app.connect(windowScene)
        // A link that launched the app: a push's, the Live Activity's, another app's.
        for context in connectionOptions.urlContexts {
            _ = app.application(UIApplication.shared, open: context.url)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        guard let app = UIApplication.shared.delegate as? AppDelegate else {
            return
        }
        for context in URLContexts {
            _ = app.application(UIApplication.shared, open: context.url)
        }
    }
}

// Copied from Telegram-iOS TelegramUI/Sources/AppDelegate.swift: lets Window1 find the keyboard for interactive dismissal.

private func isKeyboardWindow(window: NSObject) -> Bool {
    let typeName = NSStringFromClass(type(of: window))
    return typeName.hasPrefix("UI") && typeName.hasSuffix("RemoteKeyboardWindow")
}

private func isKeyboardView(view: NSObject) -> Bool {
    let typeName = NSStringFromClass(type(of: view))
    if typeName.hasPrefix("UI") && typeName.hasSuffix("InputSetHostView") {
        return true
    }
    if typeName.hasPrefix("UI") && typeName.hasSuffix("KeyboardItemContainerView") {
        return true
    }
    return false
}

private func isKeyboardViewContainer(view: NSObject) -> Bool {
    let typeName = NSStringFromClass(type(of: view))
    if typeName.hasPrefix("UI") && typeName.hasSuffix("InputSetContainerView") {
        return true
    }
    if typeName.hasPrefix("UI") && typeName.hasSuffix("TrackingWindowView") {
        return true
    }
    return false
}

private final class ApplicationStatusBarHost: StatusBarHost {
    weak var scene: UIWindowScene?

    init(scene: UIWindowScene?) {
        self.scene = scene
    }

    var isApplicationInForeground: Bool {
        guard let scene = self.scene else {
            return false
        }
        switch scene.activationState {
        case .foregroundActive, .foregroundInactive:
            return true
        default:
            return false
        }
    }

    var statusBarFrame: CGRect {
        return self.scene?.statusBarManager?.statusBarFrame ?? CGRect()
    }

    var keyboardWindow: UIWindow? {
        if let window = UIApplication.shared.internalGetKeyboard(for: self.scene) {
            return window
        }
        for window in UIApplication.shared.allWindowSceneWindows {
            if isKeyboardWindow(window: window) {
                return window
            }
        }
        return nil
    }

    var keyboardView: UIView? {
        guard let keyboardWindow = self.keyboardWindow else {
            return nil
        }
        for view in keyboardWindow.subviews {
            if isKeyboardViewContainer(view: view) {
                for subview in view.subviews {
                    if isKeyboardView(view: subview) {
                        return subview
                    }
                }
            }
        }
        return nil
    }
}

/// The server unless Settings names another: the build's (`TAU_DEFAULT_SERVER`, a host and port, ios/Config), else
/// this computer's, which the simulator reaches.
let defaultServerURL: String = {
    let configured = (Bundle.main.object(forInfoDictionaryKey: "TauDefaultServer") as? String ?? "").trimmingCharacters(in: .whitespaces)
    return normalizedServerAddress(configured.isEmpty ? "127.0.0.1:7878" : configured) ?? "ws://127.0.0.1:7878"
}()

/// The server from Settings, or canned data with `-mock YES` (UI tests and screenshots).
func makeStore() -> TauStore {
    let defaults = UserDefaults.standard
    if defaults.bool(forKey: "mock") {
        return MockStore()
    }
    return MultiStore(configs: ServerConfigStorage.load())
}

/// Settings > Notifications > In-App: Telegram's InAppNotificationSettings, in UserDefaults.
enum InAppNotificationSettings {
    static var banners: Bool {
        get { UserDefaults.standard.object(forKey: "notifications.banners") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "notifications.banners") }
    }

    static var vibrate: Bool {
        get { UserDefaults.standard.object(forKey: "notifications.vibrate") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "notifications.vibrate") }
    }
}
