import UIKit
import AsyncDisplayKit
import Display
import SwiftSignalKit
import TelegramPresentationData
import ContextUI
import MoreButtonNode
import UndoUI
import EdgeEffect
import ComponentFlow
import ComponentDisplayAdapters

// Settings > Memory (docs/memory.md): a server's memory, as files the user reads, edits and traces to the chats that
// wrote them; the switch; dreaming.

/// "Today at 5:12 AM", "Yesterday at 14:02", "Dec 10, 2026 at 9:30 AM".
func memoryTimeText(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    formatter.doesRelativeDateFormatting = true
    return formatter.string(from: date)
}

/// Who made a change: the user, a dream, or a chat by its title.
func memoryAuthorText(_ change: MemoryChange, store: TauStore) -> String {
    guard let id = change.conversationId else {
        return "You"
    }
    if change.dream {
        return "Dreaming"
    }
    return store.dialog(id)?.title ?? "A chat"
}

/// What a change did, and by whom: "Changed by Fix flaky login test".
func memoryChangeText(_ change: MemoryChange, store: TauStore) -> String {
    return "\(change.deleted ? "Deleted" : "Changed") by \(memoryAuthorText(change, store: store))"
}

/// "/topics/diet.md" as Settings name it: "diet", in "topics".
private func fileName(_ path: String) -> String {
    let last = path.split(separator: "/").last.map(String.init) ?? path
    return last.hasSuffix(".md") ? String(last.dropLast(3)) : last
}

/// Settings' Memory row: the one server's page, or with several, a list of them.
func openMemory(from controller: ViewController, context: AppContext) {
    let servers = context.store.servers
    if servers.count == 1 {
        controller.push(MemoryController(context: context, slot: servers[0].slot))
    } else {
        controller.push(MemoryServersController(context: context))
    }
}

func memorySummary(_ server: TauServer) -> String {
    return server.memory.enabled ? "On" : "Off"
}

/// Settings > Memory with several servers: each server's memory has its own page.
final class MemoryServersController: SettingsListController {
    private var disposable: Disposable?

    init(context: AppContext) {
        super.init(context: context, title: "Memory")
        self.disposable = (context.store.serversSignal |> deliverOnMainQueue).start(next: { [weak self] _ in
            self?.reload()
        })
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.disposable?.dispose()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.reload()
    }

    override func items(theme: TauTheme) -> [ListViewItem] {
        let servers = self.context.store.servers
        var items: [ListViewItem] = [SettingsTextItem(theme: theme, text: "Servers", kind: .header)]
        for (index, server) in servers.enumerated() {
            items.append(SettingsRowItem(theme: theme, icon: nil, title: server.name, accessory: .disclosure(label: memorySummary(server)), position: SettingsRowPosition(isFirst: index == 0, isLast: index == servers.count - 1), action: { [weak self] in
                guard let self else {
                    return
                }
                self.push(MemoryController(context: self.context, slot: server.slot))
            }))
        }
        return items
    }
}

/// One server's memory: the switch, the files by where they sit, dreaming, and the history of changes.
final class MemoryController: SettingsListController {
    private let slot: Int
    private var overview: MemoryOverview?
    private var failure: String?
    private var loadDisposable: Disposable?
    private var serversDisposable: Disposable?
    private var dreaming = false

    init(context: AppContext, slot: Int) {
        self.slot = slot
        super.init(context: context, title: "Memory")
        self.serversDisposable = (context.store.serversSignal |> deliverOnMainQueue).start(next: { [weak self] _ in
            self?.reload()
        })
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.loadDisposable?.dispose()
        self.serversDisposable?.dispose()
    }

    private var server: TauServer? {
        return self.context.store.server(self.slot)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // A file edited, a dream: read it all again.
        self.load()
    }

    private func load() {
        guard let server = self.server else {
            return
        }
        self.loadDisposable?.dispose()
        self.loadDisposable = server.memoryOverview().start(next: { [weak self] overview in
            self?.overview = overview
            self?.failure = nil
            self?.reload()
        }, error: { [weak self] error in
            self?.failure = error.message
            self?.reload()
        })
    }

    override func items(theme: TauTheme) -> [ListViewItem] {
        guard let server = self.server else {
            return []
        }
        let settings = server.memory
        var items: [ListViewItem] = [SettingsTextItem(theme: theme, text: "", kind: .header)]
        items.append(SettingsRowItem(theme: theme, icon: SettingsIcon.memory, title: "Memory", accessory: .toggle(settings.enabled), position: SettingsRowPosition(isFirst: true, isLast: true), action: nil, toggled: { [weak self] value in
            server.setMemoryEnabled(value)
            // The switch slides first; then the sections below come or go.
            Queue.mainQueue().after(0.3) {
                self?.reload()
            }
        }))
        items.append(SettingsTextItem(theme: theme, text: settings.enabled
            ? "Chats remember things about you."
            : "Chats don't remember anything.", kind: .footer))

        if settings.enabled {
            items.append(contentsOf: self.dreamingItems(theme: theme, server: server))
        }
        items.append(contentsOf: self.fileItems(theme: theme))
        return items
    }

