// tau shim for Telegram's AttachmentTextInputPanelNode module. Telegram's is its full chat input (formatting, emoji,
// mentions, send options); tau's is the caption field of the attachment menu in the same shapes: a growing text field
// with a placeholder and Telegram's send pill at its right end, with the members AttachmentPanel lays out and animates.
// The field's glass capsule is AttachmentPanel's own (the tab bar's, grown to the caption's width and height); this
// draws what is in it.
import Foundation
import UIKit
import AsyncDisplayKit
import Display
import ComponentFlow
import TelegramCore
import TelegramPresentationData
import AccountContext
import ChatPresentationInterfaceState
import AppBundle

public final class AttachmentTextInputPanelNode: ASDisplayNode, UITextViewDelegate {
    public var isAIEnabled: Bool = false
    public var interfaceInteraction: ChatPanelInterfaceInteraction?
    public var sendMessage: ((AttachmentTextInputPanelSendMode, ChatSendMessageActionSheetController.SendParameters?) -> Void)?
    public var invokeAICompose: (() -> Void)?
    public var focusUpdated: ((Bool) -> Void)?
    public var updateHeight: ((Bool) -> Void)?
    /// The caption as typed; tau's addition, as the chat interaction that carried it is not here.
    public var textChanged: ((NSAttributedString) -> Void)?

    public var inputPanelBottomSpacing: CGFloat
    /// In Telegram, the height of an emoji or media input shown in place of the keyboard; tau shows none.
    public let additionalInputHeight: CGFloat = 0.0
    public let opaqueActionButtons = ASDisplayNode()
    public let inputModeView = UIView()
    public let textPlaceholderNode = ImmediateTextNode()

    private var theme: PresentationTheme
    private let sendBackground = UIView()
    private let sendIcon = UIImageView()
    private let textView = UITextView()
    private static let font = Font.regular(17.0)
    /// The text's inside the capsule; on the right, the send pill.
    private static let insets = UIEdgeInsets(top: 10.0, left: 16.0, bottom: 10.0, right: 0.0)

    public init(context: AccountContext, presentationInterfaceState: ChatPresentationInterfaceState, glass: Bool, isAttachment: Bool, isScheduledMessages: Bool, customEmojiAvailable: Bool, presentController: @escaping (ViewController) -> Void, presentInGlobalOverlay: @escaping (ViewController) -> Void, getNavigationController: @escaping () -> NavigationController?, inputPanelBottomSpacing: CGFloat?) {
        self.theme = presentationInterfaceState.theme
        self.inputPanelBottomSpacing = inputPanelBottomSpacing ?? 0.0
        super.init()
        self.textPlaceholderNode.attributedText = NSAttributedString(string: presentationInterfaceState.strings.MediaPicker_AddCaption, font: AttachmentTextInputPanelNode.font, textColor: self.theme.chat.inputPanel.inputPlaceholderColor)
        self.textPlaceholderNode.isUserInteractionEnabled = false
    }

