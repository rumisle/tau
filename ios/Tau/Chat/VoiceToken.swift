import UIKit

/// Where the words being said will go in the field (docs/dictation.md): a capsule of bars at the cursor, in a character
/// of its own, so the text makes room for it and the cursor sits after it, as if the words were already there.
/// Listening, the bars follow the microphone in the accent color; once Stop is pressed and the words are on their way,
/// the same bars settle into a small wave, in gray. One set of bars throughout, each easing toward its height every
/// frame, so the one turns into the other without a cut.
final class VoiceTokenView: UIView {
    enum Phase: Equatable {
        case listening
        case transcribing
    }

    /// The character the field holds for it: its width, and the gap before it.
    static let width: CGFloat = 34.0
    static let gap: CGFloat = 2.0

    private static let barCount = 5
    private static let barWidth: CGFloat = 2.5
    private static let barSpacing: CGFloat = 2.5
    /// How much of the level each bar takes: the middle ones the most, as a voice's shape.
    private static let weights: [CGFloat] = [0.55, 0.85, 1.0, 0.8, 0.6]

    private let backgroundView = UIView()
    private var bars: [UIView] = []
    private var heights: [CGFloat]
    private var level: CGFloat = 0.0
    private var link: CADisplayLink?
    private var startTime: CFTimeInterval = CACurrentMediaTime()
    private(set) var phase: Phase = .listening
    private var accent: UIColor = .systemPink
    private var gray: UIColor = .systemGray

    override init(frame: CGRect) {
        self.heights = Array(repeating: VoiceTokenView.barWidth, count: VoiceTokenView.barCount)
        super.init(frame: frame)
        self.isUserInteractionEnabled = false
        self.isAccessibilityElement = true
        self.accessibilityIdentifier = "voiceToken"
        self.addSubview(self.backgroundView)
        for _ in 0 ..< VoiceTokenView.barCount {
            let bar = UIView()
            bar.layer.cornerRadius = VoiceTokenView.barWidth / 2.0
            self.addSubview(bar)
            self.bars.append(bar)
        }
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        self.link?.invalidate()
    }

    func update(accent: UIColor, gray: UIColor) {
        self.accent = accent
        self.gray = gray
        self.applyColors()
    }

    /// The microphone's level, 0 to 1: the bars ease toward it.
    func update(level: CGFloat) {
        self.level = max(0.0, min(1.0, level))
    }

    func setPhase(_ phase: Phase, animated: Bool) {
        guard phase != self.phase else {
            return
        }
        self.phase = phase
        if animated {
            UIView.animate(withDuration: 0.3, delay: 0.0, options: [.beginFromCurrentState, .allowUserInteraction], animations: {
                self.applyColors()
            })
        } else {
            self.applyColors()
        }
    }

    private func applyColors() {
        let color = self.phase == .listening ? self.accent : self.gray
        self.backgroundView.backgroundColor = color.withAlphaComponent(0.13)
        for bar in self.bars {
            bar.backgroundColor = color
        }
        self.accessibilityLabel = self.phase == .listening ? "Listening" : "Transcribing"
    }

    /// Comes in at its place with a small spring, as Telegram's typing indicators do.
    func appear() {
        self.level = 0.0
        self.heights = Array(repeating: VoiceTokenView.barWidth, count: VoiceTokenView.barCount)
        self.startTime = CACurrentMediaTime()
        self.layer.removeAllAnimations()
        self.alpha = 0.0
        self.transform = CGAffineTransform(scaleX: 0.5, y: 0.5)
        UIView.animate(withDuration: 0.45, delay: 0.0, usingSpringWithDamping: 0.62, initialSpringVelocity: 0.0, options: [.allowUserInteraction], animations: {
            self.alpha = 1.0
            self.transform = .identity
        })
        self.startLink()
    }

    func disappear(animated: Bool) {
        let finish = { [weak self] in
            self?.link?.invalidate()
            self?.link = nil
            self?.isHidden = true
        }
        guard animated else {
            self.alpha = 0.0
            finish()
            return
        }
        UIView.animate(withDuration: 0.2, delay: 0.0, options: [.beginFromCurrentState, .curveEaseIn], animations: {
            self.alpha = 0.0
            self.transform = CGAffineTransform(scaleX: 0.7, y: 0.7)
        }, completion: { done in
            if done {
                finish()
            }
        })
    }

    private func startLink() {
        self.isHidden = false
        guard self.link == nil else {
            return
        }
        let link = CADisplayLink(target: DisplayLinkTarget(self), selector: #selector(DisplayLinkTarget.tick))
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        self.backgroundView.frame = self.bounds
        self.backgroundView.layer.cornerRadius = self.bounds.height / 2.0
        self.layoutBars()
    }

    fileprivate func tick() {
        let time = CACurrentMediaTime() - self.startTime
        let minHeight = VoiceTokenView.barWidth
        let maxHeight = max(minHeight, self.bounds.height - 8.0)
        for index in 0 ..< self.bars.count {
            let target: CGFloat
            switch self.phase {
            case .listening:
                // The level, shaped across the bars, with a little life of its own so a steady voice still moves.
                let wobble = 0.82 + 0.18 * sin(CGFloat(time) * 9.0 + CGFloat(index) * 1.9)
                target = minHeight + (maxHeight - minHeight) * self.level * VoiceTokenView.weights[index] * wobble
            case .transcribing:
                // A wave passing through, left to right: the words are on their way.
                let wave = max(0.0, sin(CGFloat(time) * 6.5 - CGFloat(index) * 0.75))
                target = minHeight + min(4.0, maxHeight - minHeight) * wave
            }
            // Each frame a part of the way there: rising quicker than falling, as a level meter does.
            let rate: CGFloat = target > self.heights[index] ? 0.35 : 0.18
            self.heights[index] += (target - self.heights[index]) * rate
        }
        self.layoutBars()
    }

    private func layoutBars() {
        let count = CGFloat(self.bars.count)
        let total = count * VoiceTokenView.barWidth + (count - 1.0) * VoiceTokenView.barSpacing
        var x = (self.bounds.width - total) / 2.0
        let midY = self.bounds.height / 2.0
        for (index, bar) in self.bars.enumerated() {
            let height = self.heights[index]
            bar.frame = CGRect(x: x, y: midY - height / 2.0, width: VoiceTokenView.barWidth, height: height)
            x += VoiceTokenView.barWidth + VoiceTokenView.barSpacing
        }
    }
}

/// The display link holds its target strongly: this holds the view weakly, so it goes when the view does.
private final class DisplayLinkTarget: NSObject {
    private weak var view: VoiceTokenView?

    init(_ view: VoiceTokenView) {
        self.view = view
    }

    @objc func tick() {
        self.view?.tick()
    }
}
