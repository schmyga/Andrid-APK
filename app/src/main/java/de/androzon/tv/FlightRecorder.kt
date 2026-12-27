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
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Collections
import java.util.Date
import java.util.Locale
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Полный бортовой самописец (Flight Recorder) для диагностики на реальных устройствах:
 *  • пишет все действия (клавиши, касания, переходы UI, сетевые XHR, события ExoPlayer,
 *    ошибки сегментов HLS, память, жизненный цикл, шаги обновления APK) со старта;
 *  • хранит текущий сеанс (session-current.log), предыдущий сеанс до перезапуска
 *    (session-prev.log) и отдельный снимок последнего зависания/сбоя (last-freeze.log),
 *    который НЕ затирается обычными перезапусками;
 *  • сторожевой поток каждые 2 с проверяет отзывчивость главного потока Android и
 *    потока JS в WebView — при подвисании >3 с снимает полный стек потоков и состояние UI;
 *  • по кнопке в Настройках сохраняет .txt в Загрузки (Downloads), поднимает встроенный
 *    локальный Wi-Fi HTTP-сервер (http://<IP-приставки>:8899) с QR-кодом для мгновенного
 *    скачивания лога на телефон без флешек и дополнительно отправляет копию на портал
 *    (/apk/log.php), если скрипт размещён на сервере.
 */
class FlightRecorder(context: Context) {

    private val appContext: Context = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val startElapsed: Long = SystemClock.elapsedRealtime()
    private val logDir: File = File(appContext.filesDir, "logs").apply { mkdirs() }
    private val currentFile: File = File(logDir, "session-current.log")
    private val freezeFile: File = File(logDir, "last-freeze.log")

    private val queue = LinkedBlockingQueue<String>(1024)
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

    // Состояние последнего выгруженного файла и встроенного Wi-Fi HTTP-сервера
    @Volatile private var lastShareFile: File? = null
    @Volatile private var servedFileName: String = "AndrozonTV-log.txt"
    @Volatile private var servedBytes: ByteArray = ByteArray(0)
    @Volatile private var servedTextPreview: String = ""
    private val httpLock = Any()
    private var httpSocket: ServerSocket? = null
    private var httpPort: Int = 0
    @Volatile private var httpStopAtElapsed: Long = 0L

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
        stopHttpServer()
    }

    fun hasLastFreeze(): Boolean = freezeFile.isFile && freezeFile.length() > 0L

    /* ---------------- выгрузка лога и Wi-Fi раздача ---------------- */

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
                Thread.sleep(150)
                val ts = synchronized(fileTsFmt) { fileTsFmt.format(Date()) }
                val safeDev = deviceId.replace(Regex("[^A-Za-z0-9_-]"), "").takeLast(12).ifEmpty { "dev" }
                val fileName = "AndrozonTV-log-$ts-$safeDev.txt"
                val reportText = buildFullReport(deviceId, isTv)
                val reportBytes = reportText.toByteArray(Charsets.UTF_8)

                // Удаляем ВСЕ предыдущие выгруженные лог-файлы в Download / кэше / внешних папках,
                // чтобы на устройстве всегда лежал только один актуальный файл без мусора.
                cleanupPreviousExportedLogs(activity)

                // 1. Внутренний файл для FileProvider («Поделиться» на телефоне)
                val shareDir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val shareFile = File(shareDir, fileName)
                shareFile.writeBytes(reportBytes)
                lastShareFile = shareFile

                // 2. Копия в общедоступную папку Download (Загрузки) с полным путём
                val fullPath = saveToDownloads(activity, fileName, reportBytes)

                // 3. Встроенный локальный HTTP-сервер в домашней сети Wi-Fi / LAN
                val (lanUrl, dlUrl) = startOrUpdateHttpServer(fileName, reportBytes, reportText)

                // 4. Необязательная отправка копии на сервер портала (/apk/log.php), если есть
                val uploadedId = uploadToPortal(portalUrl, deviceId, fileName, reportBytes)

                val highlights = buildHighlights()
                val sizeKb = ((reportBytes.size + 1023) / 1024).coerceAtLeast(1)

                log(
                    "DIAG",
                    "Log exported: path=$fullPath lan=$lanUrl server=$uploadedId (${reportBytes.size} bytes)"
                )

                val payload = JSONObject().apply {
                    put("fileName", fileName)
                    put("fullPath", fullPath.ifBlank { shareFile.absolutePath })
                    put("lanUrl", lanUrl)
                    put("dlUrl", dlUrl)
                    put("serverId", uploadedId)
                    put("sizeKb", sizeKb)
                    put("isTv", isTv)
                    put("highlights", highlights)
                }

                exporting.set(false)
                emit("ok_json", payload.toString())
            } catch (e: Throwable) {
                Log.w(TAG, "Log export failed: ${e.message}")
                exporting.set(false)
                emit("error", e.message ?: "export_failed")
            }
        }, "az-log-export").start()
    }

    /** Открывает системное меню «Поделиться» для последнего сохранённого лога (на телефоне). */
    fun shareLastLog(activity: Activity): Boolean {
        val f = lastShareFile ?: return false
        if (!f.isFile) return false
        main.post {
            try {
                val uri = FileProvider.getUriForFile(
                    activity,
                    "${activity.packageName}.fileprovider",
                    f
                )
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"
                    putExtra(Intent.EXTRA_SUBJECT, f.name)
                    putExtra(Intent.EXTRA_STREAM, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                activity.startActivity(
                    Intent.createChooser(send, f.name)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            } catch (e: Throwable) {
                Log.w(TAG, "Share chooser failed: ${e.message}")
            }
        }
        return true
    }

    fun stopHttpServer() {
        synchronized(httpLock) {
            try {
                httpSocket?.close()
            } catch (_: Throwable) {
            }
            httpSocket = null
            httpPort = 0
            servedBytes = ByteArray(0)
            servedTextPreview = ""
        }
    }

    private fun startOrUpdateHttpServer(
        fileName: String,
        bytes: ByteArray,
        text: String
    ): Pair<String, String> {
        servedFileName = fileName
        servedBytes = bytes
        servedTextPreview = if (text.length <= 260_000) {
            text
        } else {
            text.take(40_000) + "\n\n... [полный лог скачайте кнопкой выше] ...\n\n" + text.takeLast(200_000)
        }
        httpStopAtElapsed = SystemClock.elapsedRealtime() + 15 * 60_000L

        val ip = findLanIpv4()
        val port = ensureHttpListening()
        if (ip.isBlank() || port <= 0) return "" to ""
        val base = "http://$ip:$port"
        return base to "$base/dl"
    }

    private fun ensureHttpListening(): Int {
        synchronized(httpLock) {
            val existing = httpSocket
            if (existing != null && !existing.isClosed && httpPort > 0) {
                return httpPort
            }
            var bound: ServerSocket? = null
            val candidates = (8899..8909).toList() + listOf(0)
            for (p in candidates) {
                try {
                    val s = ServerSocket()
                    s.reuseAddress = true
                    s.bind(InetSocketAddress("0.0.0.0", p), 16)
                    bound = s
                    break
                } catch (_: Throwable) {
                }
            }
            val server = bound ?: return 0
            httpSocket = server
            httpPort = server.localPort

            Thread({
                try {
                    server.soTimeout = 5_000
                    while (running && !server.isClosed) {
                        if (SystemClock.elapsedRealtime() > httpStopAtElapsed) {
                            stopHttpServer()
                            break
                        }
                        val client = try {
                            server.accept()
                        } catch (_: java.net.SocketTimeoutException) {
                            continue
                        } catch (_: Throwable) {
                            break
                        }
                        Thread({ handleHttpClient(client) }, "az-log-http-client").apply {
                            isDaemon = true
                            start()
                        }
                    }
                } catch (_: Throwable) {
                } finally {
                    try { server.close() } catch (_: Throwable) {}
                }
            }, "az-log-http").apply {
                isDaemon = true
                start()
            }
            return httpPort
        }
    }

    private fun handleHttpClient(socket: Socket) {
        socket.use { s ->
            try {
                s.soTimeout = 10_000
                httpStopAtElapsed = SystemClock.elapsedRealtime() + 15 * 60_000L
                val reader = BufferedReader(InputStreamReader(s.getInputStream(), Charsets.UTF_8))
                val reqLine = reader.readLine() ?: return
                // дочитываем заголовки запроса до пустой строки
                while (true) {
                    val h = reader.readLine() ?: break
                    if (h.isEmpty()) break
                }
                val parts = reqLine.split(' ')
                val rawPath = if (parts.size >= 2) parts[1].substringBefore('?') else "/"
                val out = s.getOutputStream()
                val fname = servedFileName
                val data = servedBytes

                if (rawPath.equals("/dl", ignoreCase = true) ||
                    rawPath.endsWith(".txt", ignoreCase = true)
                ) {
                    val hdr = buildString {
                        append("HTTP/1.1 200 OK\r\n")
                        append("Content-Type: text/plain; charset=utf-8\r\n")
                        append("Content-Disposition: attachment; filename=\"").append(fname).append("\"\r\n")
                        append("Content-Length: ").append(data.size).append("\r\n")
                        append("Cache-Control: no-store\r\n")
                        append("Connection: close\r\n\r\n")
                    }.toByteArray(Charsets.UTF_8)
                    out.write(hdr)
                    out.write(data)
                    out.flush()
                    log("DIAG", "Wi-Fi log downloaded by ${s.inetAddress?.hostAddress}")
                } else {
                    val escaped = htmlEscape(servedTextPreview)
                    val kb = ((data.size + 1023) / 1024).coerceAtLeast(1)
                    val html = """<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>AndrozonTV Log</title>
<style>
body{margin:0;padding:16px;background:#111318;color:#e8eaed;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif}
.card{background:#1b1f27;border:1px solid #2e3543;border-radius:12px;padding:16px;margin-bottom:16px}
h1{font-size:18px;margin:0 0 6px;color:#fff}
.meta{font-size:13px;color:#9aa4b2;margin-bottom:14px;word-break:break-all}
.btn{display:block;text-align:center;background:#238636;color:#fff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 18px;border-radius:10px}
pre{background:#0d0f13;border:1px solid #252b36;border-radius:10px;padding:12px;font-size:12px;line-height:1.45;overflow-x:auto;white-space:pre-wrap;word-break:break-word;color:#d1d7e0}
</style></head><body>
<div class="card">
  <h1>AndrozonTV ${BuildConfig.WEB_VERSION} — Диагностический лог</h1>
  <div class="meta">${htmlEscape(fname)} · ${kb} КБ · ${htmlEscape(Build.MANUFACTURER + " " + Build.MODEL)}</div>
  <a class="btn" href="/${htmlEscape(fname)}" download="${htmlEscape(fname)}">⬇ Скачать файл лога (.txt)</a>
</div>
<pre>$escaped</pre>
</body></html>""".toByteArray(Charsets.UTF_8)
                    val hdr = buildString {
                        append("HTTP/1.1 200 OK\r\n")
                        append("Content-Type: text/html; charset=utf-8\r\n")
                        append("Content-Length: ").append(html.size).append("\r\n")
                        append("Cache-Control: no-store\r\n")
                        append("Connection: close\r\n\r\n")
                    }.toByteArray(Charsets.UTF_8)
                    out.write(hdr)
                    out.write(html)
                    out.flush()
                }
            } catch (_: Throwable) {
            }
        }
    }

    private fun htmlEscape(s: String): String {
        val sb = StringBuilder(s.length + 64)
        for (c in s) {
            when (c) {
                '&' -> sb.append("&amp;")
                '<' -> sb.append("&lt;")
                '>' -> sb.append("&gt;")
                '"' -> sb.append("&quot;")
                else -> sb.append(c)
            }
        }
        return sb.toString()
    }

    private fun findLanIpv4(): String {
        return try {
            var bestScore = -1
            var bestIp = ""
            val ifaces = Collections.list(NetworkInterface.getNetworkInterfaces())
            for (nif in ifaces) {
                if (!nif.isUp || nif.isLoopback) continue
                val name = nif.name.lowercase(Locale.US)
                if (name.startsWith("tun") || name.startsWith("ppp") || name.startsWith("dummy") || name.startsWith("rmnet")) {
                    continue
                }
                for (addr in Collections.list(nif.inetAddresses)) {
                    if (addr !is Inet4Address || addr.isLoopbackAddress || addr.isLinkLocalAddress) continue
                    val ip = addr.hostAddress ?: continue
                    var score = 10
                    if (addr.isSiteLocalAddress) score += 40
                    if (name.startsWith("eth") || name.startsWith("wlan") || name.startsWith("en")) score += 25
                    if (ip.startsWith("192.168.")) score += 10
                    if (score > bestScore) {
                        bestScore = score
                        bestIp = ip
                    }
                }
            }
            bestIp
        } catch (_: Throwable) {
            ""
        }
    }

    private fun buildHighlights(): String {
        val sb = StringBuilder(8192)
        try {
            if (freezeFile.isFile && freezeFile.length() > 0L) {
                sb.appendLine("⚠ ОБНАРУЖЕН СНИМОК ЗАВИСАНИЯ / СБОЯ (last-freeze.log):")
                readTailText(freezeFile, 6 * 1024).lineSequence().take(16).forEach { sb.appendLine(it) }
                sb.appendLine()
            }
            if (currentFile.isFile && currentFile.length() > 0L) {
                val lines = readTailText(currentFile, 220 * 1024).lines().filter { it.isNotBlank() }
                val notable = lines.filter { line ->
                    line.contains("[FREEZE]") ||
                        line.contains("[JS-FREEZE]") ||
                        line.contains("[CRASH]") ||
                        line.contains("[JS-ERR]") ||
                        line.contains("[HTTP-ERR]") ||
                        line.contains("[UPDATER]") ||
                        line.contains("TIMEOUT") ||
                        line.contains("playerError") ||
                        line.contains("[PLAYER] error") ||
                        line.contains("audioStall")
                }
                if (notable.isNotEmpty()) {
                    sb.appendLine("--- Важные события / ошибки сеанса (${notable.size}) ---")
                    notable.takeLast(18).forEach { sb.appendLine(it) }
                    sb.appendLine()
                }
                sb.appendLine("--- Последние строки текущего сеанса ---")
                lines.takeLast(22).forEach { sb.appendLine(it) }
            }
        } catch (_: Throwable) {
        }
        return sb.toString().trim()
    }

    /* ---------------- внутреннее устройство ---------------- */

    private fun rotateSessions() {
        try {
            // При создании нового лога сеанса удаляем старые файлы сеансов без накопления мусора
            logDir.listFiles()?.forEach { f ->
                if (!f.isFile) return@forEach
                if (f.name == freezeFile.name) {
                    val ageMs = System.currentTimeMillis() - f.lastModified()
                    if (ageMs > 12L * 3600_000L) f.delete()
                } else {
                    f.delete()
                }
            }
            File(appContext.cacheDir, "updates").listFiles()?.forEach { f ->
                if (f.isFile && f.name.startsWith("AndrozonTV-log-")) f.delete()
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
            var lastFlushElapsed = 0L
            try {
                while (running || queue.isNotEmpty()) {
                    val line = queue.poll(1000, TimeUnit.MILLISECONDS)
                    if (line == null) {
                        if (writer != null && lastFlushElapsed > 0L) {
                            synchronized(writeLock) {
                                try { writer?.flush() } catch (_: Throwable) {}
                                lastFlushElapsed = 0L
                            }
                        }
                        continue
                    }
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
                        bytesWritten += line.length + 1
                        val now = SystemClock.elapsedRealtime()
                        if (queue.isEmpty() || now - lastFlushElapsed >= 2_000L) {
                            writer!!.flush()
                            lastFlushElapsed = now
                        }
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
                    if (!inForeground) {
                        Thread.sleep(WATCHDOG_POLL_MS)
                        continue
                    }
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
                    if (freezeFile.isFile && freezeFile.length() > MAX_FREEZE_BYTES) {
                        trimLogFile(freezeFile, MAX_FREEZE_BYTES / 2)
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
            val headSize = minOf(4 * 1024, all.size / 4)
            var tailStart = (all.size - (keepBytes - headSize)).coerceAtLeast(headSize)
            while (tailStart < all.size && all[tailStart] != '\n'.code.toByte()) tailStart++
            if (tailStart < all.size) tailStart++
            FileOutputStream(file, false).use { out ->
                out.write(all, 0, headSize)
                out.write("\n... [ранние строки сокращены, скользящее окно ~5 мин] ...\n".toByteArray(Charsets.UTF_8))
                out.write(all, tailStart, all.size - tailStart)
            }
        } catch (_: Throwable) {
        }
    }

    /** Оставляет шапку старта сеанса (первые 8 с) + скользящее окно последних [ROLLING_WINDOW_MS]. */
    private fun filterRollingWindow(raw: String): String {
        val nowRelMs = SystemClock.elapsedRealtime() - startElapsed
        if (nowRelMs <= ROLLING_WINDOW_MS + 10_000L) return raw
        val cutoffMs = nowRelMs - ROLLING_WINDOW_MS
        val lines = raw.lineSequence().toList()
        val out = StringBuilder(raw.length.coerceAtMost(KEEP_SESSION_BYTES + 8192))
        var skipped = 0
        var keepingBlock = true
        for (line in lines) {
            val relMs = parseLineRelMs(line)
            if (relMs != null) {
                keepingBlock = relMs <= 8_000L || relMs >= cutoffMs
                if (!keepingBlock) {
                    skipped++
                    continue
                }
                if (skipped > 0) {
                    out.append("... [пропущено ").append(skipped)
                        .append(" старых строк старше 5 мин] ...\n")
                    skipped = 0
                }
            } else if (!keepingBlock) {
                continue
            }
            out.append(line).append('\n')
        }
        return out.toString().trimEnd()
    }

    private fun parseLineRelMs(line: String): Long? {
        val open = line.indexOf("(+")
        if (open < 0 || open > 24) return null
        val close = line.indexOf("s)", open + 2)
        if (close < 0 || close - open > 16) return null
        val sec = line.substring(open + 2, close).toDoubleOrNull() ?: return null
        return (sec * 1000.0).toLong()
    }

    private fun buildFullReport(deviceId: String, isTv: Boolean): String {
        val sb = StringBuilder(96 * 1024)
        val nowStr = synchronized(fullDateFmt) { fullDateFmt.format(Date()) }
        sb.appendLine("============================================================")
        sb.appendLine("AndrozonTV Diagnostic Flight Log (rolling ~5 min)")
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
            sb.appendLine(readTailText(freezeFile, MAX_FREEZE_BYTES))
            sb.appendLine()
            try { freezeFile.delete() } catch (_: Throwable) {}
        }

        sb.appendLine(">>> ТЕКУЩИЙ СЕАНС — ПОСЛЕДНИЕ 5 МИНУТ (session-current.log) <<<")
        if (currentFile.isFile && currentFile.length() > 0L) {
            sb.appendLine(filterRollingWindow(readTailText(currentFile, MAX_SESSION_BYTES.toInt())))
        } else {
            sb.appendLine("(пусто)")
        }
        sb.appendLine()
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

    /** Удаляет все предыдущие файлы выгрузки AndrozonTV-log-*.txt перед сохранением нового. */
    private fun cleanupPreviousExportedLogs(activity: Activity) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                activity.contentResolver.delete(
                    MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                    "${MediaStore.Downloads.DISPLAY_NAME} LIKE ?",
                    arrayOf("AndrozonTV-log-%")
                )
            } catch (_: Throwable) {
            }
        }
        val dirs = mutableListOf<File?>()
        try {
            @Suppress("DEPRECATION")
            dirs.add(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS))
        } catch (_: Throwable) {}
        try { dirs.add(File(activity.cacheDir, "updates")) } catch (_: Throwable) {}
        try { dirs.add(activity.getExternalFilesDir(null)) } catch (_: Throwable) {}
        try { dirs.add(activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)) } catch (_: Throwable) {}
        for (dir in dirs) {
            if (dir == null || !dir.isDirectory) continue
            try {
                dir.listFiles()?.forEach { f ->
                    if (f.isFile && f.name.startsWith("AndrozonTV-log-")) {
                        f.delete()
                    }
                }
            } catch (_: Throwable) {
            }
        }
    }

    private fun saveToDownloads(activity: Activity, fileName: String, bytes: ByteArray): String {
        @Suppress("DEPRECATION")
        val pubDownloadsPath = try {
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)?.absolutePath
                ?: "/storage/emulated/0/Download"
        } catch (_: Throwable) {
            "/storage/emulated/0/Download"
        }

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
                    return "$pubDownloadsPath/$fileName"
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
                return f.absolutePath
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

    private fun uploadToPortal(portalUrl: String, deviceId: String, fileName: String, data: ByteArray): String {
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
                connectTimeout = 8_000
                readTimeout = 15_000
                setRequestProperty("Content-Type", "text/plain; charset=utf-8")
                setRequestProperty("User-Agent", "AndrozonTV/${BuildConfig.WEB_VERSION} (Diag)")
            }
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
        private const val ROLLING_WINDOW_MS = 5 * 60_000L
        private const val MAX_SESSION_BYTES = 200_000L
        private const val KEEP_SESSION_BYTES = 128_000
        private const val MAX_FREEZE_BYTES = 96_000
        private const val WATCHDOG_POLL_MS = 3_000L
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
