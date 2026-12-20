import UIKit
import Photos
import UniformTypeIdentifiers

/// A photo or video from the photo library written out for its upload (docs/files.md): a photo at the size the model
/// gets (ImageEncoding), or with Send as File the original. Photos may first fetch it from iCloud, which takes as long
/// as it takes; the message is in the chat meanwhile, its photos from their previews, and the outbox waits for this
/// before it uploads them. The asset's ID is kept with the upload, so a restart exports it again.
enum LibraryExport {
    struct Exported {
        let bytes: Int64
        /// A photo's pixels.
        let pixelSize: CGSize?
    }

    /// The asset's photo at `ImageEncoding.maxPixels`, as JPEG at `url`; nil when the library has it no more or Photos
    /// cannot give it.
    static func photo(_ assetId: String, to url: URL, completion: @escaping (Exported?) -> Void) {
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetId], options: nil).firstObject else {
            completion(nil)
            return
        }
        let options = PHImageRequestOptions()
        options.deliveryMode = .highQualityFormat
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = true
        let side = ImageEncoding.maxPixels
        PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: side, height: side), contentMode: .aspectFit, options: options) { image, _ in
            guard let image else {
                completion(nil)
                return
            }
            DispatchQueue.global(qos: .userInitiated).async {
                let data = ImageEncoding.jpeg(image)
                let written = data.map { (try? $0.write(to: url, options: .atomic)) != nil } ?? false
                let pixels = UIImage(data: data ?? Data()).map { CGSize(width: $0.size.width * $0.scale, height: $0.size.height * $0.scale) }
                DispatchQueue.main.async {
                    completion(written ? Exported(bytes: Int64(data?.count ?? 0), pixelSize: pixels) : nil)
                }
            }
        }
    }

    /// The asset as it was taken (a video, a photo's original), at `url`.
    static func original(_ assetId: String, to url: URL, completion: @escaping (Exported?) -> Void) {
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetId], options: nil).firstObject else {
            completion(nil)
            return
        }
        guard let resource = LibraryExport.originalResource(of: asset) else {
            completion(nil)
            return
        }
        try? FileManager.default.removeItem(at: url)
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        PHAssetResourceManager.default().writeData(for: resource, toFile: url, options: options) { error in
            let bytes = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize).map { Int64($0) }
            DispatchQueue.main.async {
                completion(error == nil ? bytes.map { Exported(bytes: $0, pixelSize: nil) } : nil)
            }
        }
    }

    /// What the chat shows of a photo until it is exported: the library's thumbnail, from the device; without one
    /// (Photos keeps none yet), a clear image in the photo's shape, so the album is laid out as it will be and the
    /// bubble's placeholder color shows through.
    static func thumbnail(_ assetId: String) -> UIImage {
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetId], options: nil).firstObject else {
            return UIImage()
        }
        let options = PHImageRequestOptions()
        options.isSynchronous = true
        options.deliveryMode = .fastFormat
        options.isNetworkAccessAllowed = false
        var result: UIImage?
        PHImageManager.default().requestImage(for: asset, targetSize: CGSize(width: 512.0, height: 512.0), contentMode: .aspectFit, options: options) { image, _ in
            result = image
        }
        if let result {
            return result
        }
        guard asset.pixelWidth > 0, asset.pixelHeight > 0 else {
            return UIImage()
        }
        let scale = 64.0 / CGFloat(max(asset.pixelWidth, asset.pixelHeight))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.0
        format.opaque = false
        return UIGraphicsImageRenderer(size: CGSize(width: max(1.0, round(CGFloat(asset.pixelWidth) * scale)), height: max(1.0, round(CGFloat(asset.pixelHeight) * scale))), format: format).image { _ in }
    }

    /// What Send as File sends of an asset, by its name and type: the original as it was taken (a HEIC photo as HEIC).
    static func originalName(_ assetId: String) -> (name: String, mimeType: String)? {
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetId], options: nil).firstObject, let resource = LibraryExport.originalResource(of: asset) else {
            return nil
        }
        return (resource.originalFilename, UTType(resource.uniformTypeIdentifier)?.preferredMIMEType ?? "application/octet-stream")
    }

    /// The original: a video's, else a photo's, edited if it was.
    private static func originalResource(of asset: PHAsset) -> PHAssetResource? {
        let resources = PHAssetResource.assetResources(for: asset)
        let kinds: [PHAssetResourceType] = [.fullSizeVideo, .video, .fullSizePhoto, .photo]
        return kinds.lazy.compactMap({ kind in resources.first { $0.type == kind } }).first ?? resources.first
    }
}
