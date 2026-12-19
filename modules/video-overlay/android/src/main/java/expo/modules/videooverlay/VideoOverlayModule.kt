package expo.modules.videooverlay

// Not compiled locally (no Android SDK on the authoring machine). Points to verify on the next build:
// - Every clip is centre-cropped and scaled to an even 1080×1920 9:16 frame before the overlay is drawn,
//   preventing 4K OOMs and odd-dimension H.264 encoder failures while matching 1080×1920 PNG overlays 1:1.
// - HDR10/HLG inputs are tone-mapped to SDR via OpenGL so 8-bit BitmapOverlay composites cleanly.
// - BitmapOverlay, OverlayEffect, Presentation, EditedMediaItemSequence and Composition HDR modes are
//   @UnstableApi in Media3 1.9.0; this class opts in below.

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.Size
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.OverlayEffect
import androidx.media3.effect.Presentation
import androidx.media3.effect.TextureOverlay
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import com.google.common.collect.ImmutableList
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

private const val TARGET_WIDTH = 1080
private const val TARGET_HEIGHT = 1920
private const val OUTPUT_PREFIX = "margin-review-"
private const val STALE_OUTPUT_AGE_MS = 24L * 60L * 60L * 1000L

/**
 * Shows each card from its start time until the next card starts: the ranking countdown. A single card at
 * time 0 is a static overlay. When overlays already match the 1080×1920 output frame, configure() reuses
 * them without extra bitmap allocations, and release()/recycleAll() frees native bitmap memory cleanly.
 */
@OptIn(UnstableApi::class)
private class TimedBitmapOverlay(sources: List<Pair<Bitmap, Long>>) : BitmapOverlay() {
  private val sourceFrames = sources
  @Volatile
  private var frames = sources
  private val ownedBitmaps = linkedSetOf<Bitmap>().apply {
    sources.forEach { add(it.first) }
  }
  private var released = false

  override fun configure(videoSize: Size) {
    super.configure(videoSize)
    val width = videoSize.width
    val height = videoSize.height
    if (width <= 0 || height <= 0) return
    synchronized(ownedBitmaps) {
      if (released) return
      frames = sourceFrames.map { (bitmap, start) ->
        if (bitmap.isRecycled || (bitmap.width == width && bitmap.height == height)) {
          Pair(bitmap, start)
        } else {
          val scaled = Bitmap.createScaledBitmap(bitmap, width, height, true)
          ownedBitmaps.add(scaled)
          Pair(scaled, start)
        }
      }
    }
  }

  override fun getBitmap(presentationTimeUs: Long): Bitmap =
    frames.lastOrNull { it.second <= presentationTimeUs }?.first ?: frames.first().first

  override fun release() {
    try {
      super.release()
    } finally {
      recycleAll()
    }
  }

  fun recycleAll() {
    synchronized(ownedBitmaps) {
      if (released) return
      released = true
      for (bitmap in ownedBitmaps) {
        if (!bitmap.isRecycled) {
          bitmap.recycle()
        }
      }
      ownedBitmaps.clear()
    }
  }
}

