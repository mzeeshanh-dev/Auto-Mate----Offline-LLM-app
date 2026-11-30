package com.automate.app.nativemodules

import android.app.ActivityManager
import android.content.ComponentCallbacks2
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.os.BatteryManager
import android.os.Build
import android.os.Debug
import android.os.PowerManager
import android.os.StatFs
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.workDataOf
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AutoMateNativeModule(private val ctx: ReactApplicationContext) : NativeAutoMateSpec(ctx) {

  companion object {
    const val NAME = "AutoMateNative"
    const val MEMORY_EVENT = "AutoMateMemoryPressure"
    const val AUDIO_EVENT = "AutoMateAudio"
    const val AUDIO_ERROR_EVENT = "AutoMateAudioError"
    const val TTS_EVENT = "AutoMateTts"
  }

  private val voiceCapture = VoiceCapture(
    ctx,
    onChunk = { data, rms, seq ->
      emit(AUDIO_EVENT, Arguments.createMap().apply {
        putString("data", data)
        putDouble("level", rms)
        putInt("seq", seq)
      })
    },
    onError = { code, message ->
      emit(AUDIO_ERROR_EVENT, Arguments.createMap().apply {
        putString("code", code)
        putString("message", message)
      })
    },
  )

  private val speech = SpeechSynth(ctx) { id, event ->
    emit(TTS_EVENT, Arguments.createMap().apply {
      putString("id", id)
      putString("event", event)
    })
  }

  /** TTS calls get their own thread so a slow engine bind never delays downloads or audio. */
  private val ttsThread = Executors.newSingleThreadExecutor()

  private val io = Executors.newSingleThreadExecutor()

  private val memoryCallbacks = object : ComponentCallbacks2 {
    override fun onTrimMemory(level: Int) {
      // Only react to levels where the system is actually short of memory.
      if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) emitMemoryPressure(level)
    }
    override fun onConfigurationChanged(newConfig: Configuration) {}
    @Deprecated("Deprecated in Java")
    override fun onLowMemory() = emitMemoryPressure(80)
  }

  init {
    ctx.applicationContext.registerComponentCallbacks(memoryCallbacks)
  }

  override fun getName() = NAME

  override fun invalidate() {
    ctx.applicationContext.unregisterComponentCallbacks(memoryCallbacks)
    voiceCapture.stop()
    speech.shutdown()
    ttsThread.shutdown()
    io.shutdown()
    super.invalidate()
  }

  private fun emitMemoryPressure(level: Int) {
    emit(MEMORY_EVENT, Arguments.createMap().apply { putInt("level", level) })
  }

  private fun emit(event: String, params: com.facebook.react.bridge.WritableMap) {
    if (!ctx.hasActiveReactInstance()) return
    ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(event, params)
  }

  private fun runAsync(promise: Promise, block: () -> Any?) {
    io.execute {
      try {
        val result = block()
        promise.resolve(if (result is Unit) null else result)
      } catch (e: SecurityException) {
        promise.reject(if (e.message == "PERMISSION_DENIED") "PERMISSION_DENIED" else "UNSAFE_PATH", e.message, e)
      } catch (e: IllegalStateException) {
        promise.reject(e.message ?: "NATIVE_ERROR", e.message, e)
      } catch (e: IllegalArgumentException) {
        promise.reject("INVALID_ARGUMENT", e.message, e)
      } catch (e: Exception) {
        promise.reject("NATIVE_ERROR", e.message, e)
      }
    }
  }

  // ---- Device information -------------------------------------------------

  private fun memoryInfo(): ActivityManager.MemoryInfo {
    val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    return ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
  }

  private fun isEmulator(): Boolean {
    val fp = Build.FINGERPRINT.lowercase()
    val hw = Build.HARDWARE.lowercase()
    return fp.contains("generic") || fp.contains("emulator") || hw.contains("goldfish") || hw.contains("ranchu") ||
      Build.MODEL.contains("sdk_gphone", ignoreCase = true)
  }

  private fun thermalStatus(): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return -1
    val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
    return pm.currentThermalStatus
  }

  private fun battery(): Pair<Int, Boolean> {
    val intent: Intent? = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val level = intent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
    val scale = intent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
    val status = intent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
    val pct = if (level >= 0 && scale > 0) (level * 100) / scale else -1
    val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
    return pct to charging
  }

  override fun getDeviceInfo(promise: Promise) = runAsync(promise) {
    val mem = memoryInfo()
    val (batteryPct, charging) = battery()
    JSONObject()
      .put("totalRamBytes", mem.totalMem)
      .put("availRamBytes", mem.availMem)
      .put("lowMemory", mem.lowMemory)
      .put("lowMemThresholdBytes", mem.threshold)
      .put("appPssBytes", Debug.getPss() * 1024L)
      .put("apiLevel", Build.VERSION.SDK_INT)
      .put("release", Build.VERSION.RELEASE ?: "")
      .put("abis", JSONArray(Build.SUPPORTED_ABIS.toList()))
      .put("freeStorageBytes", StatFs(ctx.filesDir.path).availableBytes)
      .put("manufacturer", Build.MANUFACTURER ?: "")
      .put("model", Build.MODEL ?: "")
      .put("socModel", if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) Build.SOC_MODEL else "")
      .put("cpuCores", Runtime.getRuntime().availableProcessors())
      .put("isEmulator", isEmulator())
      .put("thermalStatus", thermalStatus())
      .put("batteryPct", batteryPct)
      .put("charging", charging)
      .toString()
  }

  override fun getRuntimeMetrics(promise: Promise) = runAsync(promise) {
    // Debug.getPss(): this process's PSS in kB, read directly (not rate limited on API 29+).
    val pss = Debug.getPss()
    val mem = memoryInfo()
    val (batteryPct, charging) = battery()
    JSONObject()
      .put("pssKb", pss)
      .put("nativeHeapBytes", Debug.getNativeHeapAllocatedSize())
      .put("availRamBytes", mem.availMem)
      .put("lowMemory", mem.lowMemory)
      .put("thermalStatus", thermalStatus())
      .put("batteryPct", batteryPct)
      .put("charging", charging)
      .put("timestamp", System.currentTimeMillis())
      .toString()
  }

  override fun getModelsRoot(promise: Promise) = runAsync(promise) { PathGuard.modelsRoot(ctx).absolutePath }

  // ---- Downloads ------------------------------------------------------------

  override fun enqueueDownload(requestJson: String, promise: Promise) = runAsync(promise) {
    val request = DownloadRequest.parse(requestJson)
    val constraints = Constraints.Builder()
      .setRequiredNetworkType(if (request.unmeteredOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
      .build()
    val work = OneTimeWorkRequestBuilder<ModelDownloadWorker>()
      .setInputData(workDataOf(ModelDownloadWorker.KEY_REQUEST to requestJson))
      .setConstraints(constraints)
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
      .addTag("model-download")
      .build()
    // KEEP: a running/enqueued job with the same key is never duplicated.
    WorkManager.getInstance(ctx).enqueueUniqueWork(request.key, ExistingWorkPolicy.KEEP, work).result.get()
    Unit
  }

  override fun pauseDownload(key: String, promise: Promise) = runAsync(promise) {
    requireKey(key)
    WorkManager.getInstance(ctx).cancelUniqueWork(key).result.get()
    Unit
  }

  override fun cancelDownload(key: String, promise: Promise) = runAsync(promise) {
    val (modelId, version) = requireKey(key)
    WorkManager.getInstance(ctx).cancelUniqueWork(key).result.get()
    PathGuard.tempDir(ctx, modelId, version).deleteRecursively()
    File(PathGuard.tempDir(ctx, modelId, version).parentFile, "$version.staging").deleteRecursively()
    Unit
  }

  override fun getDownloadStatus(key: String, promise: Promise) = runAsync(promise) {
    val (modelId, version) = requireKey(key)
    val infos = WorkManager.getInstance(ctx).getWorkInfosForUniqueWork(key).get()
    val info = infos.lastOrNull()
    val tmp = PathGuard.tempDir(ctx, modelId, version)
    val partial = tmp.listFiles()?.filter { it.name.endsWith(".part") }?.sumOf { it.length() } ?: 0L
    val out = JSONObject().put("partialBytes", partial)
    if (info == null) {
      out.put("workState", "NONE")
    } else {
      out.put("workState", info.state.name)
      out.put("runAttemptCount", info.runAttemptCount)
      val data = if (info.state == WorkInfo.State.RUNNING) info.progress else info.outputData
      out.put("phase", data.getString(ModelDownloadWorker.P_PHASE) ?: "")
      out.put("bytesDone", data.getLong(ModelDownloadWorker.P_DONE, -1))
      out.put("bytesTotal", data.getLong(ModelDownloadWorker.P_TOTAL, -1))
      out.put("errorCode", info.outputData.getString(ModelDownloadWorker.O_ERROR) ?: "")
      out.put("errorMessage", info.outputData.getString(ModelDownloadWorker.O_MESSAGE) ?: "")
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && info.state == WorkInfo.State.ENQUEUED) {
        out.put("stopReason", info.stopReason)
      }
    }
    out.toString()
  }

  private fun requireKey(key: String): Pair<String, String> {
    val m = Regex("^model-([a-z0-9][a-z0-9._-]{0,63})-(rne-v[0-9.]+|[a-z0-9][a-z0-9._]{0,63})$").find(key)
      ?: throw IllegalArgumentException("invalid download key")
    return PathGuard.requireSafeId(m.groupValues[1]) to PathGuard.requireSafeId(m.groupValues[2])
  }

  // ---- Installed models ----------------------------------------------------

  override fun readInstallMarker(modelId: String, version: String, promise: Promise) = runAsync(promise) {
    val marker = File(PathGuard.installDir(ctx, modelId, version), ".installed.json")
    if (!marker.isFile || marker.length() > 64 * 1024) return@runAsync ""
    val json = JSONObject(marker.readText())
    // Attach actual on-disk sizes so JS can detect truncation/tampering cheaply.
    val files = json.getJSONArray("files")
    for (i in 0 until files.length()) {
      val f = files.getJSONObject(i)
      val file = PathGuard.installedFile(ctx, modelId, version, f.getString("fileName"))
      f.put("actualSizeBytes", if (file.isFile) file.length() else -1L)
      f.put("absolutePath", file.absolutePath)
    }
    json.toString()
  }

  override fun sha256File(modelId: String, version: String, fileName: String, promise: Promise) = runAsync(promise) {
    val file = PathGuard.installedFile(ctx, modelId, version, fileName)
    val digest = MessageDigest.getInstance("SHA-256")
    FileInputStream(file).use { input ->
      val buf = ByteArray(256 * 1024)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        digest.update(buf, 0, n)
      }
    }
    digest.digest().joinToString("") { "%02x".format(it) }
  }

  override fun deleteModel(modelId: String, version: String, promise: Promise) = runAsync(promise) {
    val key = DownloadRequest.keyFor(PathGuard.requireSafeId(modelId), PathGuard.requireSafeId(version))
    WorkManager.getInstance(ctx).cancelUniqueWork(key).result.get()
    val install = PathGuard.installDir(ctx, modelId, version)
    val tmp = PathGuard.tempDir(ctx, modelId, version)
    val staging = File(tmp.parentFile, "$version.staging")
    val targets = listOf(install, tmp, staging)
    val before = targets.sumOf { sizeOf(it) }
    for (dir in targets) dir.deleteRecursively()
    // Remove now-empty parent folders so nothing of the model is left behind.
    for (parent in listOf(install.parentFile, tmp.parentFile)) {
      if (parent != null && parent.isDirectory && parent.listFiles()?.isEmpty() == true) parent.delete()
    }
    val left = targets.filter { it.exists() }
    if (left.isNotEmpty()) throw IllegalStateException("DELETE_INCOMPLETE")
    before.toDouble()
  }

  override fun getModelStorageBytes(promise: Promise) = runAsync(promise) {
    sizeOf(PathGuard.modelsRoot(ctx)).toDouble()
  }

  private fun sizeOf(f: File): Long =
    if (!f.exists()) 0L else if (f.isFile) f.length() else f.walkBottomUp().filter { it.isFile }.sumOf { it.length() }

  // ---- Voice: microphone capture and text-to-speech --------------------------

  override fun startAudioCapture(sampleRate: Double, promise: Promise) = runAsync(promise) {
    voiceCapture.start(sampleRate.toInt()).toString()
  }

  override fun stopAudioCapture(promise: Promise) = runAsync(promise) {
    voiceCapture.stop()
    Unit
  }

  private fun runTts(promise: Promise, block: () -> Any?) {
    ttsThread.execute {
      try {
        val result = block()
        promise.resolve(if (result is Unit) null else result)
      } catch (e: Exception) {
        promise.reject("TTS_FAILED", e.message, e)
      }
    }
  }

  override fun ttsInfo(promise: Promise) = runTts(promise) { speech.info().toString() }

  override fun ttsSpeak(
    text: String,
    languageTag: String,
    rate: Double,
    utteranceId: String,
    flush: Boolean,
    gender: String,
    promise: Promise,
  ) = runTts(promise) {
    require(gender == "male" || gender == "female") { "invalid gender" }
    require(languageTag.matches(Regex("^[a-z]{2,3}(-[A-Z]{2})?$"))) { "invalid language tag" }
    require(utteranceId.length in 1..64) { "invalid utterance id" }
    speech.speak(text, languageTag, rate.toFloat(), utteranceId, flush, gender)
  }

  override fun ttsStop(promise: Promise) = runTts(promise) {
    speech.stop()
    Unit
  }

  override fun ttsInstallData(promise: Promise) = runTts(promise) {
    val intents = listOf(
      Intent(android.speech.tts.TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA),
      Intent("com.android.settings.TTS_SETTINGS"),
    )
    val target = intents.firstOrNull { it.resolveActivity(ctx.packageManager) != null }
    if (target == null) {
      false
    } else {
      target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      ctx.startActivity(target)
      true
    }
  }

  // ---- Secrets (user-provided keys; Android Keystore) ------------------------

  override fun secretSet(name: String, value: String, promise: Promise) = runAsync(promise) {
    SecretStore.put(ctx, name, value)
    Unit
  }

  override fun secretGet(name: String, promise: Promise) = runAsync(promise) {
    SecretStore.get(ctx, name)
  }

  override fun secretDelete(name: String, promise: Promise) = runAsync(promise) {
    SecretStore.delete(ctx, name)
    Unit
  }

  // ---- Accounts and cloud helpers ------------------------------------------

  /** PBKDF2-HMAC-SHA256 of a password; returns base64. Runs off the UI thread. */
  override fun hashPassword(password: String, saltB64: String, iterations: Double, promise: Promise) =
    runAsync(promise) { CloudHelpers.pbkdf2(password, saltB64, iterations.toInt()) }

  /** Cryptographically secure random bytes, base64. */
  override fun randomBytes(count: Double, promise: Promise) = runAsync(promise) {
    CloudHelpers.randomBytes(count.toInt())
  }

  /**
   * Speech to text through Groq's Whisper endpoint. The API key is read here from
   * the Keystore-backed store by name, so it never passes through JavaScript.
   * Returns JSON {status, body, headers}.
   */
  override fun groqTranscribe(
    secretName: String,
    pcm16Base64: String,
    model: String,
    language: String,
    prompt: String,
    promise: Promise,
  ) = runAsync(promise) {
    CloudHelpers.groqTranscribe(SecretStore.get(ctx, secretName), pcm16Base64, model, language, prompt)
  }

  override fun cleanupOrphans(keepJson: String, promise: Promise) = runAsync(promise) {
    val keep = JSONArray(keepJson)
    val keepSet = HashSet<String>()
    for (i in 0 until keep.length()) {
      val o = keep.getJSONObject(i)
      keepSet.add("${PathGuard.requireSafeId(o.getString("modelId"))}/${PathGuard.requireSafeId(o.getString("version"))}")
    }
    var removed = 0
    for (root in listOf(PathGuard.modelsRoot(ctx), PathGuard.tempRoot(ctx))) {
      root.listFiles()?.forEach { modelDir ->
        if (!modelDir.isDirectory || modelDir.name == ".tmp") return@forEach
        modelDir.listFiles()?.forEach { versionDir ->
          val name = versionDir.name.removeSuffix(".staging")
          val staging = versionDir.name.endsWith(".staging")
          if (staging || !keepSet.contains("${modelDir.name}/$name")) {
            if (versionDir.deleteRecursively()) removed++
          }
        }
        if (modelDir.listFiles()?.isEmpty() == true) modelDir.delete()
      }
    }
    removed.toDouble()
  }
}