    private func dreamingItems(theme: TauTheme, server: TauServer) -> [ListViewItem] {
        let settings = server.memory
        var items: [ListViewItem] = [SettingsTextItem(theme: theme, text: "Dreaming", kind: .header)]
        let model = settings.dreamModel.map { $0.components(separatedBy: "/").last ?? $0 } ?? "Default"
        items.append(SettingsRowItem(theme: theme, icon: nil, title: "Model", accessory: .disclosure(label: model), position: SettingsRowPosition(isFirst: true, isLast: false), action: { [weak self] in
            guard let self else {
                return
            }
            self.push(MemoryDreamModelController(context: self.context, slot: self.slot))
        }))
        items.append(SettingsRowItem(theme: theme, icon: nil, title: "Scope", accessory: .disclosure(label: settings.dreamScope == "all" ? "All Chats" : "Chats with Memory"), position: SettingsRowPosition(isFirst: false, isLast: false), action: { [weak self] in
            guard let self else {
                return
            }
            self.push(MemoryScopeController(context: self.context, slot: self.slot))
        }))
        let dream = self.overview?.dream
        if let dream {
            let label = dream.isRunning ? "Dreaming" : (dream.ok ? memoryTimeText(dream.started) : "Failed")
            items.append(SettingsRowItem(theme: theme, icon: nil, title: "Dreams", accessory: .disclosure(label: label), position: SettingsRowPosition(isFirst: false, isLast: false), action: { [weak self] in
                guard let self else {
                    return
                }
                self.push(MemoryDreamsController(context: self.context, slot: self.slot))
            }))
        }
        let running = self.dreaming || dream?.isRunning == true
        items.append(SettingsRowItem(theme: theme, icon: nil, title: running ? "Dreaming…" : "Dream Now", titleColor: running ? theme.list.itemSecondaryTextColor : theme.accentColor, accessory: .none, position: SettingsRowPosition(isFirst: false, isLast: true), action: running ? nil : { [weak self] in
            self?.dreamNow()
        }))
        items.append(SettingsTextItem(theme: theme, text: "Every night at 5:12, tau tidies memory from your recent chats.", kind: .footer))
        return items
    }

    private func fileItems(theme: TauTheme) -> [ListViewItem] {
        var items: [ListViewItem] = []
        guard let overview = self.overview else {
            if let failure = self.failure {
                items.append(SettingsTextItem(theme: theme, text: "Files", kind: .header))
                items.append(SettingsRowItem(theme: theme, icon: nil, title: "Couldn't Load", subtitle: failure, accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: true), action: nil))
            }
            return items
        }
        // The top first: every chat with memory reads it whole. Then each directory, in order.
        var groups: [(title: String, files: [MemoryFile])] = []
        let top = overview.files.filter { $0.directory == nil }
        if !top.isEmpty {
            groups.append((title: "Read by Every Chat", files: top))
        }
        var byDirectory: [String: [MemoryFile]] = [:]
        for file in overview.files {
            if let directory = file.directory {
                byDirectory[directory, default: []].append(file)
            }
        }
        for directory in byDirectory.keys.sorted() {
            groups.append((title: directory, files: byDirectory[directory]!))
        }
        if groups.isEmpty {
            items.append(SettingsTextItem(theme: theme, text: "Files", kind: .header))
            items.append(SettingsRowItem(theme: theme, icon: nil, title: "No Memory Yet", accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: true), action: nil))
        }
        for group in groups {
            items.append(SettingsTextItem(theme: theme, text: group.title, kind: .header))
            for (index, file) in group.files.enumerated() {
                let row = SettingsRowItem(theme: theme, icon: nil, title: file.name, subtitle: file.description ?? memoryTimeText(file.time), accessory: .disclosure(label: ""), position: SettingsRowPosition(isFirst: index == 0, isLast: index == group.files.count - 1), action: { [weak self] in
                    guard let self else {
                        return
                    }
                    self.push(MemoryFileController(context: self.context, slot: self.slot, path: file.path))
                })
                row.subtitleLines = 2
                items.append(row)
            }
        }
        items.append(SettingsTextItem(theme: theme, text: "", kind: .header))
        items.append(SettingsRowItem(theme: theme, icon: nil, title: "History", accessory: .disclosure(label: ""), position: SettingsRowPosition(isFirst: true, isLast: false), action: { [weak self] in
            guard let self else {
                return
            }
            self.push(MemoryHistoryController(context: self.context, slot: self.slot, path: nil))
        }))
        items.append(SettingsRowItem(theme: theme, icon: nil, title: "New File", titleColor: theme.accentColor, accessory: .none, position: SettingsRowPosition(isFirst: false, isLast: true), action: { [weak self] in
            self?.newFile()
        }))
        return items
    }

    private func dreamNow() {
        guard let server = self.server else {
            return
        }
        self.dreaming = true
        self.reload()
        let _ = server.dreamNow().start(next: { [weak self] _ in
            self?.dreaming = false
            self?.load()
            self?.presentToast(.succeed(text: "Dreaming started", timeout: nil, customUndoText: nil))
        }, error: { [weak self] error in
            self?.dreaming = false
            self?.reload()
            self?.presentToast(.info(title: nil, text: error.message, timeout: nil, customUndoText: nil))
        })
    }

    /// A file of the user's own: its path, then its text.
    private func newFile() {
        let alert = fieldsAlertController(context: self.context.telegram, presentationData: self.theme.presentationData, title: "New File", text: "Top-level files are read by every chat.", fields: [
            AlertField(placeholder: "topics/diet.md", value: nil, isVerbatim: true),
        ], doneTitle: "Next", apply: { [weak self] values in
            guard let self else {
                return false
            }
            var path = values[0].trimmingCharacters(in: .whitespacesAndNewlines)
            guard !path.isEmpty, !path.hasSuffix("/") else {
                return false
            }
            if !path.hasPrefix("/") {
                path = "/" + path
            }
            if !path.hasSuffix(".md") {
                path += ".md"
            }
            let template = path.dropFirst().contains("/") ? "---\ndescription: \n---\n" : ""
            self.push(MemoryEditorController(context: self.context, slot: self.slot, path: path, text: template, seq: nil))
            return true
        })
        self.present(alert, in: .window(.root))
    }

    func presentToast(_ content: UndoOverlayContent) {
        self.present(UndoOverlayController(presentationData: self.theme.presentationData, content: content, elevatedLayout: false, animateInAsReplacement: false, action: { _ in return false }), in: .current)
    }
}

