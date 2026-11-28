package com.automate.app.nativemodules

import android.content.Context
import java.io.File

/**
 * All model file paths are derived here from validated identifiers, then
 * canonicalised and checked to stay inside the app-private models root.
 * This is defence-in-depth: the JS manifest is validated too.
 */
object PathGuard {
  private val SAFE_ID = Regex("^[a-z0-9][a-z0-9._-]{0,63}$")
  private val SAFE_FILE = Regex("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
  private val ALLOWED_EXT = listOf(".pte", ".json")

  fun modelsRoot(context: Context): File = File(context.filesDir, "models").apply { mkdirs() }

  fun tempRoot(context: Context): File = File(modelsRoot(context), ".tmp").apply { mkdirs() }

  fun requireSafeId(value: String): String {
    if (!SAFE_ID.matches(value) || value.contains("..")) {
      throw SecurityException("UNSAFE_PATH: invalid identifier")
    }
    return value
  }

  fun requireSafeFileName(value: String): String {
    if (!SAFE_FILE.matches(value) || value.contains("..") || ALLOWED_EXT.none { value.endsWith(it) }) {
      throw SecurityException("UNSAFE_PATH: invalid file name")
    }
    return value
  }

  private fun requireInside(root: File, candidate: File): File {
    val rootPath = root.canonicalPath + File.separator
    val path = candidate.canonicalPath
    if (!path.startsWith(rootPath)) {
      throw SecurityException("UNSAFE_PATH: path escapes models root")
    }
    return candidate
  }

  fun installDir(context: Context, modelId: String, version: String): File {
    val root = modelsRoot(context)
    return requireInside(root, File(File(root, requireSafeId(modelId)), requireSafeId(version)))
  }

  fun tempDir(context: Context, modelId: String, version: String): File {
    val root = tempRoot(context)
    return requireInside(root, File(File(root, requireSafeId(modelId)), requireSafeId(version)))
  }

  fun installedFile(context: Context, modelId: String, version: String, fileName: String): File {
    val dir = installDir(context, modelId, version)
    return requireInside(dir, File(dir, requireSafeFileName(fileName)))
  }
}
