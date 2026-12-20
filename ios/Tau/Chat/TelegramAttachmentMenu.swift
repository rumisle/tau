import UIKit
import Photos
import Display
import SwiftSignalKit
import SSignalKit
import TelegramPresentationData
import AccountContext
import AttachmentUI
import MediaPickerUI
import LegacyComponents

/// What the attachment menu produced: what the picker sent, with an optional caption; or a request for the file or
/// camera picker.
enum TelegramAttachmentResult {
    case media([PickedMedia], caption: String)
    case files
    case camera
}

/// One item the picker sent, in its order. A library photo goes at once from its thumbnail: the outbox exports the photo
/// itself before its upload, as Photos may have to fetch it from iCloud first (Server/LibraryExport.swift).
enum PickedMedia {
    /// From the library, sent as a photo; the chat shows the library's thumbnail until it is exported.
    case libraryPhoto(assetId: String)
    /// From the library with Send as File: its original, as it was taken (a video, a photo still in iCloud).
    case libraryFile(assetId: String)
    /// An edited photo, or one the picker gave only as an image.
    case image(UIImage)
    /// Send as File of a photo the picker wrote out: its data as it is, under its own name.
    case file(URL)
}

/// Telegram's attachment menu (AttachmentUI's AttachmentController with MediaPickerUI's MediaPickerScreenImpl, both
/// copied), as ChatControllerOpenAttachmentMenu presents it: a glass sheet with the photo grid and its camera tile,
/// the tab bar of Gallery and File, and the caption field once photos are selected. What is written in the chat's field
/// becomes the caption (`initialCaption`, as ChatControllerOpenAttachmentMenu's `setCaption(inputText)`); `captionChanged`
/// hears it as it is edited, so a menu closed without sending can give it back; `willSend` hears the picker's Send,
/// before the menu goes and before its items are in.
func makeTelegramAttachmentMenu(context: TauAccountContext, presentationData: PresentationData, initialCaption: String = "", captionChanged: @escaping (String) -> Void = { _ in }, willSend: @escaping () -> Void = {}, completion: @escaping (TelegramAttachmentResult) -> Void) -> AttachmentController {
    let updatedPresentationData: (initial: PresentationData, signal: Signal<PresentationData, NoError>) = (presentationData, .single(presentationData))
    let controller = AttachmentController(context: context, updatedPresentationData: updatedPresentationData, style: .glass, chatLocation: nil, buttons: [.gallery, .file], initialButton: .gallery)
    controller.requestController = { [weak controller] type, present in
        switch type {
        case .gallery:
            let picker = MediaPickerScreenImpl(context: context, updatedPresentationData: updatedPresentationData, style: .glass, peer: nil, threadTitle: nil, chatLocation: nil, enableMultiselection: true, subject: .assets(nil, .default))
            picker.openCamera = { [weak controller] _ in
                controller?.dismiss(animated: true)
                completion(.camera)
            }
            picker.legacyCompletion = { _, signals, _, _, _, _, sendCompletion in
                // The picker goes at once, as Telegram's; the message follows as soon as the picker's items are in,
                // which for library photos is their assets.
                willSend()
                sendCompletion()
                resolveLegacyMediaSignals(signals, completion: { media, caption in
                    completion(.media(media, caption: caption))
                })
            }
            var pickerContext = picker.mediaPickerContext
            if let base = pickerContext {
                if !initialCaption.isEmpty {
                    base.setCaption(NSAttributedString(string: initialCaption))
                }
                // The menu gives the picker each keystroke of the caption through its context.
                pickerContext = CaptionObservingPickerContext(base: base, captionChanged: captionChanged)
            }
            present(picker, pickerContext)
            return true
        case .file:
            controller?.dismiss(animated: true)
            completion(.files)
            return false
        default:
            return false
        }
    }
    return controller
}

