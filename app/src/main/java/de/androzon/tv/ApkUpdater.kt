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
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Обновление APK поверх установленного приложения (без удаления и потери настроек):
 *  1. скачивает .apk с портала во внутренний кэш (cacheDir/updates/);
 *  2. проверяет целостность архива (PK-сигнатура + getPackageArchiveInfo);
 *  3. на Android 8+ проверяет право REQUEST_INSTALL_PACKAGES и при необходимости
 *     открывает системный переключатель для AndrozonTV, а при возврате продолжает
 *     установку без повторного скачивания;
 *  4. запускает стандартный установщик Android через FileProvider (с fallback
 *     ACTION_INSTALL_PACKAGE для урезанных прошивок ТВ-приставок).
 */
class ApkUpdater(
    private val activity: Activity,
    private val recorder: FlightRecorder? = null,
    private val emit: (state: String, value: String?) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private val busy = AtomicBoolean(false)
    @Volatile private var pendingApk: File? = null

    private fun logStep(msg: String) {
        recorder?.log("UPDATER", msg)
    }

    fun start(rawUrl: String) {
        val url = rawUrl.trim()
        logStep("start requested url=$url busy=${busy.get()}")
        if (!url.startsWith("http://", ignoreCase = true) &&
            !url.startsWith("https://", ignoreCase = true)
        ) {
            logStep("rejected bad_url=$url")
            emit("error", "bad_url")
            return
        }
        if (!busy.compareAndSet(false, true)) {
            logStep("already downloading, ignoring duplicate click")
            return
        }
        pendingApk = null
        emit("progress", "0")

        Thread({
            try {
                val apkFile = downloadApk(url)
                if (!isValidApk(apkFile)) {
                    logStep("invalid APK archive (len=${apkFile.length()})")
                    apkFile.delete()
                    busy.set(false)
                    emit("error", "bad_apk")
                    return@Thread
                }
                busy.set(false)
                main.post { installApk(apkFile) }
            } catch (e: Throwable) {
                Log.w(TAG, "APK update download failed: ${e.message}")
                logStep("download error: ${e.javaClass.simpleName}: ${e.message}")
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
            logStep("resumePendingInstall: still no canRequestPackageInstalls")
            return
        }
        logStep("resumePendingInstall: permission granted, launching installer")
        pendingApk = null
        launchInstaller(apk)
    }

    private fun installApk(apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            logStep("requesting MANAGE_UNKNOWN_APP_SOURCES permission")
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
                logStep("MANAGE_UNKNOWN_APP_SOURCES unavailable: ${e.message}")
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
            logStep("launching package installer uri=$uri size=${apkFile.length()}")
            emit("installing", null)
            try {
                val intent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                activity.startActivity(intent)
            } catch (e1: Throwable) {
                logStep("ACTION_VIEW installer failed (${e1.message}), trying ACTION_INSTALL_PACKAGE")
                @Suppress("DEPRECATION")
                val fallback = Intent(Intent.ACTION_INSTALL_PACKAGE).apply {
                    data = uri
                    putExtra(Intent.EXTRA_NOT_UNKNOWN_SOURCE, true)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                activity.startActivity(fallback)
            }
        } catch (e: Throwable) {
            Log.w(TAG, "APK installer launch failed: ${e.message}")
            logStep("installer launch failed: ${e.javaClass.simpleName}: ${e.message}")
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
            val total = conn.contentLengthLong
            logStep("HTTP $code contentLength=$total contentType=${conn.contentType} finalUrl=${conn.url}")
            if (code !in 200..299) {
                throw IllegalStateException("HTTP $code")
            }
            var readTotal = 0L
            var lastPct = 0
            var lastMbMark = 0L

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
                        } else if (readTotal - lastMbMark >= 512 * 1024L) {
                            lastMbMark = readTotal
                            val mb = String.format(Locale.US, "%.1f", readTotal / 1048576.0)
                            emit("progress_mb", mb)
                        }
                    }
                    output.fd.sync()
                }
            }
            logStep("download finished bytes=$readTotal")
            if (readTotal < 64 * 1024) {
                tmpFile.delete()
                throw IllegalStateException("too_small (${readTotal}B)")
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
                // просим сервер не сжимать бинарный APK в gzip, чтобы сохранить Content-Length
                setRequestProperty("Accept-Encoding", "identity")
            }
            val code = conn.responseCode
            if (code in 300..399) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw IllegalStateException("HTTP $code")
                current = URL(current, loc)
                logStep("redirect #$hop -> $current")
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
        } catch (e: Throwable) {
            logStep("getPackageArchiveInfo error: ${e.message}")
            null
        }
        if (info != null) {
            logStep("archive verified pkg=${info.packageName} ver=${info.versionName}")
        }
        return info != null && !info.packageName.isNullOrBlank()
    }

    companion object {
        private const val TAG = "AndrozonTV"
    }
}
