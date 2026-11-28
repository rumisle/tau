import UIKit
import AsyncDisplayKit
import Display
import SwiftSignalKit
import TelegramPresentationData
import SearchBarNode
import SearchUI

/// Settings > a server > Time Zone: the zone the model reads times in (server/src/time.ts), as ModelPickerController
/// chooses a model: a modal list with Telegram's search field in the navigation bar. The server's own zone first, then
/// this iPhone's, then every zone by city. The search matches cities, names and offsets (`gmt+8`), word by word.
final class TimeZonePickerController: ViewController {
    private let context: AppContext
    private let server: TauServer
    private let select: (String?) -> Void

    private var controllerNode: TimeZonePickerControllerNode {
        return self.displayNode as! TimeZonePickerControllerNode
    }

    private var searchContentNode: NavigationBarSearchContentNode?
    private var previousContentOffset: ListViewVisibleContentOffset?

    /// `select` gets the zone's IANA name, or nil for the server's own.
    init(context: AppContext, server: TauServer, select: @escaping (String?) -> Void) {
        self.context = context
        self.server = server
        self.select = select
        let presentationData = context.theme.presentationData
        super.init(navigationBarPresentationData: context.theme.navigationBarPresentationData())
        self.statusBar.statusBarStyle = context.theme.statusBarStyleValue
        self.navigationPresentation = .modal
        self.title = "Time Zone"
        self.navigationItem.leftBarButtonItem = UIBarButtonItem(title: presentationData.strings.Common_Cancel, style: .plain, target: self, action: #selector(self.cancelPressed))

        self.scrollToTop = { [weak self] in
            guard let self else {
                return
            }
            self.searchContentNode?.updateExpansionProgress(1.0, animated: true)
            self.controllerNode.scrollToTop()
        }

        self.searchContentNode = NavigationBarSearchContentNode(theme: presentationData.theme, placeholder: presentationData.strings.Common_Search, inline: true, activate: { [weak self] in
            self?.activateSearch()
        })
        self.navigationBar?.setContentNode(self.searchContentNode, animated: false)
    }

    required init(coder aDecoder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    @objc private func cancelPressed() {
        self.dismiss()
    }

    override func loadDisplayNode() {
        self.displayNode = TimeZonePickerControllerNode(context: self.context, server: self.server, navigationBar: self.navigationBar!, requestDeactivateSearch: { [weak self] in
            self?.deactivateSearch()
        }, select: { [weak self] zone in
            guard let self else {
                return
            }
            self.select(zone)
            self.dismiss()
        })

        self.controllerNode.listNode.visibleContentOffsetChanged = { [weak self] offset, _ in
            guard let self else {
                return
            }
            self.searchContentNode?.updateListVisibleContentOffset(offset)
            var previousContentOffsetValue: CGFloat?
            if let previousContentOffset = self.previousContentOffset, case let .known(value) = previousContentOffset {
                previousContentOffsetValue = value
            }
            switch offset {
            case let .known(value):
                let transition: ContainedViewLayoutTransition
                if let previousContentOffsetValue, value <= 0.0, previousContentOffsetValue > 30.0 {
                    transition = .animated(duration: 0.2, curve: .easeInOut)
                } else {
                    transition = .immediate
                }
                self.navigationBar?.updateBackgroundAlpha(min(30.0, max(0.0, value - 54.0)) / 30.0, transition: transition)
            case .unknown, .none:
                self.navigationBar?.updateBackgroundAlpha(1.0, transition: .immediate)
            }
            self.previousContentOffset = offset
        }
        self.controllerNode.listNode.didEndScrolling = { [weak self] _ in
            if let self, let searchContentNode = self.searchContentNode {
                let _ = fixNavigationSearchableListNodeScrolling(self.controllerNode.listNode, searchNode: searchContentNode)
            }
        }

        self.navigationBar?.updateBackgroundAlpha(0.0, transition: .immediate)
        self.displayNodeDidLoad()
    }

    override func containerLayoutUpdated(_ layout: ContainerViewLayout, transition: ContainedViewLayoutTransition) {
        super.containerLayoutUpdated(layout, transition: transition)
        self.controllerNode.containerLayoutUpdated(layout, navigationBarHeight: self.cleanNavigationHeight, transition: transition)
    }

    private func activateSearch() {
        if self.displayNavigationBar {
            self.scrollToTop?()
            if let searchContentNode = self.searchContentNode {
                self.controllerNode.activateSearch(placeholderNode: searchContentNode.placeholderNode)
            }
            self.setDisplayNavigationBar(false, transition: .animated(duration: 0.5, curve: .spring))
        }
    }

    private func deactivateSearch() {
        if !self.displayNavigationBar {
            self.setDisplayNavigationBar(true, transition: .animated(duration: 0.5, curve: .spring))
            if let searchContentNode = self.searchContentNode {
                self.controllerNode.deactivateSearch(placeholderNode: searchContentNode.placeholderNode)
            }
        }
    }
}

/// A zone's city as a person names it: `Asia/Ho_Chi_Minh` is Ho Chi Minh, `America/Argentina/Buenos_Aires` Buenos Aires.
func timeZoneCity(_ identifier: String) -> String {
    return (identifier.split(separator: "/").last.map(String.init) ?? identifier).replacingOccurrences(of: "_", with: " ")
}

/// A zone's offset from UTC now, as the model reads it (server/src/time.ts): `GMT+8`, `GMT-3:30`, `UTC`.
func timeZoneOffset(_ identifier: String) -> String {
    let zone = TimeZone(identifier: identifier) ?? renamedTimeZones.first(where: { $0.value == identifier }).flatMap { TimeZone(identifier: $0.key) }
    let seconds = zone?.secondsFromGMT() ?? 0
    if seconds == 0 {
        return "UTC"
    }
    let minutes = abs(seconds) / 60
    return "GMT\(seconds < 0 ? "-" : "+")\(minutes / 60)\(minutes % 60 == 0 ? "" : String(format: ":%02d", minutes % 60))"
}

/// A zone's row: its city, then its name and offset; checked when it is the chosen one.
private func timeZoneRow(theme: TauTheme, title: String? = nil, zone: String, isChecked: Bool, position: SettingsRowPosition, action: @escaping () -> Void) -> ListViewItem {
    return SettingsRowItem(theme: theme, icon: nil, title: title ?? timeZoneCity(zone), subtitle: "\(zone), \(timeZoneOffset(zone))", accessory: .checkmark(isChecked), position: position, action: action)
}

/// Zones Apple's list still knows by their old names, by the names the IANA database gives them now (and the server's
/// runtime takes either way).
private let renamedTimeZones = [
    "Asia/Calcutta": "Asia/Kolkata",
    "Asia/Katmandu": "Asia/Kathmandu",
    "Asia/Rangoon": "Asia/Yangon",
    "Asia/Saigon": "Asia/Ho_Chi_Minh",
    "Europe/Kiev": "Europe/Kyiv",
    "America/Godthab": "America/Nuuk",
    "Atlantic/Faeroe": "Atlantic/Faroe",
    "Pacific/Ponape": "Pacific/Pohnpei",
    "Pacific/Truk": "Pacific/Chuuk",
]

/// Every zone the phone knows, by city.
private let allTimeZones: [String] = Set(TimeZone.knownTimeZoneIdentifiers.filter { $0.contains("/") || $0 == "UTC" }.map { renamedTimeZones[$0] ?? $0 }).sorted { timeZoneCity($0).localizedCompare(timeZoneCity($1)) == .orderedAscending }

/// Whether every word of the query is in the zone's city, name or offset.
private func timeZoneMatches(_ zone: String, query: String) -> Bool {
    let haystack = "\(timeZoneCity(zone)) \(zone) \(timeZoneOffset(zone))".lowercased()
    return query.lowercased().split(separator: " ").allSatisfy { haystack.contains($0) }
}

private func timeZoneListItems(theme: TauTheme, zones: [String], chosen: String?, select: @escaping (String?) -> Void) -> [ListViewItem] {
    return zones.enumerated().map { index, zone in
        timeZoneRow(theme: theme, zone: zone, isChecked: zone == chosen, position: SettingsRowPosition(isFirst: index == 0, isLast: index == zones.count - 1), action: {
            select(zone)
        })
    }
}

private final class TimeZonePickerControllerNode: ASDisplayNode {
    private let context: AppContext
    private let server: TauServer
    private weak var navigationBar: NavigationBar?
    private let requestDeactivateSearch: () -> Void
    private let select: (String?) -> Void

    let listNode: ListView
    private var itemCount = 0
    private var containerLayout: (ContainerViewLayout, CGFloat)?
    private var searchDisplayController: SearchDisplayController?

    init(context: AppContext, server: TauServer, navigationBar: NavigationBar, requestDeactivateSearch: @escaping () -> Void, select: @escaping (String?) -> Void) {
        self.context = context
        self.server = server
        self.navigationBar = navigationBar
        self.requestDeactivateSearch = requestDeactivateSearch
        self.select = select
        self.listNode = ListViewImpl()
        let theme = context.theme
        self.listNode.keepTopItemOverscrollBackground = ListViewKeepTopItemOverscrollBackground(color: theme.list.blocksBackgroundColor, direction: true)
        super.init()
        self.backgroundColor = theme.list.blocksBackgroundColor
        self.addSubnode(self.listNode)
    }

    private func reload() {
        guard self.containerLayout != nil else {
            return
        }
        let theme = self.context.theme
        let chosen = self.server.timeZone
        let system = self.server.systemTimeZone
        let phone = renamedTimeZones[TimeZone.current.identifier] ?? TimeZone.current.identifier
        var items: [ListViewItem] = [
            SettingsTextItem(theme: theme, text: "Server", kind: .header),
            timeZoneRow(theme: theme, title: "Same as Server", zone: system, isChecked: chosen == nil, position: SettingsRowPosition(isFirst: true, isLast: true), action: { [weak self] in
                self?.select(nil)
            }),
        ]
        if phone != system {
            items.append(SettingsTextItem(theme: theme, text: "This iPhone", kind: .header))
            items.append(timeZoneRow(theme: theme, zone: phone, isChecked: chosen == phone, position: SettingsRowPosition(isFirst: true, isLast: true), action: { [weak self] in
                self?.select(phone)
            }))
        }
        items.append(SettingsTextItem(theme: theme, text: "All Time Zones", kind: .header))
        items.append(contentsOf: timeZoneListItems(theme: theme, zones: allTimeZones, chosen: chosen, select: self.select))
        items.append(SettingsTextItem(theme: theme, text: "A change makes each chat's next request miss the prompt cache once.", kind: .footer))
        let deletions = (0 ..< self.itemCount).map { ListViewDeleteItem(index: $0, directionHint: nil) }
        let insertions = items.enumerated().map { ListViewInsertItem(index: $0.offset, previousIndex: nil, item: $0.element, directionHint: nil) }
        self.listNode.transaction(deleteIndices: deletions, insertIndicesAndItems: insertions, updateIndicesAndItems: [], options: [.Synchronous, .LowLatency], updateOpaqueState: nil)
        self.itemCount = items.count
    }

    func containerLayoutUpdated(_ layout: ContainerViewLayout, navigationBarHeight: CGFloat, transition: ContainedViewLayoutTransition) {
        let hadLayout = self.containerLayout != nil
        self.containerLayout = (layout, navigationBarHeight)
        var insets = layout.insets(options: [.input])
        insets.top += navigationBarHeight
        insets.left += layout.safeInsets.left
        insets.right += layout.safeInsets.right
        insets.bottom += 16.0
        self.searchDisplayController?.containerLayoutUpdated(layout, navigationBarHeight: navigationBarHeight, transition: transition)
        self.listNode.frame = CGRect(origin: CGPoint(), size: layout.size)
        let (duration, curve) = listViewAnimationDurationAndCurve(transition: transition)
        self.listNode.transaction(deleteIndices: [], insertIndicesAndItems: [], updateIndicesAndItems: [], options: [.Synchronous, .LowLatency], scrollToItem: nil, updateSizeAndInsets: ListViewUpdateSizeAndInsets(size: layout.size, insets: insets, duration: duration, curve: curve), stationaryItemRange: nil, updateOpaqueState: nil, completion: { _ in })
        if !hadLayout {
            self.reload()
        }
    }

    func activateSearch(placeholderNode: SearchBarPlaceholderNode) {
        guard let (layout, navigationBarHeight) = self.containerLayout, self.searchDisplayController == nil else {
            return
        }
        let presentationData = self.context.theme.presentationData
        self.searchDisplayController = SearchDisplayController(presentationData: presentationData, contentNode: TimeZoneSearchContainerNode(context: self.context, chosen: self.server.timeZone, select: self.select), inline: true, cancel: { [weak self] in
            self?.requestDeactivateSearch()
        }, fieldStyle: placeholderNode.fieldStyle)
        self.searchDisplayController?.containerLayoutUpdated(layout, navigationBarHeight: navigationBarHeight, transition: .immediate)
        self.searchDisplayController?.activate(insertSubnode: { [weak self, weak placeholderNode] subnode, isSearchBar in
            guard let self, let placeholderNode else {
                return
            }
            if isSearchBar {
                placeholderNode.supernode?.insertSubnode(subnode, aboveSubnode: placeholderNode)
            } else if let navigationBar = self.navigationBar {
                self.insertSubnode(subnode, belowSubnode: navigationBar)
            }
        }, placeholder: placeholderNode)
    }

    func deactivateSearch(placeholderNode: SearchBarPlaceholderNode) {
        if let searchDisplayController = self.searchDisplayController {
            searchDisplayController.deactivate(placeholder: placeholderNode)
            self.searchDisplayController = nil
        }
    }

    func scrollToTop() {
        self.listNode.transaction(deleteIndices: [], insertIndicesAndItems: [], updateIndicesAndItems: [], options: [.Synchronous, .LowLatency], scrollToItem: ListViewScrollToItem(index: 0, position: .top(0.0), animated: true, curve: .Default(duration: nil), directionHint: .Up), updateSizeAndInsets: nil, stationaryItemRange: nil, updateOpaqueState: nil, completion: { _ in })
    }
}

/// The search's results over the list, as ModelPickerController's: dimmed until there is a query, then the matching
/// zones.
private final class TimeZoneSearchContainerNode: SearchDisplayControllerContentNode {
    private let context: AppContext
    private let chosen: String?
    private let select: (String?) -> Void
    private let dimNode = ASDisplayNode()
    private let listNode = ListViewImpl()
    private var itemCount = 0
    private var hasLayout = false
    private var pendingQuery: String?

    override var hasDim: Bool {
        return true
    }

    init(context: AppContext, chosen: String?, select: @escaping (String?) -> Void) {
        self.context = context
        self.chosen = chosen
        self.select = select
        super.init()
        self.dimNode.backgroundColor = UIColor.black.withAlphaComponent(0.5)
        self.listNode.backgroundColor = context.theme.list.blocksBackgroundColor
        self.listNode.isHidden = true
        self.addSubnode(self.dimNode)
        self.addSubnode(self.listNode)
        self.listNode.beganInteractiveDragging = { [weak self] _ in
            self?.dismissInput?()
        }
    }

    override func didLoad() {
        super.didLoad()
        self.dimNode.view.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(self.dimTapGesture(_:))))
    }

