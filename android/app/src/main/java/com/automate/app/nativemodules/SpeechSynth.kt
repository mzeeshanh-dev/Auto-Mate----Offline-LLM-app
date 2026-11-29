package com.automate.app.nativemodules

import android.content.Context
import android.media.AudioAttributes
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Log
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

private const val TAG = "AutoMateTts"

/**
 * Text-to-speech through the phone's own TTS engine (Google Speech Services on
 * most devices). Free, and offline for every language whose voice data is
 * installed; voices that need the network are skipped when an offline voice
 * exists for the same language.
 */
class SpeechSynth(
  private val context: Context,
  private val onEvent: (utteranceId: String, event: String) -> Unit,
) {
  private var tts: TextToSpeech? = null
  @Volatile private var ready = false
  private var lastVoiceKey: String? = null

  /** Blocking init (called on the module's IO thread). */
  @Synchronized
  fun ensureReady(): Boolean {
    if (ready && tts != null) return true
    val latch = CountDownLatch(1)
    var status = TextToSpeech.ERROR
    val engine = TextToSpeech(context.applicationContext) { s ->
      status = s
      latch.countDown()
    }
    latch.await(5, TimeUnit.SECONDS)
    if (status != TextToSpeech.SUCCESS) {
      engine.shutdown()
      return false
    }
    engine.setAudioAttributes(
      AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANT)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build(),
    )
    engine.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
      override fun onStart(utteranceId: String) = onEvent(utteranceId, "start")
      override fun onDone(utteranceId: String) = onEvent(utteranceId, "done")
      override fun onStop(utteranceId: String, interrupted: Boolean) = onEvent(utteranceId, "stopped")
      @Deprecated("Deprecated in Java")
      override fun onError(utteranceId: String) = onEvent(utteranceId, "error")
      override fun onError(utteranceId: String, errorCode: Int) = onEvent(utteranceId, "error")
    })
    tts = engine
    ready = true
    return true
  }

  fun info(): JSONObject {
    val ok = ensureReady()
    val out = JSONObject().put("ready", ok)
    val engine = tts ?: return out
    out.put("engine", engine.defaultEngine ?: "")
    val langs = JSONObject()
    for (tag in listOf("en-US", "en-IN", "hi-IN", "ur-PK")) {
      langs.put(tag, availability(engine, Locale.forLanguageTag(tag)))
    }
    out.put("languages", langs)
    val voices = org.json.JSONArray()
    for (tag in listOf("en-US", "en-IN", "hi-IN", "ur-PK")) {
      val locale = Locale.forLanguageTag(tag)
      for (v in installedVoices(engine, locale)) {
        voices.put(
          JSONObject()
            .put("name", v.name)
            .put("locale", tag)
            .put("offline", !v.isNetworkConnectionRequired)
            .put("gender", genderOf(v)),
        )
      }
    }
    out.put("voices", voices)
    Log.i(TAG, "installed voices: " + (0 until voices.length()).joinToString { i -> voices.getJSONObject(i).let { "${it.getString("name")}(${it.getString("gender")})" } })
    return out
  }

  private fun installedVoices(engine: TextToSpeech, locale: Locale): List<Voice> {
    val voices = try { engine.voices } catch (_: Exception) { null } ?: return emptyList()
    return voices.filter {
      it.locale.language == locale.language &&
        (locale.country.isEmpty() || it.locale.country == locale.country) &&
        !it.features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)
    }
  }

  /**
   * Android exposes no gender for voices. Engines that state it in the name
   * ("female"/"male") are used directly; otherwise the documented Google Speech
   * Services voice codes are mapped. Unknown voices are "unknown".
   */
  private fun genderOf(v: Voice): String {
    val name = v.name.lowercase(Locale.ROOT)
    if (name.contains("female") || name.contains("woman")) return "female"
    if (Regex("(^|[^e])male").containsMatchIn(name)) return "male"
    val code = Regex("-x-([a-z]{3})").find(name)?.groupValues?.get(1) ?: return "unknown"
    return when (code) {
      "iob", "iog", "sfg", "tpc", "tpf", "ena", "ahp", "cxx", "hia", "hic" -> "female"
      "iol", "iom", "tpd", "end", "ene", "hid", "hie" -> "male"
      else -> "unknown"
    }
  }

  private fun availability(engine: TextToSpeech, locale: Locale): String =
    when (engine.isLanguageAvailable(locale)) {
      TextToSpeech.LANG_COUNTRY_VAR_AVAILABLE, TextToSpeech.LANG_COUNTRY_AVAILABLE, TextToSpeech.LANG_AVAILABLE -> {
        val offline = bestVoice(engine, locale)?.isNetworkConnectionRequired == false
        if (offline) "offline" else "online"
      }
      TextToSpeech.LANG_MISSING_DATA -> "missing_data"
      else -> "unsupported"
    }

  private fun bestVoice(engine: TextToSpeech, locale: Locale): Voice? {
    val voices = try { engine.voices } catch (_: Exception) { null } ?: return null
    val sameLang = voices.filter {
      it.locale.language == locale.language &&
        (locale.country.isEmpty() || it.locale.country == locale.country) &&
        !it.features.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)
    }
    return sameLang
      .sortedWith(compareBy<Voice>({ it.isNetworkConnectionRequired }, { -it.quality }, { it.latency }))
      .firstOrNull()
  }

  /** Returns "OK" or a reason the language cannot be spoken. */
  fun speak(
    text: String,
    languageTag: String,
    rate: Float,
    utteranceId: String,
    flush: Boolean,
    gender: String = "female",
  ): String {
    if (!ensureReady()) return "TTS_UNAVAILABLE"
    val engine = tts ?: return "TTS_UNAVAILABLE"
    val locale = Locale.forLanguageTag(languageTag)
    when (engine.isLanguageAvailable(locale)) {
      TextToSpeech.LANG_MISSING_DATA -> return "LANG_MISSING_DATA"
      TextToSpeech.LANG_NOT_SUPPORTED -> return "LANG_NOT_SUPPORTED"
    }
    // Prefer a voice of the requested gender (offline first); when the engine has none,
    // keep its best voice and shift the pitch so the two choices still sound distinct.
    val wanted = if (gender == "male") "male" else "female"
    var candidates = installedVoices(engine, locale)
    if (candidates.isEmpty()) {
      // Seen on device: the first request for a language right after the engine starts
      // can return no voices for it. Selecting the language makes the engine load them.
      engine.language = locale
      candidates = installedVoices(engine, locale)
    }
    val matching = candidates
      .filter { genderOf(it) == wanted }
      .sortedWith(compareBy<Voice>({ it.isNetworkConnectionRequired }, { -it.quality }))
      .firstOrNull()
    val voice = matching
      ?: candidates.sortedWith(compareBy<Voice>({ it.isNetworkConnectionRequired }, { -it.quality }, { it.latency })).firstOrNull()
    // Diagnostic only: the voice chosen, never the text being spoken.
    val key = "${voice?.name}|$wanted"
    if (key != lastVoiceKey) {
      lastVoiceKey = key
      Log.i(TAG, "voice=${voice?.name ?: "default"} wanted=$wanted matched=${matching != null} offline=${voice?.isNetworkConnectionRequired == false}")
    }
    if (voice != null) engine.voice = voice else engine.language = locale
    engine.setPitch(if (matching != null) 1.0f else if (wanted == "male") 0.8f else 1.1f)
    engine.setSpeechRate(rate.coerceIn(0.5f, 2f))
    val params = Bundle()
    val result = engine.speak(
      text.take(TextToSpeech.getMaxSpeechInputLength()),
      if (flush) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD,
      params,
      utteranceId,
    )
    return if (result == TextToSpeech.SUCCESS) "OK" else "TTS_FAILED"
  }

  fun stop() {
    tts?.stop()
  }

  fun shutdown() {
    tts?.stop()
    tts?.shutdown()
    tts = null
    ready = false
  }
}
