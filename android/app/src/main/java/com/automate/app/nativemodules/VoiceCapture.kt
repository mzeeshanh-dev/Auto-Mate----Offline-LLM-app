package com.automate.app.nativemodules

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.util.Base64
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.sqrt

/**
 * Microphone capture for on-device speech recognition.
 *
 * - Source VOICE_RECOGNITION: the platform's ASR-tuned input path (no extra
 *   processing that would distort speech for a recogniser).
 * - Platform effects attached when the device provides them: NoiseSuppressor
 *   (background noise), AutomaticGainControl (quiet/loud speakers) and
 *   AcousticEchoCanceler (removes our own text-to-speech from the mic signal in
 *   hands-free mode). Which ones are active is reported back to JS.
 * - 16 kHz mono PCM16, delivered in 100 ms chunks with their RMS level. Audio is
 *   never written to disk and never leaves the process.
 */
class VoiceCapture(
  private val context: Context,
  private val onChunk: (base64Pcm16: String, rms: Double, seq: Int) -> Unit,
  private val onError: (code: String, message: String) -> Unit,
) {
  private val running = AtomicBoolean(false)
  private var recorder: AudioRecord? = null
  private var thread: Thread? = null
  private var ns: NoiseSuppressor? = null
  private var agc: AutomaticGainControl? = null
  private var aec: AcousticEchoCanceler? = null

  val isRunning: Boolean get() = running.get()

  @SuppressLint("MissingPermission") // checked explicitly below
  @Synchronized
  fun start(sampleRate: Int): JSONObject {
    if (running.get()) throw IllegalStateException("ALREADY_RECORDING")
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      throw SecurityException("PERMISSION_DENIED")
    }
    require(sampleRate in 8000..48000) { "invalid sample rate" }
    val minBuf = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (minBuf <= 0) throw IllegalStateException("AUDIO_UNSUPPORTED")
    val chunkSamples = sampleRate / 10
    val rec = AudioRecord(
      MediaRecorder.AudioSource.VOICE_RECOGNITION,
      sampleRate,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT,
      maxOf(minBuf * 2, chunkSamples * 2 * 4),
    )
    if (rec.state != AudioRecord.STATE_INITIALIZED) {
      rec.release()
      throw IllegalStateException("MIC_UNAVAILABLE")
    }
    val session = rec.audioSessionId
    ns = if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(session)?.apply { enabled = true } else null
    agc = if (AutomaticGainControl.isAvailable()) AutomaticGainControl.create(session)?.apply { enabled = true } else null
    aec = if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(session)?.apply { enabled = true } else null

    recorder = rec
    running.set(true)
    try {
      rec.startRecording()
    } catch (e: Exception) {
      running.set(false)
      releaseAll()
      throw IllegalStateException("MIC_UNAVAILABLE")
    }
    thread = Thread({ loop(rec, chunkSamples) }, "automate-mic").apply {
      priority = Thread.MAX_PRIORITY
      start()
    }
    return JSONObject()
      .put("sampleRate", sampleRate)
      .put("noiseSuppressor", ns?.enabled == true)
      .put("gainControl", agc?.enabled == true)
      .put("echoCanceler", aec?.enabled == true)
  }

  private fun loop(rec: AudioRecord, chunkSamples: Int) {
    val shorts = ShortArray(chunkSamples)
    val bytes = ByteBuffer.allocate(chunkSamples * 2).order(ByteOrder.LITTLE_ENDIAN)
    var seq = 0
    while (running.get()) {
      var filled = 0
      while (filled < chunkSamples && running.get()) {
        val n = rec.read(shorts, filled, chunkSamples - filled)
        if (n < 0) {
          running.set(false)
          onError("MIC_READ_FAILED", "AudioRecord.read returned $n")
          return
        }
        filled += n
      }
      if (filled == 0) continue
      var sum = 0.0
      bytes.clear()
      for (i in 0 until filled) {
        val v = shorts[i]
        sum += (v * v).toDouble()
        bytes.putShort(v)
      }
      val rms = sqrt(sum / filled) / 32768.0
      val encoded = Base64.encodeToString(bytes.array(), 0, filled * 2, Base64.NO_WRAP)
      onChunk(encoded, rms, seq++)
    }
  }

  @Synchronized
  fun stop() {
    if (!running.getAndSet(false) && recorder == null) return
    thread?.join(500)
    thread = null
    releaseAll()
  }

  private fun releaseAll() {
    try { recorder?.stop() } catch (_: Exception) {}
    recorder?.release()
    recorder = null
    ns?.release(); ns = null
    agc?.release(); agc = null
    aec?.release(); aec = null
  }
}
