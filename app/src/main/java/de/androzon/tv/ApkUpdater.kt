package de.androzon.tv

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Обновление APK поверх установленного приложения (без удаления и потери настроек):
 *  1. скачивает .apk с портала во внутренний кэш (cacheDir/updates/);
 *  2. проверяет целостность архива (PK-сигнатура + getPackageArchiveInfo);
 *  3. на Android 8+ проверяет право REQUEST_INSTALL_PACKAGES и при необходимости
 *     открывает системный переключатель для AndrozonTV, а при возврате продолжает
 *     установку без повторного скачивания;
 *  4. запускает стандартный установщик Android через FileProvider.
 */
class ApkUpdater(
    private val activity: Activity,
    private val emit: (state: String, value: String?) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private val busy = AtomicBoolean(false)
    @Volatile private var pendingApk: File? = null

    fun start(rawUrl: String) {
        val url = rawUrl.trim()
        if (!url.startsWith("http://", ignoreCase = true) &&
            !url.startsWith("https://", ignoreCase = true)
        ) {
            emit("error", "bad_url")
            return
        }
        if (!busy.compareAndSet(false, true)) return
        pendingApk = null
        emit("progress", "0")

        Thread({
            try {
                val apkFile = downloadApk(url)
                if (!isValidApk(apkFile)) {
                    apkFile.delete()
                    busy.set(false)
                    emit("error", "bad_apk")
                    return@Thread
                }
                busy.set(false)
                main.post { installApk(apkFile) }
            } catch (e: Throwable) {
                Log.w(TAG, "APK update download failed: ${e.message}")
                busy.set(false)
                emit("error", e.message ?: "network")
            }
        }, "az-apk-updater").start()
    }

    /** Вызывается из MainActivity.onResume после выдачи разрешения «Неизвестные источники». */
    fun resumePendingInstall() {
        val apk = pendingApk ?: return
        if (!apk.isFile) {
            pendingApk = null
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            return
        }
        pendingApk = null
        launchInstaller(apk)
    }

    private fun installApk(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            pendingApk = apkFile
            emit("permission", null)
            try {
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${activity.packageName}")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                activity.startActivity(intent)
                return
            } catch (e: Throwable) {
                try {
                    activity.startActivity(
                        Intent(Settings.ACTION_SECURITY_SETTINGS)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                    return
                } catch (_: Throwable) {
                    /* На прошивках приставок без этого экрана сразу зовём установщик */
                }
            }
        }
        pendingApk = null
        launchInstaller(apkFile)
    }

    private fun launchInstaller(apkFile: File) {
        try {
            val uri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apkFile
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            emit("installing", null)
            activity.startActivity(intent)
        } catch (e: Throwable) {
            Log.w(TAG, "APK installer launch failed: ${e.message}")
            emit("error", e.message ?: "installer")
        }
    }

    private fun downloadApk(startUrl: String): File {
        val dir = File(activity.cacheDir, "updates")
        if (!dir.exists()) dir.mkdirs()
        dir.listFiles()?.forEach { it.delete() }
        val tmpFile = File(dir, "AndrozonTV-update.apk.part")
        val outFile = File(dir, "AndrozonTV-update.apk")

        val conn = openFollowRedirects(startUrl)
        try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IllegalStateException("HTTP $code")
            }
            val total = conn.contentLengthLong
            var readTotal = 0L
            var lastPct = 0

            conn.inputStream.use { input ->
                FileOutputStream(tmpFile).use { output ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        output.write(buf, 0, n)
                        readTotal += n
                        if (total > 0) {
                            val pct = ((readTotal * 100L) / total).toInt().coerceIn(0, 100)
                            if (pct >= lastPct + 3 || pct == 100) {
                                lastPct = pct
                                emit("progress", pct.toString())
                            }
                        }
                    }
                    output.fd.sync()
                }
            }
            if (readTotal < 64 * 1024) {
                tmpFile.delete()
                throw IllegalStateException("too_small")
            }
            if (outFile.exists()) outFile.delete()
            if (!tmpFile.renameTo(outFile)) {
                tmpFile.copyTo(outFile, overwrite = true)
                tmpFile.delete()
            }
            emit("progress", "100")
            return outFile
        } finally {
            conn.disconnect()
        }
    }

    private fun openFollowRedirects(startUrl: String): HttpURLConnection {
        var current = URL(startUrl)
        for (hop in 0..5) {
            val conn = (current.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 45_000
                setRequestProperty("User-Agent", "AndrozonTV/${BuildConfig.WEB_VERSION} (Android)")
                setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*")
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw IllegalStateException("HTTP $code")
                current = URL(current, loc)
                continue
            }
            return conn
        }
        throw IllegalStateException("too_many_redirects")
    }

    private fun isValidApk(file: File): Boolean {
        if (!file.isFile || file.length() < 64 * 1024) return false
        val magic = ByteArray(4)
        val read = try {
            file.inputStream().use { it.read(magic) }
        } catch (_: Throwable) {
            0
        }
        if (read != 4 || magic[0] != 0x50.toByte() || magic[1] != 0x4B.toByte()) return false
        val pm = activity.packageManager
        val info: PackageInfo? = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageArchiveInfo(file.absolutePath, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageArchiveInfo(file.absolutePath, 0)
            }
        } catch (_: Throwable) {
            null
        }
        return info != null && !info.packageName.isNullOrBlank()
    }

    companion object {
        private const val TAG = "AndrozonTV"
    }
}
