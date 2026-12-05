package de.androzon.tv

import android.app.Activity
import android.app.ActivityManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Log
import android.webkit.WebView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.BufferedWriter
import java.io.File
import java.io.FileOutputStream
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Полный бортовой самописец (Flight Recorder) для диагностики на реальных устройствах:
 *  • пишет все действия (клавиши, касания, переходы UI, сетевые XHR, события ExoPlayer,
 *    ошибки сегментов HLS, память, жизненный цикл) от первой миллисекунды старта;
 *  • хранит текущий сеанс (session-current.log), предыдущий сеанс до перезапуска
 *    (session-prev.log) и отдельный снимок последнего зависания/сбоя (last-freeze.log),
 *    который НЕ затирается обычными перезапусками;
 *  • сторожевой поток каждые 2 с проверяет отзывчивость главного потока Android и
 *    потока JS в WebView — при подвисании >3 с снимает полный стек потоков и состояние UI;
 *  • по кнопке в Настройках выгружает единый .txt в Загрузки (Downloads), отправляет
 *    копию на портал (/apk/log.php, удобно для ТВ-приставок) и на телефоне открывает
 *    системное меню «Поделиться».
 */
class FlightRecorder(context: Context) {

    private val appContext: Context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val startElapsed: Long = SystemClock.elapsedRealtime()
    private val logDir: File = File(appContext.filesDir, "logs").apply { mkdirs() }
    private val currentFile: File = File(logDir, "session-current.log")
    private val prevFile: File = File(logDir, "session-prev.log")
    private val freezeFile: File = File(logDir, "last-freeze.log")

    private val queue = LinkedBlockingQueue<String>(4096)
    private val writeLock = Any()
    private val exporting = AtomicBoolean(false)
    @Volatile private var running = true

    @Volatile var inForeground: Boolean = true
    @Volatile var pageFinished: Boolean = false
    @Volatile var lastJsHeartbeatElapsed: Long = SystemClock.elapsedRealtime()
    @Volatile var lastJsState: String = "{}"
    @Volatile var playerDiagProvider: (() -> String)? = null

    @Volatile private var pingSentElapsed: Long = 0L
    @Volatile private var pongElapsed: Long = SystemClock.elapsedRealtime()
    private var mainFrozenReported = false
    private var jsFrozenReported = false