/// Settings > Memory > Dreams: every dream, newest first; each opens its chat, where it says what it read and changed.
final class MemoryDreamsController: SettingsListController {
    private let slot: Int
    private var dreams: [MemoryDream]?
    private var disposable: Disposable?

    init(context: AppContext, slot: Int) {
        self.slot = slot
        super.init(context: context, title: "Dreams")
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.disposable?.dispose()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.disposable?.dispose()
        self.disposable = self.context.store.server(self.slot)?.memoryDreams().start(next: { [weak self] dreams in
            self?.dreams = dreams
            self?.reload()
        }, error: { [weak self] _ in
            self?.dreams = []
            self?.reload()
        })
    }

    override func items(theme: TauTheme) -> [ListViewItem] {
        guard let dreams = self.dreams, !dreams.isEmpty else {
            return [SettingsRowItem(theme: theme, icon: nil, title: self.dreams == nil ? "Loading…" : "No Dreams", accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: true), action: nil)]
        }
        return dreams.enumerated().map { index, dream in
            let subtitle: String
            if dream.isRunning {
                subtitle = "Dreaming"
            } else if !dream.ok {
                subtitle = "Failed"
            } else {
                subtitle = dream.files == 0 ? "No changes" : dream.files == 1 ? "Changed 1 file" : "Changed \(dream.files) files"
            }
            return SettingsRowItem(theme: theme, icon: nil, title: memoryTimeText(dream.started), subtitle: subtitle, accessory: .disclosure(label: ""), position: SettingsRowPosition(isFirst: index == 0, isLast: index == dreams.count - 1), action: { [weak self] in
                if let self, let url = TauLink.chat(dream.conversationId, store: self.context.store) {
                    UIApplication.shared.open(url)
                }
            })
        }
    }
}

/// Settings > Memory > Scope: which chats dreaming finds.
final class MemoryScopeController: SettingsListController {
    private let slot: Int

    init(context: AppContext, slot: Int) {
        self.slot = slot
        super.init(context: context, title: "Dreaming Scope")
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func items(theme: TauTheme) -> [ListViewItem] {
        guard let server = self.context.store.server(self.slot) else {
            return []
        }
        let scope = server.memory.dreamScope
        return [
            SettingsTextItem(theme: theme, text: "Dreaming Reads", kind: .header),
            SettingsRowItem(theme: theme, icon: nil, title: "Chats with Memory", accessory: .checkmark(scope != "all"), position: SettingsRowPosition(isFirst: true, isLast: false), action: { [weak self] in
                server.setMemoryDreamScope("memory")
                self?.reload()
            }),
            SettingsRowItem(theme: theme, icon: nil, title: "All Chats", accessory: .checkmark(scope == "all"), position: SettingsRowPosition(isFirst: false, isLast: true), action: { [weak self] in
                server.setMemoryDreamScope("all")
                self?.reload()
            }),
            SettingsTextItem(theme: theme, text: "All Chats includes chats without memory.", kind: .footer),
        ]
    }
}

/// Settings > Memory > Model: dreaming's model, or the server's default.
final class MemoryDreamModelController: SettingsListController {
    private let slot: Int

    init(context: AppContext, slot: Int) {
        self.slot = slot
        super.init(context: context, title: "Dreaming Model")
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.reload()
    }

