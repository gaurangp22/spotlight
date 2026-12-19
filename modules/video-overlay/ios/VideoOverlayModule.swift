// Not compiled locally (authored on Windows). Points to verify on the next iOS build:
// - AVVideoCompositionCoreAnimationTool uses a bottom-left origin; CALayer tree is built on MainActor
//   and CGImage contents render upright across the full frame.
// - The track's preferredTransform is re-anchored to the origin, scaled to max 1080×1920 with even
//   dimensions, and centre-cropped to 9:16 so front/back cameras and gallery clips export reliably.
// - SDR Rec.709 color properties + AVAssetExportPreset1920x1080 prevent HDR/Dolby Vision blowout.

import AVFoundation
import ExpoModulesCore
import UIKit

public class VideoOverlayModule: Module {
  private static let outputPrefix = "margin-review-"
  private static let staleOutputAge: TimeInterval = 24 * 60 * 60
  private static let maxRenderWidth: CGFloat = 1080
  private static let maxRenderHeight: CGFloat = 1920

  public func definition() -> ModuleDefinition {
    Name("VideoOverlay")

    AsyncFunction("compose") { (videoUri: String, overlayUri: String, promise: Promise) in
      guard let videoURL = Self.fileURL(from: videoUri),
            let overlayURL = Self.fileURL(from: overlayUri),
            let overlay = UIImage(contentsOfFile: overlayURL.path)?.cgImage else {
        promise.reject("ERR_OVERLAY_READ", "The review card couldn't be prepared. Try again.")
        return
      }
      Task {
        do {
          promise.resolve(try await Self.compose(videoURL: videoURL, overlays: [(overlay, 0)]).absoluteString)
        } catch {
          Self.rejectExport(promise: promise, error: error)
        }
      }
    }

    // Several cards, each shown from its start time (seconds) until the next one starts: the ranking countdown.
    AsyncFunction("composeTimed") { (videoUri: String, overlayUris: [String], starts: [Double], promise: Promise) in
      guard let videoURL = Self.fileURL(from: videoUri), !overlayUris.isEmpty, overlayUris.count == starts.count else {
        promise.reject("ERR_OVERLAY_READ", "The ranking cards couldn't be prepared. Try again.")
        return
      }
      var overlays: [(CGImage, Double)] = []
      for (index, uri) in overlayUris.enumerated() {
        guard let url = Self.fileURL(from: uri), let image = UIImage(contentsOfFile: url.path)?.cgImage else {
          promise.reject("ERR_OVERLAY_READ", "The ranking cards couldn't be prepared. Try again.")
          return
        }
        overlays.append((image, max(0, starts[index])))
      }
      Task {
        do {
          promise.resolve(try await Self.compose(videoURL: videoURL, overlays: overlays.sorted { $0.1 < $1.1 }).absoluteString)
        } catch {
          Self.rejectExport(promise: promise, error: error)
        }
      }
    }
  }

  private static func fileURL(from uri: String) -> URL? {
    if uri.hasPrefix("file://"), let url = URL(string: uri) {
      return url
    }
    if uri.hasPrefix("/") {
      return URL(fileURLWithPath: uri)
    }
    return URL(string: uri)
  }

  private static func rejectExport(promise: Promise, error: Error) {
    NSLog("[VideoOverlay] export failed: %@", String(describing: error))
    let detail = error.localizedDescription.trimmingCharacters(in: .whitespacesAndNewlines)
    let message = detail.isEmpty
      ? "The video couldn't be saved. Try a shorter clip."
      : "The video couldn't be saved. Try a shorter clip. (\(detail))"
    promise.reject("ERR_VIDEO_EXPORT", message)
  }

  private static func pruneStaleOutputs(keep: URL) {
    let dir = FileManager.default.temporaryDirectory
    let cutoff = Date().addingTimeInterval(-staleOutputAge)
    guard let files = try? FileManager.default.contentsOfDirectory(
      at: dir,
      includingPropertiesForKeys: [.contentModificationDateKey],
      options: [.skipsHiddenFiles]
    ) else { return }
    for file in files where file != keep && file.lastPathComponent.hasPrefix(outputPrefix) && file.pathExtension == "mp4" {
      let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
      if modified < cutoff {
        try? FileManager.default.removeItem(at: file)
      }
    }
  }