    @objc private func dimTapGesture(_ recognizer: UITapGestureRecognizer) {
        if case .ended = recognizer.state {
            self.cancel?()
        }
    }

    override func searchTextUpdated(text: String) {
        guard self.hasLayout else {
            self.pendingQuery = text
            return
        }
        let query = text.trimmingCharacters(in: .whitespaces)
        let found = query.isEmpty ? [] : allTimeZones.filter { timeZoneMatches($0, query: query) }
        let theme = self.context.theme
        let items = found.isEmpty ? [] : [SettingsTextItem(theme: theme, text: "Time Zones", kind: .header)] + timeZoneListItems(theme: theme, zones: found, chosen: self.chosen, select: self.select)
        let deletions = (0 ..< self.itemCount).map { ListViewDeleteItem(index: $0, directionHint: nil) }
        let insertions = items.enumerated().map { ListViewInsertItem(index: $0.offset, previousIndex: nil, item: $0.element, directionHint: nil) }
        self.listNode.transaction(deleteIndices: deletions, insertIndicesAndItems: insertions, updateIndicesAndItems: [], options: [.Synchronous, .PreferSynchronousDrawing], updateOpaqueState: nil)
        self.itemCount = items.count
        self.listNode.isHidden = query.isEmpty
        self.dimNode.isHidden = !query.isEmpty
    }

