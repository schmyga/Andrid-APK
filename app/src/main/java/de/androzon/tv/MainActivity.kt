package de.androzon.tv

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.media3.ui.PlayerView
import org.json.JSONObject

/**
 * Единственный экран приложения: снизу видео (Media3), сверху прозрачный WebView
 * с интерфейсом AndrozonTV (тот же HTML/CSS/JS, что в Tizen-виджете).
 *
 * Клавиши пульта/телефона:
 *  • стрелки, цифры — WebView сам превращает в DOM-события;
 *  • OK/ENTER — перехватывается: короткое нажатие → Enter в веб-слой после
 *    отпускания, длинное (≈0,5 с) → круглое меню цветных кнопок
 *    (window.__azLongPress); то же меню — по долгому касанию экрана;
 *  • цветные кнопки, INFO, MENU, PLAY/PAUSE, FF/RW, CH+/− — переводятся в
 *    Tizen-коды (KeyCodes) и вводятся как DOM-события (window.__azKey);
 *  • BACK (кнопка пульта или жест «назад» на телефоне) → Tizen BACK (10009):
 *    веб-слой сам решает, что закрыть, и по двойному нажатию предлагает выход.
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var playerView: PlayerView
    private lateinit var player: NativePlayer
    private lateinit var device: DeviceAddress
    private lateinit var updater: ApkUpdater
    private lateinit var recorder: FlightRecorder
    private lateinit var gestures: GestureDetector
    private val main = Handler(Looper.getMainLooper())

    private var okLongFired = false
    private var okLongPress: Runnable? = null
    private var lastRepeatUptime = 0L
    private var timersPaused = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        recorder = FlightRecorder(this)
        setContentView(R.layout.activity_main)
        installImmersive()

        playerView = findViewById(R.id.player_view)
        webView = findViewById(R.id.web_view)

        device = DeviceAddress(this)
        val cur = device.current
        recorder.log(
            "BOOT",
            "isTv=${AndroidBridge.detectTv(this)} mac=${cur.mac} src=${cur.macSource} id=ID-${cur.id}"
        )

        player = NativePlayer(this, playerView, recorder) { name, value -> emitToJs(name, value) }
        recorder.playerDiagProvider = { player.diagnostics() }

        updater = ApkUpdater(this, recorder) { state, value ->
            recorder.log("UPDATE", "state=$state val=$value")
            emitUpdateToJs(state, value)
        }
        webView.addJavascriptInterface(
            AndroidBridge(
                this,
                player,
                device,
                updater,
                recorder,
                { status, msg -> emitDiagToJs(status, msg) },
                { reloadWebApp() }
            ),
            JS_BRIDGE
        )

        configureWebView()

        gestures = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onLongPress(e: MotionEvent) {
                // долгое касание экрана = долгое OK → круглое меню цветных кнопок
                recorder.log("TOUCH", "longPress (${e.x.toInt()},${e.y.toInt()})")
                evaluate(JS_LONG_PRESS)
            }
        })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                recorder.log("KEY", "onBackPressed -> BACK(10009)")
                injectKey(KeyCodes.BACK)
            }
        })

        // Сеть поднялась/сменилась после старта — пересчитать MAC и сообщить веб-слою
        device.watchNetwork {
            val a = device.current
            recorder.log("NET", "networkChanged mac=${a.mac} src=${a.macSource}")
            evaluate(JS_NETWORK_CHANGED)
        }

        recorder.log("WEB", "loadUrl $START_URL")
        webView.loadUrl(START_URL)
    }

    /* ---------------- WebView ---------------- */

    @SuppressLint("SetJavaScriptEnabled")
    @Suppress("DEPRECATION")
    private fun configureWebView() {
        with(webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            /* Tizen-виджету доступ к любым источникам даёт <access origin="*" subdomains="true"/>
               в config.xml. Здесь то же самое: WebView добавляет к каждому запросу заголовок
               X-Requested-With (имя пакета) и потому любой XHR получает CORS-preflight, а портал
               и серверы провайдеров (M3U с Authorization, Xtream, XMLTV) его не разрешают —
               телефон оставался на экране «нет связи с порталом». */
            setAllowUniversalAccessFromFileURLs(true)
            useWideViewPort = true
            loadWithOverviewMode = true
            mediaPlaybackRequiresUserGesture = false
            // портал по HTTPS, а потоки и плейлисты провайдеров часто по HTTP
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            loadsImagesAutomatically = true
            textZoom = 100
            // масштаб интерфейса под экран задаёт js/android.js (fitCentered);
            // щипковый масштаб отключён — иначе он спорил бы с fitCentered
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            userAgentString = "$userAgentString AndrozonTV/${BuildConfig.WEB_VERSION}"
        }
        webView.setBackgroundColor(Color.TRANSPARENT)
        webView.isVerticalScrollBarEnabled = false
        webView.isHorizontalScrollBarEnabled = false
        webView.overScrollMode = View.OVER_SCROLL_NEVER
        // контекстное меню WebView (выделение текста, «сохранить картинку») не нужно
        webView.setOnLongClickListener { true }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(cm: ConsoleMessage?): Boolean {
                if (cm != null) {
                    val lvl = cm.messageLevel()
                    if (lvl == ConsoleMessage.MessageLevel.ERROR || lvl == ConsoleMessage.MessageLevel.WARNING) {
                        recorder.log("JS-${lvl.name}", "${cm.message()} (${cm.sourceId()}:${cm.lineNumber()})")
                    }
                }
                return super.onConsoleMessage(cm)
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                recorder.pageFinished = false
                recorder.log("WEB", "pageStarted $url")
            }

            override fun onPageFinished(view: WebView, url: String) {
                recorder.lastJsHeartbeatElapsed = SystemClock.elapsedRealtime()
                recorder.pageFinished = true
                recorder.log("WEB", "pageFinished $url")
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                /* CORS-preflight (OPTIONS), если веб-слой его всё же шлёт: серверы провайдеров
                   OPTIONS не понимают — отвечаем сами, разрешая запрошенные заголовки. */
                if (request.method.equals("OPTIONS", ignoreCase = true)) {
                    val allow = request.requestHeaders["Access-Control-Request-Headers"] ?: "*"
                    val headers = mapOf(
                        "Access-Control-Allow-Origin" to "*",
                        "Access-Control-Allow-Methods" to "GET, POST, OPTIONS",
                        "Access-Control-Allow-Headers" to allow,
                        "Access-Control-Max-Age" to "86400"
                    )
                    return WebResourceResponse(
                        "text/plain", "utf-8", 204, "No Content", headers,
                        java.io.ByteArrayInputStream(ByteArray(0))
                    )
                }
                return null
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                val scheme = url.scheme?.lowercase() ?: ""
                if (scheme == "file" || scheme == "about" || scheme == "data" || scheme == "blob" || scheme == "javascript") {
                    return false
                }
                // всё внешнее — в браузер/магазин
                recorder.log("WEB", "overrideUrl -> external $url")
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (e: Throwable) {
                    /* нет приложения для такой ссылки */
                }
                return true
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                // у интерфейса свои экраны ошибок (портал недоступен и т. п.) — только лог
                val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error.errorCode else -1
                val desc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) error.description else ""
                android.util.Log.w(TAG, "web error $code ${request.url}: $desc")
                recorder.log("WEB-ERR", "code=$code desc=$desc main=${request.isForMainFrame} url=${request.url}")
            }

            override fun onReceivedHttpError(
                view: WebView,
                request: WebResourceRequest,
                errorResponse: WebResourceResponse
            ) {
                recorder.log("WEB-HTTP", "status=${errorResponse.statusCode} reason=${errorResponse.reasonPhrase} url=${request.url}")
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                // невалидный сертификат не принимаем никогда
                recorder.log("WEB-SSL", "sslError=${error.primaryError} url=${error.url}")
                handler.cancel()
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                val crashed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) detail.didCrash() else false
                recorder.log("WEB-CRASH", "!!! WebView render process gone (didCrash=$crashed) — restarting Activity !!!")
                try {
                    player.release()
                } catch (_: Throwable) {
                }
                main.postDelayed({ recreate() }, 300)
                return true
            }
        }

        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
    }

    /* ---------------- клавиши ---------------- */

    private fun isNavRepeatKey(code: Int): Boolean = when (code) {
        KeyEvent.KEYCODE_DPAD_UP,
        KeyEvent.KEYCODE_DPAD_DOWN,
        KeyEvent.KEYCODE_DPAD_LEFT,
        KeyEvent.KEYCODE_DPAD_RIGHT,
        KeyEvent.KEYCODE_CHANNEL_UP,
        KeyEvent.KEYCODE_CHANNEL_DOWN,
        KeyEvent.KEYCODE_PAGE_UP,
        KeyEvent.KEYCODE_PAGE_DOWN,
        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
        KeyEvent.KEYCODE_MEDIA_REWIND -> true
        else -> false
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        // Защита от «лавины» автоповторов пульта на ТВ-приставках: если при удержании
        // кнопки WebView был занят или повторы накопились в очереди ввода, гасим
        // устаревшие (>140 мс) и слишком частые (<65 мс) повторы до отправки в WebView
        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount > 0 && isNavRepeatKey(code)) {
            val nowUp = SystemClock.uptimeMillis()
            val jsBusyMs = SystemClock.elapsedRealtime() - recorder.lastJsHeartbeatElapsed
            if (nowUp - event.eventTime > 140L || jsBusyMs > 1600L || nowUp - lastRepeatUptime < 65L) {
                return true
            }
            lastRepeatUptime = nowUp
        }
        // какие клавиши реально шлёт пульт: adb logcat -s AndrozonTV
        if (event.action == KeyEvent.ACTION_DOWN) {
            android.util.Log.d(TAG, "key ${KeyEvent.keyCodeToString(code)} ($code)")
            if (event.repeatCount == 0) {
                recorder.log("KEY", "DOWN ${KeyEvent.keyCodeToString(code)} ($code)")
            }
        }
        if (code in KeyCodes.OK_KEYS) return handleOkKey(event)
        if (code == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
                recorder.log("KEY", "UP BACK -> inject 10009")
                injectKey(KeyCodes.BACK)
            }
            return true
        }
        val tizen = KeyCodes.tizenCodeFor(code)
        if (tizen != null) {
            // повторы при удержании приходят как новые ACTION_DOWN — вводим каждый раз
            if (event.action == KeyEvent.ACTION_DOWN) injectKey(tizen)
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    /** OK: короткое нажатие — Enter после отпускания, длинное — меню цветных кнопок. */
    private fun handleOkKey(event: KeyEvent): Boolean {
        return when (event.action) {
            KeyEvent.ACTION_DOWN -> {
                if (event.repeatCount == 0) {
                    okLongFired = false
                    val r = Runnable {
                        okLongFired = true
                        okLongPress = null
                        recorder.log("KEY", "OK longPress -> colorMenu")
                        evaluate(JS_LONG_PRESS)
                    }
                    okLongPress = r
                    main.postDelayed(r, longPressTimeout())
                }
                true
            }
            KeyEvent.ACTION_UP -> {
                okLongPress?.let { main.removeCallbacks(it) }
                okLongPress = null
                if (!okLongFired && !event.isCanceled) {
                    recorder.log("KEY", "OK tap -> ENTER(13)")
                    injectKey(KeyCodes.ENTER)
                }
                okLongFired = false
                true
            }
            else -> true
        }
    }

    private fun longPressTimeout(): Long =
        ViewConfiguration.getLongPressTimeout().toLong().coerceIn(400L, 800L)

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) {
            recorder.log("TOUCH", "DOWN (${ev.x.toInt()},${ev.y.toInt()})")
        } else if (ev.actionMasked == MotionEvent.ACTION_UP) {
            recorder.log("TOUCH", "UP (${ev.x.toInt()},${ev.y.toInt()})")
        }
        gestures.onTouchEvent(ev)
        return super.dispatchTouchEvent(ev)
    }

    /* ---------------- жизненный цикл ---------------- */

    override fun onResume() {
        super.onResume()
        recorder.lastJsHeartbeatElapsed = SystemClock.elapsedRealtime()
        recorder.inForeground = true
        recorder.log("LIFE", "onResume (timersPaused=$timersPaused)")
        if (timersPaused) {
            webView.resumeTimers()
            timersPaused = false
        }
        installImmersive()
        updater.resumePendingInstall()
    }

    override fun onPause() {
        recorder.inForeground = false
        recorder.log("LIFE", "onPause")
        // интерфейс сам ставит эфир на паузу (как по visibilitychange на Tizen) —
        // состояние веб-слоя остаётся согласованным, звука в фоне нет
        evaluate(JS_BACKGROUND)
        super.onPause()
    }

    override fun onStop() {
        recorder.log("LIFE", "onStop")
        super.onStop()
        // даём веб-слою четверть секунды на обработку паузы и останавливаем JS-таймеры,
        // чтобы приложение не опрашивало портал в фоне
        main.postDelayed({
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
                webView.pauseTimers()
                timersPaused = true
                recorder.log("LIFE", "webView.pauseTimers()")
            }
        }, 250)
    }

    override fun onDestroy() {
        recorder.log("LIFE", "onDestroy")
        okLongPress?.let { main.removeCallbacks(it) }
        main.removeCallbacksAndMessages(null)
        player.release()
        webView.destroy()
        recorder.close()
        super.onDestroy()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        recorder.log("MEM", "onTrimMemory level=$level")
    }

    override fun onLowMemory() {
        super.onLowMemory()
        recorder.log("MEM", "!!! onLowMemory !!!")
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        recorder.log("LIFE", "windowFocus=$hasFocus")
        if (hasFocus) installImmersive()
    }

    /* ---------------- служебное ---------------- */

    private fun installImmersive() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }

    private fun injectKey(code: Int) = evaluate(JS_KEY_PREFIX + code + ")")

    private fun reloadWebApp() {
        main.post {
            player.close()
            try {
                webView.stopLoading()
            } catch (_: Throwable) {
            }
            webView.loadUrl(START_URL)
        }
    }

    private fun emitToJs(name: String, value: String?) {
        val arg = if (value != null) {
            val asNumber = value.toLongOrNull()
            if (asNumber != null) asNumber.toString() else JSONObject.quote(value)
        } else "null"
        evaluate(JS_EVENT_PREFIX + JSONObject.quote(name) + "," + arg + ")")
    }

    private fun emitUpdateToJs(state: String, value: String?) {
        val arg = if (value != null) {
            val asNumber = value.toLongOrNull()
            if (asNumber != null) asNumber.toString() else JSONObject.quote(value)
        } else "null"
        evaluate(JS_UPDATE_PREFIX + JSONObject.quote(state) + "," + arg + ")")
    }

    private fun emitDiagToJs(state: String, value: String?) {
        val arg = if (value != null) JSONObject.quote(value) else "null"
        evaluate(JS_DIAG_PREFIX + JSONObject.quote(state) + "," + arg + ")")
    }

    private fun evaluate(js: String) {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            webView.evaluateJavascript(js, null)
        } else {
            main.post { webView.evaluateJavascript(js, null) }
        }
    }

    companion object {
        private const val TAG = "AndrozonTV"
        private const val START_URL = "file:///android_asset/www/index.html"
        private const val JS_BRIDGE = "AndrozonNative"
        private const val JS_KEY_PREFIX = "window.__azKey&&window.__azKey("
        private const val JS_LONG_PRESS = "window.__azLongPress&&window.__azLongPress()"
        private const val JS_NETWORK_CHANGED = "window.__azNetworkChanged&&window.__azNetworkChanged()"
        private const val JS_EVENT_PREFIX = "window.__azPlayerEvent&&window.__azPlayerEvent("
        private const val JS_UPDATE_PREFIX = "window.__azUpdateEvent&&window.__azUpdateEvent("
        private const val JS_DIAG_PREFIX = "window.__azDiagEvent&&window.__azDiagEvent("
        private const val JS_BACKGROUND = "window.__azBackground&&window.__azBackground()"
    }
}