  private static func compose(videoURL: URL, overlays: [(CGImage, Double)]) async throws -> URL {
    let asset = AVURLAsset(url: videoURL)
    guard let source = try await asset.loadTracks(withMediaType: .video).first else { throw ComposeError.noVideo }
    let assetDuration = try await asset.load(.duration)
    let (naturalSize, transform, frameRate, sourceTimeRange) = try await source.load(
      .naturalSize,
      .preferredTransform,
      .nominalFrameRate,
      .timeRange
    )
    let videoDuration = CMTimeMinimum(assetDuration, sourceTimeRange.duration)
    guard videoDuration.isValid && CMTimeGetSeconds(videoDuration) > 0 else { throw ComposeError.noVideo }
    let compositionRange = CMTimeRange(start: .zero, duration: videoDuration)

    let composition = AVMutableComposition()
    guard let videoTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
      throw ComposeError.noVideo
    }
    try videoTrack.insertTimeRange(CMTimeRange(start: sourceTimeRange.start, duration: videoDuration), of: source, at: .zero)
    // Recordings can be muted, in which case there is no audio track to carry over.
    if let audio = try await asset.loadTracks(withMediaType: .audio).first,
       let audioTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
      let audioTimeRange = try await audio.load(.timeRange)
      let audioDuration = CMTimeMinimum(videoDuration, audioTimeRange.duration)
      if audioDuration.isValid && CMTimeGetSeconds(audioDuration) > 0 {
        try? audioTrack.insertTimeRange(CMTimeRange(start: audioTimeRange.start, duration: audioDuration), of: audio, at: .zero)
      }
    }

    // The displayed frame is the natural size after the capture transform, moved back to the origin.
    let displayed = CGRect(origin: .zero, size: naturalSize).applying(transform)
    let full = CGSize(width: abs(displayed.width), height: abs(displayed.height))
    guard full.width > 0, full.height > 0 else { throw ComposeError.noVideo }
    // Centre-crop to 9:16, cap to 1080×1920, and enforce even dimensions required by H.264/HEVC encoders.
    let cropped = full.width / full.height > 9.0 / 16.0
      ? CGSize(width: full.height * 9.0 / 16.0, height: full.height)
      : CGSize(width: full.width, height: full.width * 16.0 / 9.0)
    let scale = min(1.0, min(maxRenderWidth / cropped.width, maxRenderHeight / cropped.height))
    let even: (CGFloat) -> CGFloat = { max(2.0, floor($0 / 2.0) * 2.0) }
    let size = CGSize(width: even(cropped.width * scale), height: even(cropped.height * scale))
    let crop = CGPoint(x: (full.width - cropped.width) / 2.0, y: (full.height - cropped.height) / 2.0)
    let anchored = transform
      .concatenating(CGAffineTransform(translationX: -displayed.minX - crop.x, y: -displayed.minY - crop.y))
      .concatenating(CGAffineTransform(scaleX: scale, y: scale))

    let layerInstruction = AVMutableVideoCompositionLayerInstruction(assetTrack: videoTrack)
    layerInstruction.setTransform(anchored, at: .zero)
    let instruction = AVMutableVideoCompositionInstruction()
    instruction.timeRange = compositionRange
    instruction.layerInstructions = [layerInstruction]

    let total = max(0.05, CMTimeGetSeconds(videoDuration))
    let animationTool = await MainActor.run { () -> AVVideoCompositionCoreAnimationTool in
      let frame = CGRect(origin: .zero, size: size)
      let parent = CALayer()
      parent.frame = frame
      let videoLayer = CALayer()
      videoLayer.frame = frame
      parent.addSublayer(videoLayer)
      for (index, (image, rawStart)) in overlays.enumerated() {
        let layer = CALayer()
        layer.frame = frame
        layer.contents = image
        layer.contentsGravity = .resize
        if overlays.count > 1 {
          // Hidden by default; an opacity animation shows it for its slice. The final card stays visible (.forwards).
          let isLast = index + 1 >= overlays.count
          let start = min(max(0, rawStart), max(0, total - 0.02))
          let end = isLast ? total : min(max(start + 0.01, overlays[index + 1].1), total)
          layer.opacity = 0
          let show = CABasicAnimation(keyPath: "opacity")
          show.fromValue = 1
          show.toValue = 1
          show.beginTime = start <= 0 ? AVCoreAnimationBeginTimeAtZero : start
          show.duration = max(0.01, end - start)
          show.isRemovedOnCompletion = false
          show.fillMode = isLast ? .forwards : .removed
          layer.add(show, forKey: "show")
        }
        parent.addSublayer(layer)
      }
      return AVVideoCompositionCoreAnimationTool(postProcessingAsVideoLayer: videoLayer, in: parent)
    }

    let videoComposition = AVMutableVideoComposition()
    videoComposition.renderSize = size
    videoComposition.frameDuration = CMTime(value: 1, timescale: CMTimeScale(frameRate > 0 ? frameRate.rounded() : 30))
    videoComposition.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
    videoComposition.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
    videoComposition.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
    videoComposition.instructions = [instruction]
    videoComposition.animationTool = animationTool

    let output = FileManager.default.temporaryDirectory.appendingPathComponent("\(outputPrefix)\(Int(Date().timeIntervalSince1970 * 1000)).mp4")
    pruneStaleOutputs(keep: output)
    guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPreset1920x1080)
      ?? AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
      throw ComposeError.export
    }
    export.videoComposition = videoComposition
    export.shouldOptimizeForNetworkUse = true
    if #available(iOS 18.0, *) {
      do {
        try await export.export(to: output, as: .mp4)
      } catch {
        try? FileManager.default.removeItem(at: output)
        throw error
      }
    } else {
      export.outputURL = output
      export.outputFileType = .mp4
      await export.export()
      guard export.status == .completed else {
        try? FileManager.default.removeItem(at: output)
        throw export.error ?? ComposeError.export
      }
    }
    return output
  }

  private enum ComposeError: LocalizedError {
    case noVideo
    case export

    var errorDescription: String? {
      switch self {
      case .noVideo:
        return "No video track found."
      case .export:
        return "Video export session could not complete."
      }
    }
  }
}
