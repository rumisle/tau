import UIKit
import AsyncDisplayKit
import Display
import SwiftSignalKit
import MergeLists
import ComponentFlow
import GlassBackgroundComponent

/// A channel member the field offers to name with @ (docs/channels.md): the conversation the server reads, and its
/// title, which the field shows.
struct MentionCandidate: Equatable {
    var id: Int
    var title: String
    /// The global ID, whose avatar the chat list draws.
    var avatarId: Int
}

private struct MentionPanelEntry: Comparable, Identifiable {
    let index: Int
    let candidate: MentionCandidate

    var stableId: Int {
        return self.candidate.avatarId
    }

    static func < (lhs: MentionPanelEntry, rhs: MentionPanelEntry) -> Bool {
        return lhs.index < rhs.index
    }

    func item(theme: TauTheme, selected: @escaping (MentionCandidate) -> Void) -> ListViewItem {
        return MentionPanelItem(theme: theme, candidate: self.candidate, selected: selected)
    }
}

private struct MentionPanelTransition {
    let deletions: [ListViewDeleteItem]
    let insertions: [ListViewInsertItem]
    let updates: [ListViewUpdateItem]
}

/// The members whose titles match what follows an @ in the field: Telegram's mention panel
/// (MentionChatInputContextPanelNode), its rows in a list that stacks from the bottom, over the chat from the top to
/// above the field, in glass that follows the top row. It springs up from below as it comes and back down as it goes,
/// and rows that stop matching leave as Telegram's do; three and a half rows show, the rest scroll.
final class MentionPanelNode: ASDisplayNode {
    private let backgroundView: GlassBackgroundView
    private let listView: ListView
    private var currentEntries: [MentionPanelEntry]?
    private var enqueuedTransitions: [(MentionPanelTransition, Bool)] = []
    private var validLayout: (size: CGSize, leftInset: CGFloat, rightInset: CGFloat, bottomInset: CGFloat)?
    private var theme: TauTheme
    var selected: ((MentionCandidate) -> Void)?

    init(theme: TauTheme) {
        self.theme = theme
        self.backgroundView = GlassBackgroundView()
        self.backgroundView.layer.anchorPoint = CGPoint()

        self.listView = ListViewImpl()
        self.listView.isOpaque = false
        self.listView.stackFromBottom = true
        self.listView.limitHitTestToNodes = true
        self.listView.view.disablesInteractiveTransitionGestureRecognizer = true

        super.init()

        self.isOpaque = false
        self.view.addSubview(self.backgroundView)
        self.addSubnode(self.listView)

        self.backgroundView.isHidden = true
        self.listView.visibleContentOffsetChanged = { [weak self] offset, _ in
            guard let self else {
                return
            }
            var topOffset: CGFloat = 0.0
            if case let .known(offset) = offset {
                topOffset = max(0.0, -offset + self.listView.insets.top)
            }
            self.backgroundView.isHidden = false
            self.backgroundView.layer.position = CGPoint(x: 0.0, y: topOffset)
        }
    }

    func update(candidates: [MentionCandidate]) {
        var entries: [MentionPanelEntry] = []
        var seen = Set<Int>()
        for candidate in candidates where seen.insert(candidate.avatarId).inserted {
            entries.append(MentionPanelEntry(index: entries.count, candidate: candidate))
        }
        self.updateToEntries(entries, forceUpdate: false)
    }

    private func updateToEntries(_ entries: [MentionPanelEntry], forceUpdate: Bool) {
        let firstTime = self.currentEntries == nil
        let (deleteIndices, indicesAndItems, updateIndices) = mergeListsStableWithUpdates(leftList: self.currentEntries ?? [], rightList: entries, allUpdated: forceUpdate)
        let selected: (MentionCandidate) -> Void = { [weak self] candidate in
            self?.selected?(candidate)
        }
        let theme = self.theme
        let transition = MentionPanelTransition(
            deletions: deleteIndices.map { ListViewDeleteItem(index: $0, directionHint: nil) },
            insertions: indicesAndItems.map { ListViewInsertItem(index: $0.0, previousIndex: $0.2, item: $0.1.item(theme: theme, selected: selected), directionHint: nil) },
            updates: updateIndices.map { ListViewUpdateItem(index: $0.0, previousIndex: $0.2, item: $0.1.item(theme: theme, selected: selected), directionHint: nil) }
        )
        self.currentEntries = entries
        self.enqueuedTransitions.append((transition, firstTime))
        if self.validLayout != nil {
            while !self.enqueuedTransitions.isEmpty {
                self.dequeueTransition()
            }
        }
    }