    override func items(theme: TauTheme) -> [ListViewItem] {
        guard let server = self.context.store.server(self.slot) else {
            return []
        }
        let current = server.memory.dreamModel
        let defaultName = server.defaultModel?.components(separatedBy: "/").last ?? "—"
        return [
            SettingsTextItem(theme: theme, text: "Model", kind: .header),
            SettingsRowItem(theme: theme, icon: nil, title: "Default", subtitle: defaultName, accessory: .checkmark(current == nil), position: SettingsRowPosition(isFirst: true, isLast: false), action: { [weak self] in
                server.setMemoryDreamModel(nil)
                self?.reload()
            }),
            SettingsRowItem(theme: theme, icon: nil, title: "Other Model", subtitle: current?.components(separatedBy: "/").last, accessory: current == nil ? .disclosure(label: "") : .checkmark(true), position: SettingsRowPosition(isFirst: false, isLast: true), action: { [weak self] in
                guard let self else {
                    return
                }
                let picker = ModelPickerController(context: self.context, server: server, title: "Dreaming Model", current: current, select: { [weak self] model in
                    server.setMemoryDreamModel(model)
                    self?.reload()
                })
                (self.navigationController as? NavigationController)?.pushViewController(picker)
            }),
        ]
    }
}

/// Every change to memory, or to one file, newest first: who made it and when. A change opens what it wrote.
final class MemoryHistoryController: SettingsListController {
    private let slot: Int
    private let path: String?
    private var changes: [MemoryChange] = []
    private var hasMore = true
    private var loading = false
    private var disposable: Disposable?

    init(context: AppContext, slot: Int, path: String?) {
        self.slot = slot
        self.path = path
        super.init(context: context, title: path.map(fileName) ?? "History")
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.disposable?.dispose()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.changes = []
        self.hasMore = true
        self.loadMore()
    }

    private func loadMore() {
        guard let server = self.context.store.server(self.slot), !self.loading, self.hasMore else {
            return
        }
        self.loading = true
        let signal: Signal<[MemoryChange], RequestError>
        if let path = self.path {
            // A file's versions come with it, all at once.
            signal = server.memoryFile(path) |> map { $0.versions }
            self.hasMore = false
        } else {
            signal = server.memoryChanges(before: self.changes.last?.seq)
        }
        self.disposable = signal.start(next: { [weak self] page in
            guard let self else {
                return
            }
            self.loading = false
            self.changes.append(contentsOf: page)
            if self.path == nil && page.count < 50 {
                self.hasMore = false
            }
            self.reload()
        }, error: { [weak self] _ in
            self?.loading = false
            self?.hasMore = false
            self?.reload()
        })
    }

    override func items(theme: TauTheme) -> [ListViewItem] {
        let store = self.context.store
        var items: [ListViewItem] = [SettingsTextItem(theme: theme, text: self.path == nil ? "Changes" : "Versions", kind: .header)]
        if self.changes.isEmpty {
            items.append(SettingsRowItem(theme: theme, icon: nil, title: self.loading ? "Loading…" : "No Changes", accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: true), action: nil))
            return items
        }
        for (index, change) in self.changes.enumerated() {
            let title = self.path == nil ? String(change.path.dropFirst()) : memoryTimeText(change.time)
            var subtitle = self.path == nil ? "\(memoryChangeText(change, store: store)), \(memoryTimeText(change.time))" : memoryChangeText(change, store: store)
            if change.redacted {
                subtitle += ", redacted"
            }
            let isLast = index == self.changes.count - 1 && !self.hasMore
            items.append(SettingsRowItem(theme: theme, icon: nil, title: title, subtitle: subtitle, accessory: .disclosure(label: ""), position: SettingsRowPosition(isFirst: index == 0, isLast: isLast), action: { [weak self] in
                guard let self else {
                    return
                }
                let current = self.path != nil && index == 0
                self.push(MemoryVersionController(context: self.context, slot: self.slot, change: change, isCurrent: current))
            }))
        }
        if self.hasMore {
            items.append(SettingsRowItem(theme: theme, icon: nil, title: self.loading ? "Loading…" : "Show More", titleColor: theme.accentColor, accessory: .none, position: SettingsRowPosition(isFirst: false, isLast: true), action: { [weak self] in
                self?.loadMore()
            }))
        }
        return items
    }
}

// MARK: - A document

/// A read-only text screen for memory, as ToolTextController reads a tool's output: the text in a scrolling,
/// selectable view under the bar, whose ⋯ holds what can be done with it.
class MemoryTextController: ViewController {
    let context: AppContext
    private(set) var theme: TauTheme
    private var themeDisposable: Disposable?
    private let moreButton: MoreButtonNode

    var textNode: MemoryTextNode {
        return self.displayNode as! MemoryTextNode
    }

    init(context: AppContext, title: String) {
        self.context = context
        self.theme = context.theme
        self.moreButton = MoreButtonNode(theme: context.theme.presentationTheme, encircled: false, navigation: true)
        super.init(navigationBarPresentationData: context.theme.navigationBarPresentationData())
        self.statusBar.statusBarStyle = self.theme.statusBarStyleValue
        self.title = title
        self.moreButton.updateColor(self.theme.navigationBar.primaryTextColor, transition: .immediate)
        self.moreButton.action = { [weak self] node, gesture in
            self?.openMenu(sourceView: node.view, gesture: gesture)
        }
        self.navigationItem.rightBarButtonItem = UIBarButtonItem(customDisplayNode: self.moreButton)
        self.themeDisposable = (context.themeContext.theme |> deliverOnMainQueue).start(next: { [weak self] theme in
            guard let self, theme !== self.theme else {
                return
            }
            self.theme = theme
            self.statusBar.statusBarStyle = theme.statusBarStyleValue
            self.navigationBar?.updatePresentationData(theme.navigationBarPresentationData(), transition: .immediate)
            self.moreButton.updateColor(theme.navigationBar.primaryTextColor, transition: .immediate)
            if self.isNodeLoaded {
                self.textNode.update(theme: theme)
            }
        })
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.themeDisposable?.dispose()
    }