    private val timeFmt = SimpleDateFormat("HH:mm:ss.SSS", Locale.US)
    private val fileTsFmt = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US)
    private val fullDateFmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss.SSSZ", Locale.US)

    init {
        rotateSessions()
        installCrashHandler()
        startWriterThread()
        startFreezeWatchdog()
        log(
            "BOOT",
            "=== START AndrozonTV ${BuildConfig.WEB_VERSION} (${BuildConfig.VERSION_CODE}) pid=${Process.myPid()} " +
                "sdk=${Build.VERSION.SDK_INT} device=${Build.MANUFACTURER} ${Build.MODEL} " +
                "abi=${Build.SUPPORTED_ABIS.joinToString(",")} webview=${webViewVersion()} " +
                "mem=${memorySummary()} ==="
        )
    }

    fun log(tag: String, message: String) {
        val line = formatLine(tag, sanitize(message))
        if (!queue.offer(line)) {
            queue.poll()
            queue.offer(line)
        }
    }

    fun onJsHeartbeat(stateJson: String) {
        lastJsHeartbeatElapsed = SystemClock.elapsedRealtime()
        if (stateJson.isNotBlank()) {
            lastJsState = sanitize(stateJson.take(1200))
        }
    }

    fun close() {
        running = false
    }

    fun hasLastFreeze(): Boolean = freezeFile.isFile && freezeFile.length() > 0L

    /* ---------------- выгрузка лога ---------------- */

    fun export(
        activity: Activity,
        portalUrl: String,
        deviceId: String,
        isTv: Boolean,
        emit: (status: String, message: String) -> Unit
    ) {
        if (!exporting.compareAndSet(false, true)) return
        log("DIAG", "User requested log export (isTv=$isTv, device=$deviceId)")
        emit("progress", "")

        Thread({
            try {
                // даём очереди записи сбросить последние строки на диск
                Thread.sleep(120)
                val ts = synchronized(fileTsFmt) { fileTsFmt.format(Date()) }
                val safeDev = deviceId.replace(Regex("[^A-Za-z0-9_-]"), "").takeLast(12).ifEmpty { "dev" }
                val fileName = "AndrozonTV-log-$ts-$safeDev.txt"
                val reportText = buildFullReport(deviceId, isTv)

                // 1. Внутренний файл для FileProvider («Поделиться»)
                val shareDir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val shareFile = File(shareDir, fileName)
                shareFile.writeText(reportText, Charsets.UTF_8)

                // 2. Копия в общедоступную папку Download (Загрузки)
                val savedWhere = saveToDownloads(activity, fileName, reportText)

                // 3. Отправка копии на сервер портала (/apk/log.php), если скрипт размещён
                val uploadedId = uploadToPortal(portalUrl, deviceId, fileName, reportText)

                val summaryParts = ArrayList<String>()
                if (savedWhere.isNotBlank()) summaryParts.add(savedWhere)
                if (uploadedId.isNotBlank()) summaryParts.add("сервер #$uploadedId")
                val summary = if (summaryParts.isNotEmpty()) {
                    summaryParts.joinToString(" · ")
                } else {
                    shareFile.name
                }
                log("DIAG", "Log exported: $summary (${reportText.length} chars)")

                if (!isTv) {
                    main.post {
                        try {
                            val uri = FileProvider.getUriForFile(
                                activity,
                                "${activity.packageName}.fileprovider",
                                shareFile
                            )
                            val send = Intent(Intent.ACTION_SEND).apply {
                                type = "text/plain"
                                putExtra(Intent.EXTRA_SUBJECT, fileName)
                                putExtra(Intent.EXTRA_STREAM, uri)
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            }
                            activity.startActivity(
                                Intent.createChooser(send, fileName)
                                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            )
                        } catch (e: Throwable) {
                            Log.w(TAG, "Share chooser failed: ${e.message}")
                        }
                    }
                }
                exporting.set(false)
                emit("ok", summary)
            } catch (e: Throwable) {
                Log.w(TAG, "Log export failed: ${e.message}")
                exporting.set(false)
                emit("error", e.message ?: "export_failed")
            }
        }, "az-log-export").start()
    }

    /* ---------------- внутреннее устройство ---------------- */

    private fun rotateSessions() {
        try {
            if (currentFile.isFile && currentFile.length() > 0L) {
                if (prevFile.exists()) prevFile.delete()
                if (!currentFile.renameTo(prevFile)) {
                    currentFile.copyTo(prevFile, overwrite = true)
                    currentFile.delete()
                }
            }
        } catch (_: Throwable) {
        }
    }

    private fun installCrashHandler() {
        val prev = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                val trace = Log.getStackTraceString(throwable)
                val msg = buildString {
                    appendLine("!!! UNCAUGHT CRASH in thread '${thread.name}' !!!")
                    appendLine("lastJsState=$lastJsState")
                    appendLine("mem=${memorySummary()}")
                    appendLine(trace)
                }
                writeDirectSync("CRASH", msg, alsoFreezeFile = true)
            } catch (_: Throwable) {
            }
            prev?.uncaughtException(thread, throwable)
        }
    }

    private fun startWriterThread() {
        Thread({
            var writer: BufferedWriter? = null
            var bytesWritten = try { currentFile.length() } catch (_: Throwable) { 0L }
            try {
                while (running || queue.isNotEmpty()) {
                    val line = queue.poll(500, TimeUnit.MILLISECONDS) ?: continue
                    synchronized(writeLock) {
                        if (bytesWritten > MAX_SESSION_BYTES) {
                            try { writer?.close() } catch (_: Throwable) {}
                            writer = null
                            trimLogFile(currentFile, KEEP_SESSION_BYTES)
                            bytesWritten = currentFile.length()
                        }
                        if (writer == null) {
                            writer = BufferedWriter(
                                OutputStreamWriter(FileOutputStream(currentFile, true), Charsets.UTF_8),
                                8192
                            )
                        }
                        writer!!.write(line)
                        writer!!.newLine()
                        writer!!.flush()
                        bytesWritten += line.length + 1
                    }
                }
            } catch (_: Throwable) {
            } finally {
                try { writer?.close() } catch (_: Throwable) {}
            }
        }, "az-flight-writer").apply {
            isDaemon = true
            start()
        }
    }

    private fun startFreezeWatchdog() {
        Thread({
            while (running) {
                try {
                    val now = SystemClock.elapsedRealtime()
                    if (pingSentElapsed <= pongElapsed) {
                        pingSentElapsed = now
                        main.post {
                            pongElapsed = SystemClock.elapsedRealtime()
                        }
                    }
                    Thread.sleep(WATCHDOG_POLL_MS)

                    val checkAt = SystemClock.elapsedRealtime()
                    val mainBlockedMs = if (pongElapsed < pingSentElapsed) {
                        checkAt - pingSentElapsed
                    } else 0L

                    if (mainBlockedMs >= MAIN_FREEZE_MS) {
                        if (!mainFrozenReported) {
                            mainFrozenReported = true
                            val dump = dumpImportantThreads("MAIN THREAD FREEZE (${mainBlockedMs}ms)")
                            writeDirectSync("FREEZE", dump, alsoFreezeFile = true)
                        }
                    } else if (mainFrozenReported) {
                        mainFrozenReported = false
                        log("FREEZE", "MAIN THREAD RECOVERED (responsive again)")
                    }

                    val jsBlockedMs = checkAt - lastJsHeartbeatElapsed
                    if (inForeground && pageFinished && mainBlockedMs < 1000L && jsBlockedMs >= JS_FREEZE_MS) {
                        if (!jsFrozenReported) {
                            jsFrozenReported = true
                            val dump = dumpImportantThreads("WEBVIEW JS FREEZE (${jsBlockedMs}ms)")
                            writeDirectSync("JS-FREEZE", dump, alsoFreezeFile = true)
                        }
                    } else if (jsFrozenReported && (!inForeground || jsBlockedMs < 2500L)) {
                        jsFrozenReported = false
                        if (inForeground) log("JS-FREEZE", "WEBVIEW JS RECOVERED")
                    }
                } catch (_: Throwable) {
                }
            }
        }, "az-freeze-watchdog").apply {
            isDaemon = true
            start()
        }
    }

    private fun dumpImportantThreads(reason: String): String {
        val sb = StringBuilder(4096)
        sb.append("!!! ").append(reason).append(" !!!\n")
        sb.append("mem=").append(memorySummary()).append(" | lastJsState=").append(lastJsState).append('\n')
        try {
            val all = Thread.getAllStackTraces()
            val mainThread = Looper.getMainLooper().thread
            val mainTrace = all[mainThread]
            if (mainTrace != null) {
                sb.append("--- thread 'main' state=").append(mainThread.state).append(" ---\n")
                mainTrace.take(35).forEach { sb.append("  at ").append(it).append('\n') }
            }
            for ((t, trace) in all) {
                if (t === mainThread || trace.isEmpty()) continue
                val n = t.name
                val interesting = n.contains("ExoPlayer", ignoreCase = true) ||
                    n.contains("JavaBridge", ignoreCase = true) ||
                    n.contains("RenderThread", ignoreCase = true) ||
                    n.contains("CrRenderer", ignoreCase = true) ||
                    n.contains("MediaCodec", ignoreCase = true) ||
                    t.state == Thread.State.BLOCKED
                if (!interesting) continue
                sb.append("--- thread '").append(n).append("' state=").append(t.state).append(" ---\n")
                trace.take(20).forEach { sb.append("  at ").append(it).append('\n') }
            }
        } catch (_: Throwable) {
        }
        return sb.toString().trimEnd()
    }

    private fun writeDirectSync(tag: String, message: String, alsoFreezeFile: Boolean) {
        val text = formatLine(tag, sanitize(message))
        synchronized(writeLock) {
            try {
                FileOutputStream(currentFile, true).use { fos ->
                    fos.write((text + "\n").toByteArray(Charsets.UTF_8))
                    fos.fd.sync()
                }
            } catch (_: Throwable) {
            }
            if (alsoFreezeFile) {
                try {
                    if (freezeFile.isFile && freezeFile.length() > 256 * 1024) {
                        trimLogFile(freezeFile, 128 * 1024)
                    }
                    FileOutputStream(freezeFile, true).use { fos ->
                        val header = "\n=== " + synchronized(fullDateFmt) { fullDateFmt.format(Date()) } + " ===\n"
                        fos.write((header + text + "\n").toByteArray(Charsets.UTF_8))
                        fos.fd.sync()
                    }
                } catch (_: Throwable) {
                }
            }
        }
    }

    private fun trimLogFile(file: File, keepBytes: Int) {
        try {
            val len = file.length()
            if (len <= keepBytes) return
            val all = file.readBytes()
            val headSize = minOf(16 * 1024, all.size / 4)
            val tailStart = (all.size - (keepBytes - headSize)).coerceAtLeast(headSize)
            FileOutputStream(file, false).use { out ->
                out.write(all, 0, headSize)
                out.write("\n... [ранние строки сокращены, сохранено начало и хвост сеанса] ...\n".toByteArray(Charsets.UTF_8))
                out.write(all, tailStart, all.size - tailStart)
            }
        } catch (_: Throwable) {
        }
    }

    private fun buildFullReport(deviceId: String, isTv: Boolean): String {
        val sb = StringBuilder(128 * 1024)
        val nowStr = synchronized(fullDateFmt) { fullDateFmt.format(Date()) }
        sb.appendLine("============================================================")
        sb.appendLine("AndrozonTV Diagnostic Flight Log")
        sb.appendLine("Exported:   $nowStr")
        sb.appendLine("Version:    ${BuildConfig.WEB_VERSION} (${BuildConfig.VERSION_CODE})")
        sb.appendLine("Device:     ${Build.MANUFACTURER} ${Build.MODEL} (${Build.PRODUCT}) isTv=$isTv")
        sb.appendLine("Android:    ${Build.VERSION.RELEASE} (SDK ${Build.VERSION.SDK_INT}) ABI=${Build.SUPPORTED_ABIS.joinToString(",")}")
        sb.appendLine("WebView:    ${webViewVersion()}")
        sb.appendLine("Device ID:  $deviceId")
        sb.appendLine("Memory:     ${memorySummary()}")
        sb.appendLine("Last UI:    $lastJsState")
        val pDiag = try { playerDiagProvider?.invoke() ?: "" } catch (_: Throwable) { "" }
        if (pDiag.isNotBlank()) sb.appendLine("PlayerDiag: $pDiag")
        sb.appendLine("============================================================")
        sb.appendLine()

        if (freezeFile.isFile && freezeFile.length() > 0L) {
            sb.appendLine(">>> ПОСЛЕДНИЕ ЗАВИСАНИЯ / СБОИ (last-freeze.log) <<<")
            sb.appendLine(readTailText(freezeFile, 256 * 1024))
            sb.appendLine()
        }

        sb.appendLine(">>> ТЕКУЩИЙ СЕАНС (session-current.log) <<<")
        if (currentFile.isFile && currentFile.length() > 0L) {
            sb.appendLine(readTailText(currentFile, 900 * 1024))
        } else {
            sb.appendLine("(пусто)")
        }
        sb.appendLine()

        if (prevFile.isFile && prevFile.length() > 0L) {
            sb.appendLine(">>> ПРЕДЫДУЩИЙ СЕАНС ДО ПЕРЕЗАПУСКА (session-prev.log) <<<")
            sb.appendLine(readTailText(prevFile, 600 * 1024))
            sb.appendLine()
        }
        return sb.toString()
    }

    private fun readTailText(file: File, maxBytes: Int): String {
        return try {
            val bytes = file.readBytes()
            if (bytes.size <= maxBytes) {
                String(bytes, Charsets.UTF_8)
            } else {
                "... [показаны последние ${maxBytes / 1024} КБ из ${bytes.size / 1024} КБ] ...\n" +
                    String(bytes, bytes.size - maxBytes, maxBytes, Charsets.UTF_8)
            }
        } catch (e: Throwable) {
            "(ошибка чтения: ${e.message})"
        }
    }

    private fun saveToDownloads(activity: Activity, fileName: String, content: String): String {
        val bytes = content.toByteArray(Charsets.UTF_8)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                    put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val resolver = activity.contentResolver
                val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    resolver.openOutputStream(uri)?.use { it.write(bytes) }
                    return "Download/$fileName"
                }
            } catch (e: Throwable) {
                Log.w(TAG, "MediaStore Downloads write failed: ${e.message}")
            }
        }
        try {
            @Suppress("DEPRECATION")
            val pubDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            if (pubDir != null && (pubDir.exists() || pubDir.mkdirs())) {
                val f = File(pubDir, fileName)
                f.writeBytes(bytes)
                return "Download/$fileName"
            }
        } catch (_: Throwable) {
        }
        return try {
            val extDir = activity.getExternalFilesDir(null)
            if (extDir != null) {
                extDir.mkdirs()
                val f = File(extDir, fileName)
                f.writeBytes(bytes)
                f.absolutePath
            } else ""
        } catch (_: Throwable) {
            ""
        }
    }

    private fun uploadToPortal(portalUrl: String, deviceId: String, fileName: String, content: String): String {
        val base = portalUrl.trim().trimEnd('/')
        if (!base.startsWith("http://", ignoreCase = true) && !base.startsWith("https://", ignoreCase = true)) {
            return ""
        }
        var conn: HttpURLConnection? = null
        return try {
            val u = "$base/apk/log.php?device=" + URLEncoder.encode(deviceId, "UTF-8") +
                "&v=" + URLEncoder.encode(BuildConfig.WEB_VERSION, "UTF-8") +
                "&name=" + URLEncoder.encode(fileName, "UTF-8")
            conn = (URL(u).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 10_000
                readTimeout = 20_000
                setRequestProperty("Content-Type", "text/plain; charset=utf-8")
                setRequestProperty("User-Agent", "AndrozonTV/${BuildConfig.WEB_VERSION} (Diag)")
            }
            val data = content.toByteArray(Charsets.UTF_8)
            conn.outputStream.use { it.write(data) }
            val code = conn.responseCode
            if (code !in 200..299) return ""
            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(body)
            if (json.optBoolean("ok", false)) json.optString("id", "ok") else ""
        } catch (_: Throwable) {
            ""
        } finally {
            conn?.disconnect()
        }
    }

    private fun formatLine(tag: String, msg: String): String {
        val now = synchronized(timeFmt) { timeFmt.format(Date()) }
        val relMs = SystemClock.elapsedRealtime() - startElapsed
        val sec = relMs / 1000L
        val ms = relMs % 1000L
        val rel = String.format(Locale.US, "+%04d.%03ds", sec, ms)
        return "$now ($rel) [$tag] $msg"
    }

    private fun webViewVersion(): String {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val pkg = WebView.getCurrentWebViewPackage()
                if (pkg != null) "${pkg.packageName}/${pkg.versionName}" else "unknown"
            } else "sdk<26"
        } catch (_: Throwable) {
            "unknown"
        }
    }

    fun memorySummary(): String {
        return try {
            val rt = Runtime.getRuntime()
            val heapUsed = (rt.totalMemory() - rt.freeMemory()) / (1024 * 1024)
            val heapMax = rt.maxMemory() / (1024 * 1024)
            val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            if (am != null) {
                val mi = ActivityManager.MemoryInfo()
                am.getMemoryInfo(mi)
                val availMb = mi.availMem / (1024 * 1024)
                val totalMb = mi.totalMem / (1024 * 1024)
                "heap=${heapUsed}/${heapMax}MB sysAvail=${availMb}/${totalMb}MB lowMem=${mi.lowMemory}"
            } else {
                "heap=${heapUsed}/${heapMax}MB"
            }
        } catch (_: Throwable) {
            "?"
        }
    }

    companion object {
        private const val TAG = "AndrozonTV"
        private const val MAX_SESSION_BYTES = 1_800_000L
        private const val KEEP_SESSION_BYTES = 1_200_000
        private const val WATCHDOG_POLL_MS = 2_000L
        private const val MAIN_FREEZE_MS = 3_500L
        private const val JS_FREEZE_MS = 6_000L

        private val PASS_QUERY_RE = Regex("(?i)([?&](?:password|pass|vodpass)=)([^&#\\s]+)")
        private val PASS_JSON_RE = Regex("(?i)(\"(?:password|pass|vodPass)\"\\s*:\\s*\")([^\"]*)(\")")
        private val USERINFO_RE = Regex("(https?://[^/:@\\s]+:)([^@\\s]+)(@)")

        fun sanitize(raw: String): String {
            var s = raw
            if (s.contains("pass", ignoreCase = true)) {
                s = PASS_QUERY_RE.replace(s, "$1***")
                s = PASS_JSON_RE.replace(s, "$1***$3")
            }
            if (s.contains('@')) {
                s = USERINFO_RE.replace(s, "$1***$3")
            }
            return s
        }
    }
}