    private func dequeueTransition() {
        guard let layout = self.validLayout, let (transition, firstTime) = self.enqueuedTransitions.first else {
            return
        }
        self.enqueuedTransitions.removeFirst()
        var options = ListViewDeleteAndInsertOptions()
        if !firstTime {
            options.insert(.AnimateTopItemPosition)
            options.insert(.AnimateCrossfade)
        }
        let insets = UIEdgeInsets(top: self.topInset(size: layout.size, bottomInset: layout.bottomInset), left: layout.leftInset, bottom: layout.bottomInset, right: layout.rightInset)
        let updateSizeAndInsets = ListViewUpdateSizeAndInsets(size: layout.size, insets: insets, duration: 0.0, curve: .Default(duration: nil))
        self.listView.transaction(deleteIndices: transition.deletions, insertIndicesAndItems: transition.insertions, updateIndicesAndItems: transition.updates, options: options, updateSizeAndInsets: updateSizeAndInsets, updateOpaqueState: nil, completion: { [weak self] _ in
            // The first rows spring up from below the panel.
            guard let self, firstTime, let topItemOffset = self.topItemFrame?.minY else {
                return
            }
            let offset = self.listView.bounds.size.height - topItemOffset
            let transition = ContainedViewLayoutTransition.animated(duration: 0.3, curve: .spring)
            transition.animatePositionAdditive(layer: self.listView.layer, offset: CGPoint(x: 0.0, y: offset))
            transition.animatePositionAdditive(layer: self.backgroundView.layer, offset: CGPoint(x: 0.0, y: offset))
        })
    }

    private func topInset(size: CGSize, bottomInset: CGFloat) -> CGFloat {
        return max(size.height - bottomInset - floor(MentionPanelItemNode.itemHeight * 3.5), 0.0)
    }

    /// `bottomInset`: from the panel's bottom to above the field.
    func updateLayout(size: CGSize, leftInset: CGFloat, rightInset: CGFloat, bottomInset: CGFloat, theme: TauTheme, transition: ContainedViewLayoutTransition) {
        let hadValidLayout = self.validLayout != nil
        self.validLayout = (size, leftInset, rightInset, bottomInset)
        if self.theme !== theme {
            self.theme = theme
            if let entries = self.currentEntries {
                self.updateToEntries(entries, forceUpdate: true)
            }
        }

        transition.updateBounds(layer: self.backgroundView.layer, bounds: CGRect(origin: CGPoint(), size: CGSize(width: size.width, height: size.height + 32.0)))
        self.backgroundView.update(size: self.backgroundView.bounds.size, cornerRadius: 20.0, isDark: theme.presentationTheme.overallDarkAppearance, tintColor: .init(kind: .panel), transition: ComponentTransition(transition))

        let insets = UIEdgeInsets(top: self.topInset(size: size, bottomInset: bottomInset), left: leftInset, bottom: bottomInset, right: rightInset)
        transition.updateFrame(node: self.listView, frame: CGRect(origin: CGPoint(), size: size))
        let (duration, curve) = listViewAnimationDurationAndCurve(transition: transition)
        let updateSizeAndInsets = ListViewUpdateSizeAndInsets(size: size, insets: insets, duration: duration, curve: curve, customAnimationTransition: nil)
        self.listView.transaction(deleteIndices: [], insertIndicesAndItems: [], updateIndicesAndItems: [], options: [.Synchronous, .LowLatency], scrollToItem: nil, updateSizeAndInsets: updateSizeAndInsets, stationaryItemRange: nil, updateOpaqueState: nil, completion: { _ in })

        if !hadValidLayout {
            while !self.enqueuedTransitions.isEmpty {
                self.dequeueTransition()
            }
        }
    }

    /// Down below the panel, then `completion`, which takes it away.
    func animateOut(completion: @escaping () -> Void) {
        guard let topItemOffset = self.topItemFrame?.minY else {
            completion()
            return
        }
        let offset = self.listView.bounds.size.height - topItemOffset
        self.listView.layer.animatePosition(from: CGPoint(), to: CGPoint(x: 0.0, y: offset), duration: 0.3, timingFunction: kCAMediaTimingFunctionSpring, removeOnCompletion: false, additive: true, completion: { _ in
            completion()
        })
        self.backgroundView.layer.animatePosition(from: CGPoint(), to: CGPoint(x: 0.0, y: offset), duration: 0.3, timingFunction: kCAMediaTimingFunctionSpring, removeOnCompletion: false, additive: true)
    }

    /// Only its rows take touches: above them the chat does.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let frame = self.listView.frame
        return self.listView.hitTest(CGPoint(x: point.x - frame.minX, y: point.y - frame.minY), with: event)
    }

    private var topItemFrame: CGRect? {
        var frame: CGRect?
        self.listView.forEachItemNode { itemNode in
            if frame == nil {
                frame = itemNode.frame
            }
        }
        return frame
    }
}

/// A member's row: Telegram's MentionChatInputPanelItem, its avatar and its title.
private final class MentionPanelItem: ListViewItem {
    var neighborDescriptor: AnyEquatable {
        return AnyEquatable.noNeighborInfluence
    }

    let theme: TauTheme
    let candidate: MentionCandidate
    private let onSelected: (MentionCandidate) -> Void
    let selectable: Bool = true

    init(theme: TauTheme, candidate: MentionCandidate, selected: @escaping (MentionCandidate) -> Void) {
        self.theme = theme
        self.candidate = candidate
        self.onSelected = selected
    }