@OptIn(UnstableApi::class)
class VideoOverlayModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var activeTransformer: Transformer? = null
  private var activeOverlay: TimedBitmapOverlay? = null
  private var activeOutput: File? = null
  private var activePromise: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("VideoOverlay")

    OnDestroy {
      mainHandler.post {
        cancelActive("ERR_VIDEO_CANCELLED", "The video export was cancelled.")
      }
    }

    AsyncFunction("compose") { videoUri: String, overlayUri: String, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val overlay = readOverlay(overlayUri) ?: run {
        promise.reject("ERR_OVERLAY_READ", "The review card couldn't be prepared. Try again.", null)
        return@AsyncFunction
      }
      export(context, Uri.parse(videoUri), TimedBitmapOverlay(listOf(Pair(overlay, 0L))), promise)
    }

    AsyncFunction("composeTimed") { videoUri: String, overlayUris: List<String>, starts: List<Double>, promise: Promise ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      if (overlayUris.isEmpty() || overlayUris.size != starts.size) {
        promise.reject("ERR_OVERLAY_READ", "The ranking cards couldn't be prepared. Try again.", null)
        return@AsyncFunction
      }
      val frames = mutableListOf<Pair<Bitmap, Long>>()
      for (index in overlayUris.indices) {
        val bitmap = readOverlay(overlayUris[index]) ?: run {
          frames.forEach { if (!it.first.isRecycled) it.first.recycle() }
          promise.reject("ERR_OVERLAY_READ", "The ranking cards couldn't be prepared. Try again.", null)
          return@AsyncFunction
        }
        frames.add(Pair(bitmap, (maxOf(0.0, starts[index]) * 1_000_000).toLong()))
      }
      export(context, Uri.parse(videoUri), TimedBitmapOverlay(frames.sortedBy { it.second }), promise)
    }
  }

  private fun readOverlay(uri: String): Bitmap? {
    val path = if (uri.startsWith("/")) uri else Uri.parse(uri).path
    return path?.let { BitmapFactory.decodeFile(it) }
  }

  private fun pruneStaleOutputs(cacheDir: File, keep: File) {
    val cutoff = System.currentTimeMillis() - STALE_OUTPUT_AGE_MS
    cacheDir.listFiles { file ->
      file.isFile &&
        file != keep &&
        file.name.startsWith(OUTPUT_PREFIX) &&
        file.name.endsWith(".mp4") &&
        file.lastModified() < cutoff
    }?.forEach { it.delete() }
  }

  private fun cancelActive(code: String, message: String) {
    val transformer = activeTransformer
    val overlay = activeOverlay
    val output = activeOutput
    val promise = activePromise
    activeTransformer = null
    activeOverlay = null
    activeOutput = null
    activePromise = null
    try {
      transformer?.cancel()
    } catch (_: Exception) {
    }
    output?.delete()
    overlay?.recycleAll()
    promise?.reject(code, message, null)
  }

  private fun export(context: Context, video: Uri, overlay: TimedBitmapOverlay, promise: Promise) {
    val output = File(context.cacheDir, "$OUTPUT_PREFIX${System.currentTimeMillis()}.mp4")
    val edited = EditedMediaItem.Builder(MediaItem.fromUri(video))
      .setEffects(Effects(emptyList(), listOf(
        Presentation.createForWidthAndHeight(
          TARGET_WIDTH,
          TARGET_HEIGHT,
          Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP
        ),
        OverlayEffect(ImmutableList.of<TextureOverlay>(overlay)),
      )))
      .build()
    val sequence = EditedMediaItemSequence.withAudioAndVideoFrom(listOf(edited))
    val composition = Composition.Builder(sequence)
      .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
      .build()

    // Transformer must be built and driven from a thread with a Looper.
    mainHandler.post {
      cancelActive("ERR_VIDEO_SUPERSEDED", "A newer video export replaced this one.")
      pruneStaleOutputs(context.cacheDir, output)
      var settled = false
      try {
        lateinit var transformer: Transformer
        transformer = Transformer.Builder(context)
          .setVideoMimeType(MimeTypes.VIDEO_H264)
          .setAudioMimeType(MimeTypes.AUDIO_AAC)
          .addListener(object : Transformer.Listener {
            override fun onCompleted(composition: Composition, exportResult: ExportResult) {
              if (settled) return
              settled = true
              if (activeTransformer === transformer) {
                activeTransformer = null
                activeOverlay = null
                activeOutput = null
                activePromise = null
              }
              overlay.recycleAll()
              promise.resolve(Uri.fromFile(output).toString())
            }

            override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
              if (settled) return
              settled = true
              if (activeTransformer === transformer) {
                activeTransformer = null
                activeOverlay = null
                activeOutput = null
                activePromise = null
              }
              output.delete()
              overlay.recycleAll()
              promise.reject(
                "ERR_VIDEO_EXPORT",
                "This video couldn't be processed. Try a shorter clip or record a new one.",
                exportException
              )
            }
          })
          .build()

        activeTransformer = transformer
        activeOverlay = overlay
        activeOutput = output
        activePromise = promise
        transformer.start(composition, output.absolutePath)
      } catch (error: Exception) {
        if (!settled) {
          settled = true
          activeTransformer = null
          activeOverlay = null
          activeOutput = null
          activePromise = null
          output.delete()
          overlay.recycleAll()
          promise.reject("ERR_VIDEO_EXPORT", "The video couldn't be saved. Try again.", error)
        }
      }
    }
  }
}