    /// The ⋯ menu's rows.
    func menuItems() -> [ContextMenuItem] {
        return []
    }

    func menuIcon(_ name: String) -> (PresentationTheme) -> UIImage? {
        return { theme in generateTintedImage(image: UIImage(bundleImageName: name), color: theme.contextMenu.primaryColor) }
    }

    private func openMenu(sourceView: UIView, gesture: ContextGesture?) {
        let items = self.menuItems()
        guard !items.isEmpty else {
            return
        }
        let controller = makeContextController(presentationData: self.theme.presentationData, source: .reference(ViewContextReferenceSource(view: sourceView)), items: .single(ContextController.Items(content: .list(items))), gesture: gesture)
        self.presentInGlobalOverlay(controller)
    }

    func presentToast(_ content: UndoOverlayContent) {
        self.present(UndoOverlayController(presentationData: self.theme.presentationData, content: content, elevatedLayout: false, animateInAsReplacement: false, action: { _ in return false }), in: .current)
    }

    func confirm(_ text: String, action title: String, perform: @escaping () -> Void) {
        let presentationData = self.theme.presentationData
        let sheet = ActionSheetController(presentationData: presentationData)
        sheet.setItemGroups([
            ActionSheetItemGroup(items: [
                ActionSheetTextItem(title: text),
                ActionSheetButtonItem(title: title, color: .destructive, action: { [weak sheet] in
                    sheet?.dismissAnimated()
                    perform()
                }),
            ]),
            ActionSheetItemGroup(items: [
                ActionSheetButtonItem(title: presentationData.strings.Common_Cancel, action: { [weak sheet] in
                    sheet?.dismissAnimated()
                }),
            ]),
        ])
        self.present(sheet, in: .window(.root))
    }

    override func loadDisplayNode() {
        self.displayNode = MemoryTextNode(theme: self.theme)
        self.displayNodeDidLoad()
    }

    override func containerLayoutUpdated(_ layout: ContainerViewLayout, transition: ContainedViewLayoutTransition) {
        super.containerLayoutUpdated(layout, transition: transition)
        self.textNode.update(layout: layout, navigationHeight: self.navigationLayout(layout: layout).navigationFrame.maxY, transition: transition)
    }
}

/// The text of a memory screen: a heading line (where it is, who wrote it, when), then the file in the list's own font.
final class MemoryTextNode: ASDisplayNode, UITextViewDelegate {
    private var theme: TauTheme
    private var caption = ""
    private var body = ""
    private var placeholder: String?
    private(set) var textView: UITextView?
    private let topEdgeEffectView = EdgeEffectView()
    private var validLayout: (ContainerViewLayout, CGFloat)?
    /// Editing: the text is the file alone, editable, and this hears each change.
    var edited: ((String) -> Void)?
    private var isEditing = false

    init(theme: TauTheme) {
        self.theme = theme
        super.init()
        self.backgroundColor = theme.list.plainBackgroundColor
    }

    override func didLoad() {
        super.didLoad()
        let textView = UITextView(usingTextLayoutManager: true)
        textView.isEditable = false
        textView.isSelectable = true
        textView.backgroundColor = .clear
        textView.alwaysBounceVertical = true
        textView.contentInsetAdjustmentBehavior = .never
        textView.textContainer.lineFragmentPadding = 0.0
        textView.dataDetectorTypes = []
        textView.keyboardDismissMode = .interactive
        textView.delegate = self
        textView.accessibilityIdentifier = "memoryText"
        self.textView = textView
        self.view.addSubview(textView)
        self.topEdgeEffectView.isUserInteractionEnabled = false
        self.view.addSubview(self.topEdgeEffectView)
        self.apply()
        if let (layout, navigationHeight) = self.validLayout {
            self.update(layout: layout, navigationHeight: navigationHeight, transition: .immediate)
        }
    }

    func set(caption: String, body: String, placeholder: String? = nil) {
        self.caption = caption
        self.body = body
        self.placeholder = placeholder
        self.apply()
    }

    /// Editable, with the file alone and the keyboard up; or read-only again.
    func setEditing(_ editing: Bool) {
        self.isEditing = editing
        self.apply()
        guard let textView = self.textView else {
            return
        }
        if editing {
            textView.becomeFirstResponder()
            textView.selectedRange = NSRange(location: (textView.text as NSString).length, length: 0)
        } else {
            textView.resignFirstResponder()
        }
    }

    var text: String {
        return self.isEditing ? (self.textView?.text ?? self.body) : self.body
    }

    func update(theme: TauTheme) {
        self.theme = theme
        self.backgroundColor = theme.list.plainBackgroundColor
        self.apply()
        if let (layout, navigationHeight) = self.validLayout {
            self.update(layout: layout, navigationHeight: navigationHeight, transition: .immediate)
        }
    }

    private var bodyAttributes: [NSAttributedString.Key: Any] {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 3.0
        return [.font: Font.regular(self.theme.scaled(17.0)), .foregroundColor: self.theme.list.itemPrimaryTextColor, .paragraphStyle: paragraph]
    }