/// The picker sends LegacyComponents result signals (TGMediaAssetsController.resultSignalsForSelectionContext), each
/// with a dictionary: an edited photo carries its image, a library photo its asset, Send as File
/// its data written out or, when Photos has to fetch it, its asset. Each signal gives one or none; all of them are in
/// before the message goes, in the picker's order.
private func resolveLegacyMediaSignals(_ signals: [Any], completion: @escaping ([PickedMedia], String) -> Void) {
    let group = DispatchGroup()
    var media: [Int: PickedMedia] = [:]
    var caption = ""
    let lock = NSLock()
    for (index, item) in signals.enumerated() {
        guard let signal = item as? SSignal else {
            continue
        }
        group.enter()
        var finished = false
        let finish = {
            lock.lock()
            let first = !finished
            finished = true
            lock.unlock()
            if first {
                group.leave()
            }
        }
        _ = signal.start(next: { value in
            guard let dict = value as? [AnyHashable: Any] else {
                return
            }
            var picked: PickedMedia?
            if dict["type"] as? String == "file", let temporary = dict["tempFileUrl"] as? URL {
                picked = .file(namedCopy(of: temporary, name: dict["fileName"] as? String))
            } else if dict["document"] as? Bool == true, let asset = dict["asset"] as? TGMediaAsset, let phAsset = asset.backingAsset {
                picked = .libraryFile(assetId: phAsset.localIdentifier)
            } else if let image = dict["image"] as? UIImage {
                picked = .image(image)
            } else if let asset = dict["asset"] as? TGMediaAsset, let phAsset = asset.backingAsset {
                picked = .libraryPhoto(assetId: phAsset.localIdentifier)
            } else if let image = dict["previewImage"] as? UIImage {
                picked = .image(image)
            }
            lock.lock()
            if let text = (dict["caption"] as? NSAttributedString)?.string, !text.isEmpty {
                caption = text
            }
            if let picked {
                media[index] = picked
            }
            lock.unlock()
            finish()
        }, error: { _ in
            finish()
        }, completed: {
            finish()
        })
    }
    group.notify(queue: .main) {
        completion(media.keys.sorted().compactMap { media[$0] }, caption)
    }
}

/// A file under `name` in a directory of its own: the picker writes them nameless.
private func namedCopy(of url: URL, name: String?) -> URL {
    guard let name, !name.isEmpty else {
        return url
    }
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let destination = directory.appendingPathComponent((name as NSString).lastPathComponent)
    if (try? FileManager.default.moveItem(at: url, to: destination)) != nil {
        return destination
    }
    return url
}

/// The picker's context, telling `captionChanged` each caption the menu sets.
private final class CaptionObservingPickerContext: AttachmentMediaPickerContext {
    private let base: AttachmentMediaPickerContext
    private let captionChanged: (String) -> Void

    init(base: AttachmentMediaPickerContext, captionChanged: @escaping (String) -> Void) {
        self.base = base
        self.captionChanged = captionChanged
    }

    var selectionCount: Signal<Int, NoError> { self.base.selectionCount }
    var caption: Signal<NSAttributedString?, NoError> { self.base.caption }
    var hasCaption: Bool { self.base.hasCaption }
    var captionIsAboveMedia: Signal<Bool, NoError> { self.base.captionIsAboveMedia }
    var canMakePaidContent: Bool { self.base.canMakePaidContent }
    var price: Int64? { self.base.price }
    var hasTimers: Bool { self.base.hasTimers }
    var loadingProgress: Signal<CGFloat?, NoError> { self.base.loadingProgress }
    var mainButtonState: Signal<AttachmentMainButtonState?, NoError> { self.base.mainButtonState }
    var secondaryButtonState: Signal<AttachmentMainButtonState?, NoError> { self.base.secondaryButtonState }
    var bottomPanelBackgroundColor: Signal<UIColor?, NoError> { self.base.bottomPanelBackgroundColor }

    func setCaptionIsAboveMedia(_ captionIsAboveMedia: Bool) {
        self.base.setCaptionIsAboveMedia(captionIsAboveMedia)
    }

    func setPrice(_ price: Int64) {
        self.base.setPrice(price)
    }

    func mainButtonAction() {
        self.base.mainButtonAction()
    }

    func secondaryButtonAction() {
        self.base.secondaryButtonAction()
    }

    func setCaption(_ caption: NSAttributedString) {
        self.base.setCaption(caption)
        self.captionChanged(caption.string)
    }

    func send(mode: AttachmentMediaPickerSendMode, attachmentMode: AttachmentMediaPickerAttachmentMode, parameters: ChatSendMessageActionSheetController.SendParameters?) {
        self.base.send(mode: mode, attachmentMode: attachmentMode, parameters: parameters)
    }

    func schedule(parameters: ChatSendMessageActionSheetController.SendParameters?) {
        self.base.schedule(parameters: parameters)
    }
}