    override func containerLayoutUpdated(_ layout: ContainerViewLayout, navigationBarHeight: CGFloat, transition: ContainedViewLayoutTransition) {
        super.containerLayoutUpdated(layout, navigationBarHeight: navigationBarHeight, transition: transition)
        transition.updateFrame(node: self.dimNode, frame: CGRect(origin: CGPoint(x: 0.0, y: navigationBarHeight), size: CGSize(width: layout.size.width, height: layout.size.height - navigationBarHeight)))
        self.listNode.frame = CGRect(origin: CGPoint(), size: layout.size)
        let (duration, curve) = listViewAnimationDurationAndCurve(transition: transition)
        self.listNode.transaction(deleteIndices: [], insertIndicesAndItems: [], updateIndicesAndItems: [], options: [.Synchronous], scrollToItem: nil, updateSizeAndInsets: ListViewUpdateSizeAndInsets(size: layout.size, insets: UIEdgeInsets(top: navigationBarHeight, left: layout.safeInsets.left, bottom: layout.insets(options: [.input]).bottom + 16.0, right: layout.safeInsets.right), duration: duration, curve: curve), stationaryItemRange: nil, updateOpaqueState: nil, completion: { _ in })
        if !self.hasLayout {
            self.hasLayout = true
            if let query = self.pendingQuery {
                self.pendingQuery = nil
                self.searchTextUpdated(text: query)
            }
        }
    }
}