    private func apply() {
        guard let textView = self.textView else {
            return
        }
        textView.tintColor = self.theme.accentColor
        textView.indicatorStyle = self.theme.overallDarkAppearance ? .white : .black
        textView.keyboardAppearance = self.theme.overallDarkAppearance ? .dark : .default
        textView.isEditable = self.isEditing
        textView.typingAttributes = self.bodyAttributes
        if self.isEditing {
            if textView.text != self.body || textView.attributedText.length == 0 {
                textView.attributedText = NSAttributedString(string: self.body, attributes: self.bodyAttributes)
            }
            return
        }
        let text = NSMutableAttributedString()
        if !self.caption.isEmpty {
            let paragraph = NSMutableParagraphStyle()
            paragraph.paragraphSpacing = 14.0
            text.append(NSAttributedString(string: self.caption + "\n", attributes: [.font: Font.regular(self.theme.scaled(13.0)), .foregroundColor: self.theme.list.itemSecondaryTextColor, .paragraphStyle: paragraph]))
        }
        if self.body.isEmpty, let placeholder = self.placeholder {
            text.append(NSAttributedString(string: placeholder, attributes: [.font: Font.italic(self.theme.scaled(17.0)), .foregroundColor: self.theme.list.itemSecondaryTextColor]))
        } else {
            text.append(NSAttributedString(string: self.body, attributes: self.bodyAttributes))
        }
        textView.attributedText = text
    }

    func textViewDidChange(_ textView: UITextView) {
        self.body = textView.text
        self.edited?(textView.text)
    }

    func update(layout: ContainerViewLayout, navigationHeight: CGFloat, transition: ContainedViewLayoutTransition) {
        self.validLayout = (layout, navigationHeight)
        guard let textView = self.textView else {
            return
        }
        let wasLaidOut = textView.frame.width > 0.0
        transition.updateFrame(view: textView, frame: CGRect(origin: CGPoint(), size: layout.size))
        let edgeFrame = CGRect(x: 0.0, y: 0.0, width: layout.size.width, height: navigationHeight + 12.0)
        transition.updateFrame(view: self.topEdgeEffectView, frame: edgeFrame)
        self.topEdgeEffectView.update(content: self.theme.list.plainBackgroundColor, blur: true, alpha: 0.85, rect: edgeFrame, edge: .top, edgeSize: min(edgeFrame.height, 48.0), transition: ComponentTransition(transition))
        // Clear of the keyboard while editing, as of the home indicator otherwise.
        let bottom = max(layout.inputHeight ?? 0.0, max(layout.intrinsicInsets.bottom, 16.0))
        textView.textContainerInset = UIEdgeInsets(top: navigationHeight + 16.0, left: layout.safeInsets.left + 20.0, bottom: bottom + 16.0, right: layout.safeInsets.right + 20.0)
        textView.verticalScrollIndicatorInsets = UIEdgeInsets(top: navigationHeight, left: 0.0, bottom: bottom, right: 0.0)
        if !wasLaidOut {
            textView.contentOffset = CGPoint()
        }
    }
}

/// A memory file: its text, where it is and when it last changed. ⋯ edits it, shows its versions, deletes it.
final class MemoryFileController: MemoryTextController {
    private let slot: Int
    private let path: String
    private var detail: MemoryFileDetail?
    private var disposable: Disposable?

    init(context: AppContext, slot: Int, path: String) {
        self.slot = slot
        self.path = path
        super.init(context: context, title: fileName(path))
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.disposable?.dispose()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.load()
    }

    private func load() {
        guard let server = self.context.store.server(self.slot) else {
            return
        }
        self.disposable?.dispose()
        self.disposable = server.memoryFile(self.path).start(next: { [weak self] detail in
            self?.detail = detail
            self?.show()
        }, error: { [weak self] error in
            guard let self else {
                return
            }
            self.detail = nil
            self.textNode.set(caption: self.path, body: "", placeholder: error.code == "not_found" ? "This file was deleted." : error.message)
        })
    }

    private func show() {
        guard let detail = self.detail, self.isNodeLoaded else {
            return
        }
        // The front matter as words: when chats read it.
        let (description, body) = memoryFrontMatter(detail.content)
        var caption = detail.path
        if let latest = detail.versions.first {
            caption += "\n\(memoryChangeText(latest, store: self.context.store)), \(memoryTimeText(latest.time))"
        }
        if let description {
            caption += "\nRead when: \(description)"
        }
        self.textNode.set(caption: caption, body: body, placeholder: "Empty")
    }

    override func displayNodeDidLoad() {
        super.displayNodeDidLoad()
        self.show()
    }

