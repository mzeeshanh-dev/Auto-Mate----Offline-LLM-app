package com.automate.app.nativemodules

import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.SecureRandom
import java.util.UUID
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/** Password hashing, secure randomness and the Groq speech-to-text upload. */
object CloudHelpers {
  private const val SAMPLE_RATE = 16_000
  private const val MAX_AUDIO_BYTES = 20 * 1024 * 1024 // Groq free tier accepts up to 25 MB
  private val random = SecureRandom()

  fun pbkdf2(password: String, saltB64: String, iterations: Int): String {
    require(iterations in 10_000..1_000_000) { "invalid iteration count" }
    require(password.length in 1..256) { "invalid password length" }
    val salt = Base64.decode(saltB64, Base64.NO_WRAP)
    require(salt.size in 16..64) { "invalid salt" }
    val spec = PBEKeySpec(password.toCharArray(), salt, iterations, 256)
    try {
      val hash = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
      return Base64.encodeToString(hash, Base64.NO_WRAP)
    } finally {
      spec.clearPassword()
    }
  }

  fun randomBytes(count: Int): String {
    require(count in 1..256) { "invalid count" }
    val bytes = ByteArray(count)
    random.nextBytes(bytes)
    return Base64.encodeToString(bytes, Base64.NO_WRAP)
  }

  private fun wav(pcm: ByteArray): ByteArray {
    val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
    header.put("RIFF".toByteArray()).putInt(36 + pcm.size).put("WAVE".toByteArray())
    header.put("fmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
    header.putInt(SAMPLE_RATE).putInt(SAMPLE_RATE * 2).putShort(2).putShort(16)
    header.put("data".toByteArray()).putInt(pcm.size)
    return header.array() + pcm
  }

  fun groqTranscribe(
    apiKey: String,
    pcm16Base64: String,
    model: String,
    language: String,
    prompt: String,
  ): String {
    require(apiKey.isNotEmpty()) { "missing key" }
    require(Regex("^[a-z0-9._/-]{3,64}$").matches(model)) { "invalid model" }
    require(language.isEmpty() || Regex("^[a-z]{2}$").matches(language)) { "invalid language" }
    val pcm = Base64.decode(pcm16Base64, Base64.NO_WRAP)
    require(pcm.size in 1..MAX_AUDIO_BYTES) { "invalid audio size" }

    val boundary = "----automate" + UUID.randomUUID().toString().replace("-", "")
    val body = ByteArrayOutputStream()
    fun field(name: String, value: String) {
      body.write("--$boundary\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n$value\r\n".toByteArray())
    }
    field("model", model)
    field("response_format", "json")
    field("temperature", "0")
    if (language.isNotEmpty()) field("language", language)
    if (prompt.isNotEmpty()) field("prompt", prompt.take(800))
    body.write(
      ("--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\n" +
        "Content-Type: audio/wav\r\n\r\n").toByteArray(),
    )
    body.write(wav(pcm))
    body.write("\r\n--$boundary--\r\n".toByteArray())

    val conn = URL("https://api.groq.com/openai/v1/audio/transcriptions").openConnection() as HttpURLConnection
    try {
      conn.requestMethod = "POST"
      conn.connectTimeout = 10_000
      conn.readTimeout = 30_000
      conn.doOutput = true
      conn.setRequestProperty("Authorization", "Bearer $apiKey")
      conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
      conn.outputStream.use { it.write(body.toByteArray()) }
      val status = conn.responseCode
      val stream = if (status in 200..299) conn.inputStream else conn.errorStream
      val text = stream?.bufferedReader()?.use { it.readText() }?.take(20_000) ?: ""
      val headers = JSONObject()
      for (name in listOf(
        "retry-after",
        "x-ratelimit-limit-requests",
        "x-ratelimit-remaining-requests",
        "x-ratelimit-reset-requests",
        "x-ratelimit-limit-tokens",
        "x-ratelimit-remaining-tokens",
        "x-ratelimit-reset-tokens",
      )) {
        conn.getHeaderField(name)?.let { headers.put(name, it) }
      }
      return JSONObject().put("status", status).put("body", text).put("headers", headers).toString()
    } finally {
      conn.disconnect()
    }
  }
}