    func nodeConfiguredForParams(async: @escaping (@escaping () -> Void) -> Void, params: ListViewItemLayoutParams, synchronousLoads: Bool, neighbors: ListViewItemNeighbors, completion: @escaping (ListViewItemNode, @escaping () -> (Signal<Void, NoError>?, (ListViewItemApply) -> Void)) -> Void) {
        let configure = { () -> Void in
            let node = MentionPanelItemNode()
            let (layout, apply) = node.asyncLayout()(self, params, neighbors.next != nil)
            node.contentSize = layout.contentSize
            node.insets = layout.insets
            Queue.mainQueue().async {
                completion(node, {
                    return (nil, { _ in apply() })
                })
            }
        }
        if Thread.isMainThread {
            async {
                configure()
            }
        } else {
            configure()
        }
    }

    func updateNode(async: @escaping (@escaping () -> Void) -> Void, node: @escaping () -> ListViewItemNode, params: ListViewItemLayoutParams, neighbors: ListViewItemNeighbors, animation: ListViewItemUpdateAnimation, completion: @escaping (ListViewItemNodeLayout, @escaping (ListViewItemApply) -> Void) -> Void) {
        Queue.mainQueue().async {
            guard let nodeValue = node() as? MentionPanelItemNode else {
                assertionFailure()
                return
            }
            let makeLayout = nodeValue.asyncLayout()
            async {
                let (layout, apply) = makeLayout(self, params, neighbors.next != nil)
                Queue.mainQueue().async {
                    completion(layout, { _ in
                        apply()
                    })
                }
            }
        }
    }

    func selected(listView: ListView) {
        listView.clearHighlightAnimated(true)
        self.onSelected(self.candidate)
    }
}

private final class MentionPanelItemNode: ListViewItemNode {
    static let itemHeight: CGFloat = 42.0

    private let avatarNode = ASImageNode()
    private let textNode = TextNode()
    private let separatorNode = ASDisplayNode()
    private let activateAreaNode = AccessibilityAreaNode()

    init() {
        self.avatarNode.isLayerBacked = true
        self.avatarNode.displaysAsynchronously = false
        self.separatorNode.isLayerBacked = true
        self.activateAreaNode.accessibilityTraits = [.button]
        super.init(layerBacked: false)
        self.addSubnode(self.separatorNode)
        self.addSubnode(self.avatarNode)
        self.addSubnode(self.textNode)
        self.addSubnode(self.activateAreaNode)
    }

    override func layoutForParams(_ params: ListViewItemLayoutParams, item: ListViewItem, neighbors: ListViewItemNeighbors) {
        if let item = item as? MentionPanelItem {
            let (layout, apply) = self.asyncLayout()(item, params, neighbors.next != nil)
            self.contentSize = layout.contentSize
            self.insets = layout.insets
            apply()
        }
    }

    func asyncLayout() -> (_ item: MentionPanelItem, _ params: ListViewItemLayoutParams, _ mergedBottom: Bool) -> (ListViewItemNodeLayout, () -> Void) {
        let makeTextLayout = TextNode.asyncLayout(self.textNode)
        return { [weak self] item, params, mergedBottom in
            let list = item.theme.presentationTheme.list
            let leftInset: CGFloat = 55.0 + params.leftInset
            let rightInset: CGFloat = 10.0 + params.rightInset
            let title = NSAttributedString(string: item.candidate.title, font: Font.medium(item.theme.scaled(14.0)), textColor: list.itemPrimaryTextColor)
            let (textLayout, textApply) = makeTextLayout(TextNodeLayoutArguments(attributedString: title, backgroundColor: nil, maximumNumberOfLines: 1, truncationType: .end, constrainedSize: CGSize(width: params.width - leftInset - rightInset, height: 100.0), alignment: .natural, cutout: nil, insets: UIEdgeInsets()))
            let layout = ListViewItemNodeLayout(contentSize: CGSize(width: params.width, height: MentionPanelItemNode.itemHeight), insets: UIEdgeInsets())
            return (layout, {
                guard let self else {
                    return
                }
                self.separatorNode.backgroundColor = list.itemPlainSeparatorColor
                self.avatarNode.image = Avatar.image(letters: Avatar.letters(item.candidate.title), colorIndex: item.candidate.avatarId, diameter: 30.0)
                let _ = textApply()
                self.avatarNode.frame = CGRect(x: params.leftInset + 12.0, y: floor((layout.contentSize.height - 30.0) / 2.0), width: 30.0, height: 30.0)
                self.textNode.frame = CGRect(origin: CGPoint(x: leftInset, y: floor((layout.contentSize.height - textLayout.size.height) / 2.0)), size: textLayout.size)
                self.separatorNode.isHidden = !mergedBottom
                self.separatorNode.frame = CGRect(x: leftInset, y: layout.contentSize.height - UIScreenPixel, width: params.width - leftInset, height: UIScreenPixel)
                self.activateAreaNode.accessibilityLabel = item.candidate.title
                self.activateAreaNode.accessibilityIdentifier = "mention"
                self.activateAreaNode.frame = CGRect(origin: .zero, size: layout.size)
            })
        }
    }
}