    override func menuItems() -> [ContextMenuItem] {
        guard let detail = self.detail else {
            return []
        }
        var items: [ContextMenuItem] = []
        items.append(.action(ContextMenuActionItem(text: "Edit", icon: self.menuIcon("Chat/Context Menu/Edit"), action: { [weak self] _, f in
            f(.default)
            guard let self else {
                return
            }
            self.push(MemoryEditorController(context: self.context, slot: self.slot, path: detail.path, text: detail.content, seq: detail.seq))
        })))
        items.append(.action(ContextMenuActionItem(text: "Versions", textLayout: .secondLineWithValue(detail.versions.count == 1 ? "1 version" : "\(detail.versions.count) versions"), icon: self.menuIcon("Chat/Context Menu/Timer"), action: { [weak self] _, f in
            f(.default)
            guard let self else {
                return
            }
            self.push(MemoryHistoryController(context: self.context, slot: self.slot, path: detail.path))
        })))
        if let latest = detail.versions.first, latest.conversationId != nil {
            items.append(.action(ContextMenuActionItem(text: latest.dream ? "Open Dream" : "Open Chat", textLayout: .secondLineWithValue(memoryAuthorText(latest, store: self.context.store)), icon: self.menuIcon("Chat/Context Menu/Message"), action: { [weak self] _, f in
                f(.default)
                self?.openChat(latest)
            })))
        }
        items.append(.action(ContextMenuActionItem(text: self.context.theme.presentationStrings.Conversation_ContextMenuCopy, icon: self.menuIcon("Chat/Context Menu/Copy"), action: { [weak self] _, f in
            f(.default)
            UIPasteboard.general.string = detail.content
            self?.presentToast(.copy(text: "Copied"))
        })))
        items.append(.separator)
        items.append(.action(ContextMenuActionItem(text: "Delete", textColor: .destructive, icon: { theme in
            generateTintedImage(image: UIImage(bundleImageName: "Chat/Context Menu/Delete"), color: theme.contextMenu.destructiveColor)
        }, action: { [weak self] _, f in
            f(.default)
            self?.confirm("Past versions stay in History.", action: "Delete File") {
                self?.delete(detail)
            }
        })))
        return items
    }

    private func openChat(_ change: MemoryChange) {
        guard let id = change.conversationId, let url = TauLink.chat(id, entry: change.entryId, store: self.context.store) else {
            return
        }
        UIApplication.shared.open(url)
    }

    private func delete(_ detail: MemoryFileDetail) {
        guard let server = self.context.store.server(self.slot) else {
            return
        }
        let _ = server.deleteMemory(path: detail.path, seq: detail.seq).start(next: { [weak self] _ in
            let _ = (self?.navigationController as? NavigationController)?.popViewController(animated: true)
        }, error: { [weak self] error in
            self?.presentToast(.info(title: nil, text: error.message, timeout: nil, customUndoText: nil))
            self?.load()
        })
    }
}

/// One version of a file: what it said (unless redacted or a delete), who wrote it, and what can be done with it.
final class MemoryVersionController: MemoryTextController {
    private let slot: Int
    private let change: MemoryChange
    private let isCurrent: Bool
    private var content: String?
    private var redacted: Bool

    init(context: AppContext, slot: Int, change: MemoryChange, isCurrent: Bool) {
        self.slot = slot
        self.change = change
        self.isCurrent = isCurrent
        self.redacted = change.redacted
        super.init(context: context, title: fileName(change.path))
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func displayNodeDidLoad() {
        super.displayNodeDidLoad()
        self.show()
        guard !self.change.deleted, !self.redacted, let server = self.context.store.server(self.slot) else {
            return
        }
        let _ = server.memoryVersion(self.change.seq, path: self.change.path).start(next: { [weak self] content in
            self?.content = content
            self?.show()
        })
    }

    private func show() {
        let caption = "\(self.change.path)\n\(memoryChangeText(self.change, store: self.context.store)), \(memoryTimeText(self.change.time))"
        let placeholder = self.change.deleted ? "Deleted." : (self.redacted ? "Redacted." : "Loading…")
        let (description, body) = memoryFrontMatter(self.content ?? "")
        self.textNode.set(caption: caption + (description.map { "\nRead when: \($0)" } ?? ""), body: body, placeholder: placeholder)
    }

    override func menuItems() -> [ContextMenuItem] {
        var items: [ContextMenuItem] = []
        if self.change.conversationId != nil {
            items.append(.action(ContextMenuActionItem(text: self.change.dream ? "Open Dream" : "Open Chat", textLayout: .secondLineWithValue(memoryAuthorText(self.change, store: self.context.store)), icon: self.menuIcon("Chat/Context Menu/Message"), action: { [weak self] _, f in
                f(.default)
                guard let self, let id = self.change.conversationId, let url = TauLink.chat(id, entry: self.change.entryId, store: self.context.store) else {
                    return
                }
                UIApplication.shared.open(url)
            })))
        }
        if let content = self.content, !self.isCurrent {
            items.append(.action(ContextMenuActionItem(text: "Restore This Version", icon: self.menuIcon("Chat/Context Menu/Reload"), action: { [weak self] _, f in
                f(.default)
                self?.restore(content)
            })))
        }
        if let content = self.content {
            items.append(.action(ContextMenuActionItem(text: self.context.theme.presentationStrings.Conversation_ContextMenuCopy, icon: self.menuIcon("Chat/Context Menu/Copy"), action: { [weak self] _, f in
                f(.default)
                UIPasteboard.general.string = content
                self?.presentToast(.copy(text: "Copied"))
            })))
        }
        if !self.isCurrent, !self.redacted, !self.change.deleted {
            items.append(.separator)
            items.append(.action(ContextMenuActionItem(text: "Redact", textColor: .destructive, icon: { theme in
                generateTintedImage(image: UIImage(bundleImageName: "Chat/Context Menu/Delete"), color: theme.contextMenu.destructiveColor)
            }, action: { [weak self] _, f in
                f(.default)
                self?.confirm("This can't be undone.", action: "Redact Version") {
                    self?.redact()
                }
            })))
        }
        return items
    }

    /// Writes the old text as the file's newest version.
    private func restore(_ content: String) {
        guard let server = self.context.store.server(self.slot) else {
            return
        }
        let path = self.change.path
        let _ = (server.memoryFile(path)
        |> map { Optional($0.seq) }
        |> `catch` { error -> Signal<Int?, RequestError> in
            // Deleted since: restoring brings it back.
            return error.code == "not_found" ? .single(nil) : .fail(error)
        }
        |> mapToSignal { seq in server.writeMemory(path: path, content: content, seq: seq) }).start(next: { [weak self] _ in
            self?.presentToast(.succeed(text: "Version restored", timeout: nil, customUndoText: nil))
            let _ = (self?.navigationController as? NavigationController)?.popViewController(animated: true)
        }, error: { [weak self] error in
            self?.presentToast(.info(title: nil, text: error.message, timeout: nil, customUndoText: nil))
        })
    }

    private func redact() {
        guard let server = self.context.store.server(self.slot) else {
            return
        }
        let _ = server.redactMemory(seq: self.change.seq).start(next: { [weak self] in
            guard let self else {
                return
            }
            self.redacted = true
            self.content = nil
            self.show()
            self.presentToast(.succeed(text: "Version redacted", timeout: nil, customUndoText: nil))
        }, error: { [weak self] error in
            self?.presentToast(.info(title: nil, text: error.message, timeout: nil, customUndoText: nil))
        })
    }
}

/// Editing a file (or writing a new one): its text alone, the keyboard up; Save writes it as a new version of the one
/// it began from. If a chat changed it meanwhile, the save is refused and the choice is the user's.
final class MemoryEditorController: MemoryTextController {
    private let slot: Int
    private let path: String
    private var seq: Int?
    private let original: String
    private var saving = false

