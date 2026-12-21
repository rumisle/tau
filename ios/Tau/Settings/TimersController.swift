import UIKit
import AsyncDisplayKit
import Display
import SwiftSignalKit
import TelegramPresentationData
import UndoUI

// Settings > Timers (docs/timers.md): what the chats will do on their own. A server's timers, those that can still
// fire and those that ended lately; each one's page with its schedule, its prompt and its recent fires, and Run Now,
// Pause, Resume and Cancel. A chat's menu opens the same list for that chat.

/// Settings' Timers row: the one server's page, or with several, a list of them.
func openTimers(from controller: ViewController, context: AppContext) {
    let servers = context.store.servers
    if servers.count == 1 {
        controller.push(TimersController(context: context, slot: servers[0].slot))
    } else {
        controller.push(TimersServersController(context: context))
    }
}

/// Settings > Timers with several servers: each server's timers have their own page.
final class TimersServersController: SettingsListController {
    private var disposable: Disposable?

    init(context: AppContext) {
        super.init(context: context, title: "Timers")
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

    override func items(theme: TauTheme) -> [ListViewItem] {
        let servers = self.context.store.servers
        var items: [ListViewItem] = [SettingsTextItem(theme: theme, text: "Servers", kind: .header)]
        for (index, server) in servers.enumerated() {
            items.append(SettingsRowItem(theme: theme, icon: nil, title: server.name, accessory: .disclosure(label: ""), position: SettingsRowPosition(isFirst: index == 0, isLast: index == servers.count - 1), action: { [weak self] in
                guard let self else {
                    return
                }
                self.push(TimersController(context: self.context, slot: server.slot))
            }))
        }
        return items
    }
}

/// A server's timers, or one chat's: those that fire by when they fire next, the paused ones, then those that ended.
final class TimersController: SettingsListController {
    private let slot: Int
    /// One chat's (a global ID), from its menu; nil for every chat's.
    private let conversationId: Int?
    private var timers: [TimerInfo]?
    private var failure: String?
    private var disposable: Disposable?
    private var refresh: SwiftSignalKit.Timer?

    init(context: AppContext, slot: Int, conversationId: Int? = nil) {
        self.slot = slot
        self.conversationId = conversationId
        super.init(context: context, title: "Timers")
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.disposable?.dispose()
        self.refresh?.invalidate()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.load()
        // A fire moves the next one on: read them again while the page is open.
        self.refresh?.invalidate()
        let refresh = SwiftSignalKit.Timer(timeout: 30.0, repeat: true, completion: { [weak self] in
            self?.load()
        }, queue: Queue.mainQueue())
        self.refresh = refresh
        refresh.start()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        self.refresh?.invalidate()
        self.refresh = nil
    }

    private func load() {
        guard let server = self.context.store.server(self.slot) else {
            return
        }
        self.disposable?.dispose()
        self.disposable = server.timers(conversationId: self.conversationId).start(next: { [weak self] timers in
            guard let self else {
                return
            }
            self.failure = nil
            if self.timers != timers {
                self.timers = timers
                self.reload()
            }
        }, error: { [weak self] error in
            self?.failure = error.message
            self?.reload()
        })
    }

    override func items(theme: TauTheme) -> [ListViewItem] {
        guard let timers = self.timers else {
            if let failure = self.failure {
                return [
                    SettingsTextItem(theme: theme, text: "", kind: .header),
                    SettingsRowItem(theme: theme, icon: nil, title: "Couldn't Load", subtitle: failure, accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: true), action: nil),
                ]
            }
            return []
        }
        if timers.isEmpty {
            return [
                SettingsTextItem(theme: theme, text: "", kind: .header),
                SettingsRowItem(theme: theme, icon: nil, title: "No Timers", titleColor: theme.list.itemSecondaryTextColor, accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: true), action: nil),
                SettingsTextItem(theme: theme, text: self.conversationId == nil
                    ? "A chat sets a timer when you ask it to do something later or on a schedule: “Every weekday at 9, brief me on the day.” When it fires, the chat gets to work on its own."
                    : "This chat has no timers. Ask it to do something later or on a schedule.", kind: .footer),
            ]
        }
        let store = self.context.store
        let groups: [(title: String, timers: [TimerInfo])] = [
            ("Active", timers.filter { $0.state == .active }),
            ("Paused", timers.filter { $0.state == .paused }),
            ("Ended", timers.filter { !$0.isLive }),
        ]
        var items: [ListViewItem] = []
        for group in groups where !group.timers.isEmpty {
            items.append(SettingsTextItem(theme: theme, text: group.title, kind: .header))
            for (index, timer) in group.timers.enumerated() {
                // When it fires next on the right, as the chat list dates a chat; the schedule, and the chat under it
                // (not in one chat's own list).
                var lines = [timerSummaryText(timer)]
                if self.conversationId == nil {
                    lines.append(store.dialog(timer.conversationId)?.title ?? "A chat")
                }
                let row = SettingsRowItem(theme: theme, icon: nil, title: timer.title, subtitle: lines.joined(separator: "\n"), titleColor: timer.isLive ? nil : theme.list.itemSecondaryTextColor, accessory: .disclosure(label: timerRowLabel(timer)), position: SettingsRowPosition(isFirst: index == 0, isLast: index == group.timers.count - 1), action: { [weak self] in
                    guard let self else {
                        return
                    }
                    self.push(TimerController(context: self.context, slot: self.slot, timer: timer))
                })
                row.subtitleLines = lines.count
                items.append(row)
            }
        }
        if groups[2].timers.isEmpty == false {
            items.append(SettingsTextItem(theme: theme, text: "Ended timers stay here for 30 days.", kind: .footer))
        }
        return items
    }
}

