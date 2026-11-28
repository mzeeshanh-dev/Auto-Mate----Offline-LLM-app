package com.automate.app.nativemodules

import java.net.HttpURLConnection
import java.net.URL
import javax.net.ssl.HttpsURLConnection

class DownloadFailure(val code: String, message: String, val retryable: Boolean) : Exception(message)

/**
 * HTTPS-only GET with manual redirect handling. Every hop must be HTTPS and on
 * an allowlisted host; credentials/ports in URLs are rejected.
 */
object SecureHttp {
  private const val MAX_REDIRECTS = 5
  private const val CONNECT_TIMEOUT_MS = 20_000
  private const val READ_TIMEOUT_MS = 60_000

  fun isAllowedHost(host: String): Boolean {
    val h = host.lowercase()
    return h == "huggingface.co" || h.endsWith(".huggingface.co") || h == "hf.co" || h.endsWith(".hf.co")
  }

  fun validate(url: URL) {
    if (url.protocol != "https") throw DownloadFailure("INSECURE_URL", "Only HTTPS downloads are allowed", false)
    if (!isAllowedHost(url.host)) throw DownloadFailure("HOST_NOT_ALLOWED", "Download host is not allowed", false)
    if (url.userInfo != null) throw DownloadFailure("INSECURE_URL", "Credentials in URL are not allowed", false)
    if (url.port != -1 && url.port != 443) throw DownloadFailure("INSECURE_URL", "Non-standard port", false)
  }

  /** Opens a connection, following validated redirects. Caller must disconnect. */
  fun open(start: String, rangeFrom: Long): HttpsURLConnection {
    var url = URL(start)
    var hops = 0
    while (true) {
      validate(url)
      val conn = url.openConnection() as HttpsURLConnection
      conn.instanceFollowRedirects = false
      conn.connectTimeout = CONNECT_TIMEOUT_MS
      conn.readTimeout = READ_TIMEOUT_MS
      conn.setRequestProperty("User-Agent", "AutoMate-Android")
      conn.setRequestProperty("Accept-Encoding", "identity")
      if (rangeFrom > 0) conn.setRequestProperty("Range", "bytes=$rangeFrom-")
      val code = conn.responseCode
      if (code in 300..399) {
        val location = conn.getHeaderField("Location")
        conn.disconnect()
        if (location.isNullOrBlank()) throw DownloadFailure("BAD_REDIRECT", "Redirect without location", true)
        hops++
        if (hops > MAX_REDIRECTS) throw DownloadFailure("TOO_MANY_REDIRECTS", "Too many redirects", false)
        url = URL(url, location)
        continue
      }
      return conn
    }
  }

  fun statusFailure(code: Int): DownloadFailure = when {
    code == HttpURLConnection.HTTP_NOT_FOUND -> DownloadFailure("HTTP_404", "File not found on server", false)
    code == 429 || code >= 500 -> DownloadFailure("HTTP_$code", "Server temporarily unavailable", true)
    else -> DownloadFailure("HTTP_$code", "Unexpected HTTP status $code", false)
  }
}
