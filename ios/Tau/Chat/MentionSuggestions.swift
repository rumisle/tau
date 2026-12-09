import UIKit
import Display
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

/// The members whose titles match what follows an @ in the field, over it in the field's glass, as Telegram's mention
/// panel lists a group's members: an avatar and the name a row; a tap names that member.
final class MentionSuggestionsView: UIView {
    static let rowHeight: CGFloat = 44.0
    static let inset: CGFloat = 6.0

    private let backgroundView = GlassBackgroundView()
    private var rows: [Row] = []
    private(set) var candidates: [MentionCandidate] = []
    var selected: ((MentionCandidate) -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        self.addSubview(self.backgroundView)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    static func height(count: Int) -> CGFloat {
        return count == 0 ? 0.0 : CGFloat(count) * self.rowHeight + self.inset * 2.0
    }

    func update(candidates: [MentionCandidate], theme: TauTheme, size: CGSize, transition: ContainedViewLayoutTransition) {
        self.candidates = candidates
        self.backgroundView.frame = CGRect(origin: .zero, size: size)
        self.backgroundView.update(size: size, cornerRadius: 22.0, isDark: theme.presentationTheme.overallDarkAppearance, tintColor: .init(kind: .panel), isInteractive: true, transition: ComponentTransition(transition))
        while self.rows.count < candidates.count {
            let row = Row()
            row.addTarget(self, action: #selector(self.rowTapped(_:)), for: .touchUpInside)
            self.backgroundView.contentView.addSubview(row)
            self.rows.append(row)
        }
        for (index, row) in self.rows.enumerated() {
            guard index < candidates.count else {
                row.isHidden = true
                continue
            }
            let candidate = candidates[index]
            row.isHidden = false
            row.index = index
            row.frame = CGRect(x: 0.0, y: MentionSuggestionsView.inset + CGFloat(index) * MentionSuggestionsView.rowHeight, width: size.width, height: MentionSuggestionsView.rowHeight)
            row.accessibilityLabel = candidate.title
            row.accessibilityIdentifier = "mention"
            row.avatar.image = Avatar.image(letters: Avatar.letters(candidate.title), colorIndex: candidate.avatarId, diameter: 30.0)
            row.avatar.frame = CGRect(x: 14.0, y: 7.0, width: 30.0, height: 30.0)
            row.label.text = candidate.title
            row.label.font = Font.medium(16.0)
            row.label.textColor = theme.chat.inputTextColor
            row.label.lineBreakMode = .byTruncatingTail
            row.label.frame = CGRect(x: 56.0, y: 0.0, width: size.width - 56.0 - 14.0, height: MentionSuggestionsView.rowHeight)
        }
    }

    @objc private func rowTapped(_ sender: Row) {
        guard sender.index < self.candidates.count else {
            return
        }
        self.selected?(self.candidates[sender.index])
    }

    /// A member's row: its avatar and title.
    private final class Row: UIButton {
        let avatar = UIImageView()
        let label = UILabel()
        var index = 0

        init() {
            super.init(frame: .zero)
            self.addSubview(self.avatar)
            self.addSubview(self.label)
        }

        required init?(coder: NSCoder) {
            fatalError("init(coder:) has not been implemented")
        }
    }
}