    override public func didLoad() {
        super.didLoad()
        self.view.addSubview(self.textView)
        self.view.addSubview(self.textPlaceholderNode.view)
        self.view.addSubview(self.opaqueActionButtons.view)
        self.opaqueActionButtons.view.addSubview(self.sendBackground)
        self.sendBackground.clipsToBounds = true
        self.sendBackground.addSubview(self.sendIcon)
        self.sendIcon.contentMode = .center
        self.sendBackground.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(self.sendTapped)))
        self.sendBackground.isAccessibilityElement = true
        self.sendBackground.accessibilityLabel = "Send"
        self.sendBackground.accessibilityIdentifier = "attachment-send"
        self.sendBackground.accessibilityTraits = .button

        self.textView.backgroundColor = .clear
        self.textView.font = AttachmentTextInputPanelNode.font
        self.textView.textContainerInset = AttachmentTextInputPanelNode.insets
        self.textView.textContainer.lineFragmentPadding = 0.0
        self.textView.isScrollEnabled = false
        self.textView.delegate = self
        self.applyTheme()
    }

    private func applyTheme() {
        let input = self.theme.chat.inputPanel
        self.textView.textColor = input.inputTextColor
        self.textView.tintColor = self.theme.list.itemAccentColor
        self.textView.keyboardAppearance = self.theme.overallDarkAppearance ? .dark : .default
        self.sendIcon.image = generateTintedImage(image: UIImage(bundleImageName: "Chat/Input/Text/SendIcon"), color: input.actionControlForegroundColor)
        self.sendBackground.backgroundColor = input.actionControlFillColor
    }

    public func updateInputTextState(_ state: ChatTextInputState, animated: Bool) {
        if !(self.textView.attributedText ?? NSAttributedString()).string.elementsEqual(state.inputText.string) {
            self.textView.text = state.inputText.string
            self.textPlaceholderNode.isHidden = !state.inputText.string.isEmpty
        }
    }

    public func updateLayout(width: CGFloat, leftInset: CGFloat, rightInset: CGFloat, bottomInset: CGFloat, keyboardHeight: CGFloat, additionalSideInsets: UIEdgeInsets, textFieldMaxHeight: CGFloat, availableHeight: CGFloat, isSecondary: Bool, transition: ContainedViewLayoutTransition, interfaceState: ChatPresentationInterfaceState, metrics: LayoutMetrics, isMediaInputExpanded: Bool) -> CGFloat {
        if interfaceState.theme !== self.theme {
            self.theme = interfaceState.theme
            if self.isNodeLoaded {
                self.applyTheme()
            }
        }
        // Telegram's glass caption: a 40 pt capsule, the send pill 40 by 34 pt inside its right end, 3 pt in.
        let minHeight: CGFloat = 40.0
        let sendSize = CGSize(width: 40.0, height: 34.0)
        let sendInset: CGFloat = 3.0
        // AttachmentPanel gives the insets less Telegram's own 16 pt (its panel's 8 and its field's 8): the capsule is
        // 28 pt in from the sheet's edges, 16 pt from the screen's above the keyboard.
        let fieldFrame = CGRect(x: leftInset + 16.0, y: 0.0, width: width - leftInset - rightInset - 32.0, height: 0.0)
        let insets = AttachmentTextInputPanelNode.insets
        let textWidth = fieldFrame.width - insets.left - 8.0 - sendSize.width - sendInset
        let text = self.textView.text.isEmpty ? " " : self.textView.text!
        let maxTextHeight = min(textFieldMaxHeight, ceil(AttachmentTextInputPanelNode.font.lineHeight * 5.0))
        let textHeight = min(maxTextHeight, ceil((text as NSString).boundingRect(with: CGSize(width: textWidth, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin], attributes: [.font: AttachmentTextInputPanelNode.font], context: nil).height))
        self.textView.isScrollEnabled = textHeight >= maxTextHeight
        let fieldHeight = max(minHeight, textHeight + insets.top + insets.bottom)

        transition.updateFrame(view: self.textView, frame: CGRect(x: fieldFrame.minX, y: 0.0, width: insets.left + textWidth, height: fieldHeight))
        let placeholderSize = self.textPlaceholderNode.updateLayout(CGSize(width: textWidth, height: 30.0))
        self.textPlaceholderNode.frame = CGRect(origin: CGPoint(x: fieldFrame.minX + insets.left, y: insets.top), size: placeholderSize)

        // At the bottom as the text grows, by the last line.
        let sendFrame = CGRect(x: fieldFrame.maxX - sendInset - sendSize.width, y: fieldHeight - sendInset - sendSize.height, width: sendSize.width, height: sendSize.height)
        transition.updateFrame(node: self.opaqueActionButtons, frame: sendFrame)
        self.sendBackground.frame = CGRect(origin: CGPoint(), size: sendSize)
        self.sendBackground.layer.cornerRadius = sendSize.height / 2.0
        self.sendIcon.frame = CGRect(origin: CGPoint(), size: sendSize)

        return fieldHeight + self.inputPanelBottomSpacing
    }

    public func animateIn(transition: ContainedViewLayoutTransition) {
    }

    public var isFocused: Bool {
        return self.textView.isFirstResponder
    }

    public func ensureUnfocused() {
        self.textView.resignFirstResponder()
    }

    @objc private func sendTapped() {
        self.textView.resignFirstResponder()
        self.sendMessage?(.generic, nil)
    }

    public func textViewDidChange(_ textView: UITextView) {
        self.textPlaceholderNode.isHidden = !textView.text.isEmpty
        self.textChanged?(NSAttributedString(string: textView.text ?? ""))
        self.updateHeight?(false)
    }

    public func textViewDidBeginEditing(_ textView: UITextView) {
        self.focusUpdated?(true)
    }

    public func textViewDidEndEditing(_ textView: UITextView) {
        self.focusUpdated?(false)
    }
}
