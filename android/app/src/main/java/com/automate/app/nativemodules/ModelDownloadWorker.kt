package com.automate.app.nativemodules

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.StatFs
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest

data class DownloadFileSpec(val fileName: String, val url: String, val sizeBytes: Long, val sha256: String)

data class DownloadRequest(
  val key: String,
  val modelId: String,
  val version: String,
  val displayName: String,
  val unmeteredOnly: Boolean,
  val files: List<DownloadFileSpec>,
) {
  val totalBytes: Long get() = files.sumOf { it.sizeBytes }

  companion object {
    private val SHA = Regex("^[0-9a-f]{64}$")
    private const val MAX_FILE_BYTES = 8L * 1024 * 1024 * 1024

    fun parse(json: String): DownloadRequest {
      val o = JSONObject(json)
      val arr = o.getJSONArray("files")
      if (arr.length() !in 1..8) throw IllegalArgumentException("INVALID_MANIFEST: file count")
      val files = (0 until arr.length()).map { i ->
        val f = arr.getJSONObject(i)
        val spec = DownloadFileSpec(
          PathGuard.requireSafeFileName(f.getString("fileName")),
          f.getString("url"),
          f.getLong("sizeBytes"),
          f.getString("sha256"),
        )
        if (spec.sizeBytes <= 0 || spec.sizeBytes > MAX_FILE_BYTES) throw IllegalArgumentException("INVALID_MANIFEST: size")
        if (!SHA.matches(spec.sha256)) throw IllegalArgumentException("INVALID_MANIFEST: sha256")
        SecureHttp.validate(java.net.URL(spec.url))
        spec
      }
      if (files.map { it.fileName }.toSet().size != files.size) throw IllegalArgumentException("INVALID_MANIFEST: duplicate files")
      val modelId = PathGuard.requireSafeId(o.getString("modelId"))
      val version = PathGuard.requireSafeId(o.getString("version"))
      return DownloadRequest(
        key = keyFor(modelId, version),
        modelId = modelId,
        version = version,
        displayName = o.optString("displayName", modelId).take(80),
        unmeteredOnly = o.optBoolean("unmeteredOnly", false),
        files = files,
      )
    }

    fun keyFor(modelId: String, version: String) = "model-$modelId-$version"
  }
}

/**
 * Long-running background download of one model (all of its files).
 * Survives Activity death; runs as a dataSync foreground service when allowed.
 *
 * Integrity: SHA-256 is computed while streaming (and over any resumed prefix);
 * nothing is moved into the install directory unless every file matches its
 * expected size and hash. Installation is an atomic directory rename.
 */
class ModelDownloadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

  companion object {
    const val KEY_REQUEST = "request"
    const val CHANNEL_ID = "model_downloads"
    const val P_PHASE = "phase"
    const val P_DONE = "bytesDone"
    const val P_TOTAL = "bytesTotal"
    const val O_ERROR = "errorCode"
    const val O_MESSAGE = "errorMessage"
    private const val BUFFER = 256 * 1024
    private const val RESERVE_BYTES = 300L * 1024 * 1024
    private const val MAX_ATTEMPTS = 6
  }

  private var lastProgressAt = 0L

  override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
    val request = try {
      DownloadRequest.parse(inputData.getString(KEY_REQUEST) ?: "")
    } catch (e: Exception) {
      return@withContext fail("INVALID_MANIFEST", e.message ?: "invalid request")
    }

    tryForeground(request, 0, request.totalBytes)

    try {
      val tmp = PathGuard.tempDir(applicationContext, request.modelId, request.version)
      tmp.mkdirs()
      ensureStorage(request, tmp)

      var completedBytes = 0L
      val digests = HashMap<String, String>()
      for (file in request.files) {
        val part = File(tmp, "${file.fileName}.part")
        val digest = downloadFile(request, file, part, completedBytes)
        if (isStopped) return@withContext Result.failure(workDataOf(O_ERROR to "STOPPED"))
        digests[file.fileName] = digest
        completedBytes += file.sizeBytes
      }

      report("VERIFYING", request.totalBytes, request.totalBytes, force = true)
      for (file in request.files) {
        val part = File(tmp, "${file.fileName}.part")
        if (part.length() != file.sizeBytes) {
          part.delete()
          return@withContext fail("SIZE_MISMATCH", "Size mismatch for ${file.fileName}")
        }
        if (digests[file.fileName] != file.sha256) {
          part.delete()
          return@withContext fail("CHECKSUM_MISMATCH", "SHA-256 mismatch for ${file.fileName}")
        }
      }

      report("INSTALLING", request.totalBytes, request.totalBytes, force = true)
      install(request, tmp)
      report("READY", request.totalBytes, request.totalBytes, force = true)
      Result.success(workDataOf(P_PHASE to "READY", P_DONE to request.totalBytes, P_TOTAL to request.totalBytes))
    } catch (e: DownloadFailure) {
      if (e.retryable && runAttemptCount < MAX_ATTEMPTS && !isStopped) Result.retry() else fail(e.code, e.message ?: e.code)
    } catch (e: SecurityException) {
      fail("UNSAFE_PATH", e.message ?: "unsafe path")
    } catch (e: IOException) {
      if (runAttemptCount < MAX_ATTEMPTS && !isStopped) Result.retry() else fail("NETWORK", e.message ?: "network error")
    }
  }

  private fun fail(code: String, message: String): Result =
    Result.failure(workDataOf(O_ERROR to code, O_MESSAGE to message.take(200)))

  private fun ensureStorage(request: DownloadRequest, tmp: File) {
    val already = request.files.sumOf { File(tmp, "${it.fileName}.part").let { p -> if (p.exists()) p.length() else 0L } }
    val remaining = request.totalBytes - already
    val free = StatFs(applicationContext.filesDir.path).availableBytes
    if (free < remaining + RESERVE_BYTES) {
      throw DownloadFailure("INSUFFICIENT_STORAGE", "Not enough free storage", false)
    }
  }

  /** Downloads (or resumes) one file and returns its SHA-256 hex. */
  private suspend fun downloadFile(request: DownloadRequest, file: DownloadFileSpec, part: File, before: Long): String {
    val digest = MessageDigest.getInstance("SHA-256")
    var have = if (part.exists()) part.length() else 0L
    if (have > file.sizeBytes) {
      part.delete()
      have = 0L
    }
    if (have == file.sizeBytes) {
      hashInto(digest, part)
      return hex(digest.digest())
    }
    if (have > 0) hashInto(digest, part)

    val conn = SecureHttp.open(file.url, have)
    try {
      val code = conn.responseCode
      val append: Boolean
      when (code) {
        206 -> append = true
        200 -> {
          // Server ignored Range: restart this file from zero.
          append = false
          digest.reset()
          have = 0L
        }
        416 -> throw DownloadFailure("RANGE_NOT_SATISFIABLE", "Resume failed", true).also { part.delete() }
        else -> throw SecureHttp.statusFailure(code)
      }
      val declared = conn.contentLengthLong
      if (declared > 0 && have + declared > file.sizeBytes) {
        throw DownloadFailure("SIZE_MISMATCH", "Server reports a larger file than expected", false)
      }
      conn.inputStream.use { input ->
        FileOutputStream(part, append).use { out ->
          val buf = ByteArray(BUFFER)
          while (true) {
            if (isStopped) return hex(digest.digest())
            val n = input.read(buf)
            if (n < 0) break
            have += n
            if (have > file.sizeBytes) {
              throw DownloadFailure("SIZE_MISMATCH", "Received more data than expected", false)
            }
            out.write(buf, 0, n)
            digest.update(buf, 0, n)
            report("DOWNLOADING", before + have, request.totalBytes)
          }
          out.fd.sync()
        }
      }
      if (have != file.sizeBytes) {
        throw DownloadFailure("INCOMPLETE", "Connection closed early", true)
      }
      return hex(digest.digest())
    } finally {
      conn.disconnect()
    }
  }

  private fun hashInto(digest: MessageDigest, file: File) {
    FileInputStream(file).use { input ->
      val buf = ByteArray(BUFFER)
      while (true) {
        val n = input.read(buf)
        if (n < 0) break
        digest.update(buf, 0, n)
      }
    }
  }

  private fun install(request: DownloadRequest, tmp: File) {
    val staging = File(tmp.parentFile, "${request.version}.staging")
    staging.deleteRecursively()
    staging.mkdirs()
    for (file in request.files) {
      val part = File(tmp, "${file.fileName}.part")
      if (!part.renameTo(File(staging, file.fileName))) throw IOException("rename failed")
    }
    val marker = JSONObject()
      .put("modelId", request.modelId)
      .put("version", request.version)
      .put("installedAt", System.currentTimeMillis())
      .put("files", org.json.JSONArray(request.files.map {
        JSONObject().put("fileName", it.fileName).put("sizeBytes", it.sizeBytes).put("sha256", it.sha256)
      }))
    File(staging, ".installed.json").writeText(marker.toString())

    val dest = PathGuard.installDir(applicationContext, request.modelId, request.version)
    dest.parentFile?.mkdirs()
    if (dest.exists()) dest.deleteRecursively()
    if (!staging.renameTo(dest)) throw IOException("install move failed")
    tmp.deleteRecursively()
  }

  private suspend fun report(phase: String, done: Long, total: Long, force: Boolean = false) {
    val now = System.currentTimeMillis()
    if (!force && now - lastProgressAt < 500) return
    lastProgressAt = now
    setProgress(workDataOf(P_PHASE to phase, P_DONE to done, P_TOTAL to total))
  }

  private suspend fun tryForeground(request: DownloadRequest, done: Long, total: Long) {
    try {
      setForeground(foregroundInfo(request, done, total))
    } catch (e: Exception) {
      // Android 12+ may refuse to start a foreground service from the background.
      // The job still runs (and resumes with HTTP Range if it is stopped).
    }
  }

  private fun foregroundInfo(request: DownloadRequest, done: Long, total: Long): ForegroundInfo {
    val nm = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(CHANNEL_ID) == null) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Model downloads", NotificationManager.IMPORTANCE_LOW))
    }
    val pct = if (total > 0) ((done * 100) / total).toInt() else 0
    val notification = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setContentTitle("Downloading ${request.displayName}")
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setProgress(100, pct, total <= 0)
      .build()
    val id = request.key.hashCode()
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ForegroundInfo(id, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      ForegroundInfo(id, notification)
    }
  }

  private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it) }
}