    init(context: AppContext, slot: Int, path: String, text: String, seq: Int?) {
        self.slot = slot
        self.path = path
        self.seq = seq
        self.original = text
        super.init(context: context, title: fileName(path))
        let strings = context.theme.presentationStrings
        self.navigationItem.leftBarButtonItem = UIBarButtonItem(title: strings.Common_Cancel, style: .plain, target: self, action: #selector(self.cancelPressed))
        self.navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Save", style: .done, target: self, action: #selector(self.savePressed))
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func displayNodeDidLoad() {
        super.displayNodeDidLoad()
        self.textNode.set(caption: "", body: self.original)
        self.textNode.setEditing(true)
    }

    @objc private func cancelPressed() {
        guard self.textNode.text != self.original else {
            self.close()
            return
        }
        self.confirm("Your changes to \(self.path) will be lost.", action: "Discard Changes") { [weak self] in
            self?.close()
        }
    }

    private func close() {
        self.textNode.setEditing(false)
        let _ = (self.navigationController as? NavigationController)?.popViewController(animated: true)
    }

    @objc private func savePressed() {
        self.save(seq: self.seq)
    }

    private func save(seq: Int?) {
        guard !self.saving, let server = self.context.store.server(self.slot) else {
            return
        }
        self.saving = true
        let text = self.textNode.text
        let _ = server.writeMemory(path: self.path, content: text, seq: seq).start(next: { [weak self] _ in
            self?.saving = false
            self?.close()
        }, error: { [weak self] error in
            guard let self else {
                return
            }
            self.saving = false
            guard error.code == "busy" else {
                self.presentToast(.info(title: nil, text: error.message, timeout: nil, customUndoText: nil))
                return
            }
            self.changedMeanwhile(server: server)
        })
    }

    /// The file changed while it was edited here (or a new file\'s path is taken): keep this text over it, or go
    /// back to the file as it is now.
    private func changedMeanwhile(server: TauServer) {
        let _ = server.memoryFile(self.path).start(next: { [weak self] detail in
            guard let self else {
                return
            }
            let presentationData = self.theme.presentationData
            let sheet = ActionSheetController(presentationData: presentationData)
            sheet.setItemGroups([
                ActionSheetItemGroup(items: [
                    ActionSheetTextItem(title: "\(self.path) was changed while you were editing it: \(memoryChangeText(detail.versions.first!, store: self.context.store).lowercased()), \(memoryTimeText(detail.versions.first!.time))."),
                    ActionSheetButtonItem(title: "Save My Version", color: .destructive, action: { [weak self, weak sheet] in
                        sheet?.dismissAnimated()
                        self?.seq = detail.seq
                        self?.save(seq: detail.seq)
                    }),
                    ActionSheetButtonItem(title: "Discard My Changes", color: .accent, action: { [weak self, weak sheet] in
                        sheet?.dismissAnimated()
                        self?.close()
                    }),
                ]),
                ActionSheetItemGroup(items: [
                    ActionSheetButtonItem(title: presentationData.strings.Common_Cancel, action: { [weak sheet] in
                        sheet?.dismissAnimated()
                    }),
                ]),
            ])
            self.present(sheet, in: .window(.root))
        })
    }
}