/// One timer: when it fires and how it ends, its chat, what the chat is told, Run Now, Pause or Resume, Cancel, and its
/// recent fires, each opening the chat at it.
final class TimerController: SettingsListController {
    private let slot: Int
    private var timer: TimerInfo
    private var detail: TimerDetail?
    private var disposable: Disposable?
    private var acting = false
    /// Whether `timer` is as the server has it, or only what a fire's card knew (its title), until it loads.
    private var known: Bool

    init(context: AppContext, slot: Int, timer: TimerInfo, known: Bool = true) {
        self.slot = slot
        self.timer = timer
        self.known = known
        super.init(context: context, title: timer.title)
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.disposable?.dispose()
    }

    private var server: TauServer? {
        return self.context.store.server(self.slot)
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        self.load()
    }

    private func load() {
        self.disposable?.dispose()
        self.disposable = self.server?.timer(self.timer.id).start(next: { [weak self] detail in
            guard let self else {
                return
            }
            self.detail = detail
            self.timer = detail.timer
            self.known = true
            self.title = detail.timer.title
            self.reload()
        }, error: { [weak self] error in
            self?.presentToast(.info(title: nil, text: error.message, timeout: nil, customUndoText: nil))
        })
    }

    override func items(theme: TauTheme) -> [ListViewItem] {
        guard self.known else {
            return []
        }
        let timer = self.timer
        let secondary = theme.list.itemSecondaryTextColor
        var items: [ListViewItem] = [SettingsTextItem(theme: theme, text: "", kind: .header)]

        // When.
        var rows: [(title: String, value: String)] = [("Schedule", timer.schedule)]
        switch timer.state {
        case .active:
            rows.append(("Next", timer.nextAt.map(timerTimeText) ?? "None"))
        case .paused:
            rows.append(("Next", "Paused"))
        case .ended, .cancelled:
            rows.append((timer.state == .ended ? "Ended" : "Cancelled", timer.endedAt.map(timerTimeText) ?? ""))
        }
        if let times = timer.times {
            rows.append(("Ends", times == 1 ? "After 1 fire" : "After \(times) fires"))
        } else if let until = timer.until {
            rows.append(("Ends", timerTimeText(until)))
        }
        rows.append(("Fired", (timer.fires == 1 ? "Once" : "\(timer.fires) times") + (timer.skipped > 0 ? ", \(timer.skipped) skipped" : "")))
        for (index, row) in rows.enumerated() {
            items.append(SettingsRowItem(theme: theme, icon: nil, title: row.title, accessory: .value(row.value), position: SettingsRowPosition(isFirst: index == 0, isLast: false), action: nil))
        }
        let chat = self.context.store.dialog(timer.conversationId)?.title ?? "A chat"
        items.append(SettingsRowItem(theme: theme, icon: nil, title: "Chat", accessory: .disclosure(label: chat), position: SettingsRowPosition(isFirst: false, isLast: true), action: { [weak self] in
            self?.openChat(entryId: nil)
        }))

        // What the chat is told.
        if let detail = self.detail {
            items.append(SettingsTextItem(theme: theme, text: "Prompt", kind: .header))
            let prompt = SettingsRowItem(theme: theme, icon: nil, title: detail.prompt, accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: true), action: nil)
            prompt.titleLines = 0
            items.append(prompt)
            items.append(SettingsTextItem(theme: theme, text: "What the chat is told when the timer fires. To change it, ask the chat.", kind: .footer))
        }

