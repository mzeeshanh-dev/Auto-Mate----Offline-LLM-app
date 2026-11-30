package com.automate.app.nativemodules

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Small encrypted store for user-provided secrets (for example a personal search
 * API key). Values are encrypted with AES-256-GCM using a key that lives in the
 * Android Keystore and never leaves it; only ciphertext is written to app-private
 * SharedPreferences (and app backup is disabled in the manifest).
 * Names are allowlisted so JS cannot use this as a general file store.
 */
object SecretStore {
  private const val KEY_ALIAS = "automate_secret_store_v1"
  private const val PREFS = "automate_secrets_v1"
  private const val TRANSFORMATION = "AES/GCM/NoPadding"
  private const val IV_BYTES = 12
  private const val TAG_BITS = 128
  val ALLOWED_NAMES = setOf("brave_api_key", "tavily_api_key")
  /** One entry per Groq key added in the admin panel: groq_key_<id>. */
  private val GROQ_KEY_NAME = Regex("^groq_key_[0-9A-Z]{26}$")
  private const val MAX_VALUE = 512

  private fun key(): SecretKey {
    val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (ks.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }

  private fun requireName(name: String): String {
    if (name !in ALLOWED_NAMES && !GROQ_KEY_NAME.matches(name)) {
      throw IllegalArgumentException("unknown secret name")
    }
    return name
  }

  fun put(context: Context, name: String, value: String) {
    requireName(name)
    require(value.length in 1..MAX_VALUE) { "invalid secret length" }
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, key())
    val ciphertext = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
    val blob = cipher.iv + ciphertext
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(name, Base64.encodeToString(blob, Base64.NO_WRAP))
      .apply()
  }

  /** Returns the secret, or "" when absent or unreadable (an unreadable entry is deleted). */
  fun get(context: Context, name: String): String {
    requireName(name)
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val stored = prefs.getString(name, null) ?: return ""
    return try {
      val blob = Base64.decode(stored, Base64.NO_WRAP)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, blob, 0, IV_BYTES))
      String(cipher.doFinal(blob, IV_BYTES, blob.size - IV_BYTES), Charsets.UTF_8)
    } catch (_: Exception) {
      prefs.edit().remove(name).apply()
      ""
    }
  }

  fun delete(context: Context, name: String) {
    requireName(name)
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(name).apply()
  }
}