        // What to do with it.
        if timer.isLive {
            items.append(SettingsTextItem(theme: theme, text: "", kind: .header))
            let color = self.acting ? secondary : theme.accentColor
            items.append(SettingsRowItem(theme: theme, icon: nil, title: "Run Now", titleColor: color, accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: false), action: self.acting ? nil : { [weak self] in
                self?.act(.run)
            }))
            let paused = timer.state == .paused
            items.append(SettingsRowItem(theme: theme, icon: nil, title: paused ? "Resume" : "Pause", titleColor: color, accessory: .none, position: SettingsRowPosition(isFirst: false, isLast: true), action: self.acting ? nil : { [weak self] in
                self?.act(paused ? .resume : .pause)
            }))
            items.append(SettingsTextItem(theme: theme, text: paused ? "A paused timer keeps its schedule and fires again once resumed." : "Run Now fires it once; its schedule stays.", kind: .footer))
            items.append(SettingsTextItem(theme: theme, text: "", kind: .header))
            items.append(SettingsRowItem(theme: theme, icon: nil, title: "Cancel Timer", titleColor: theme.list.itemDestructiveColor, accessory: .none, position: SettingsRowPosition(isFirst: true, isLast: true), action: self.acting ? nil : { [weak self] in
                self?.confirmCancel()
            }))
        }

        // Its recent fires, newest first.
        if let fires = self.detail?.recent, !fires.isEmpty {
            items.append(SettingsTextItem(theme: theme, text: "Recent Fires", kind: .header))
            for (index, fire) in fires.enumerated() {
                let position = SettingsRowPosition(isFirst: index == 0, isLast: index == fires.count - 1)
                let row = SettingsRowItem(theme: theme, icon: nil, title: timerTimeText(fire.at), subtitle: fireText(fire), titleColor: fire.dropped || fire.quiet ? secondary : nil, accessory: fire.entryId == nil ? .none : .disclosure(label: ""), position: position, action: fire.entryId.map { entryId in { [weak self] in
                    self?.openChat(entryId: entryId)
                } })
                if fire.status == .unanswered {
                    row.subtitleColor = theme.list.itemDestructiveColor
                }
                items.append(row)
            }
        }
        return items
    }

    /// A fire's second line: "Fire 12", "Fire 12, nothing to tell", "Skipped: the last fire was still running".
    private func fireText(_ fire: TimerFire) -> String {
        if fire.dropped {
            return "Skipped: the last fire was still running"
        }
        var parts = [fire.n.map { "Fire \($0)" } ?? "Fire"]
        if fire.missed > 0 {
            parts.append(fire.missed == 1 ? "late, 1 missed" : "late, \(fire.missed) missed")
        }
        switch fire.status {
        case .waiting:
            parts.append("waiting")
        case .running:
            parts.append("working")
        case .unanswered:
            parts.append("not answered")
        default:
            if fire.quiet {
                parts.append("nothing to tell")
            }
        }
        return parts.joined(separator: ", ")
    }

    private func openChat(entryId: Int?) {
        if let url = TauLink.chat(self.timer.conversationId, entry: entryId, store: self.context.store) {
            UIApplication.shared.open(url)
        }
    }

    private func act(_ action: TimerAction) {
        guard let server = self.server else {
            return
        }
        self.acting = true
        self.reload()
        let _ = server.timerAction(self.timer.id, action).start(next: { [weak self] timer in
            guard let self else {
                return
            }
            self.acting = false
            self.timer = timer
            self.reload()
            self.load()
            switch action {
            case .run:
                self.presentToast(.succeed(text: "**\(timer.title)** fires now", timeout: nil, customUndoText: nil))
            case .pause:
                self.presentToast(.succeed(text: "Paused", timeout: nil, customUndoText: nil))
            case .resume:
                self.presentToast(.succeed(text: timer.nextAt.map { "Resumed. Next: \(timerTimeText($0))" } ?? "Resumed", timeout: nil, customUndoText: nil))
            case .cancel:
                let _ = (self.navigationController as? NavigationController)?.popViewController(animated: true)
            }
        }, error: { [weak self] error in
            self?.acting = false
            self?.reload()
            self?.presentToast(.info(title: nil, text: error.message, timeout: nil, customUndoText: nil))
        })
    }

    /// Telegram's action sheet for a destructive choice.
    private func confirmCancel() {
        let presentationData = self.theme.presentationData
        let actionSheet = ActionSheetController(presentationData: presentationData)
        actionSheet.setItemGroups([
            ActionSheetItemGroup(items: [
                ActionSheetTextItem(title: "“\(self.timer.title)” won't fire again. The chat keeps what it said."),
                ActionSheetButtonItem(title: "Cancel Timer", color: .destructive, action: { [weak self, weak actionSheet] in
                    actionSheet?.dismissAnimated()
                    self?.act(.cancel)
                }),
            ]),
            ActionSheetItemGroup(items: [
                ActionSheetButtonItem(title: "Keep It", action: { [weak actionSheet] in
                    actionSheet?.dismissAnimated()
                }),
            ]),
        ])
        self.present(actionSheet, in: .window(.root))
    }

    func presentToast(_ content: UndoOverlayContent) {
        self.present(UndoOverlayController(presentationData: self.theme.presentationData, content: content, elevatedLayout: false, animateInAsReplacement: false, action: { _ in return false }), in: .current)
    }
}
