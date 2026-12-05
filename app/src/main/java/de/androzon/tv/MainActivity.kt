package de.androzon.tv

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.http.SslError
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.webkit.SslErrorHandler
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
    private lateinit var gestures: GestureDetector
    private val main = Handler(Looper.getMainLooper())

    private var okLongFired = false
    private var okLongPress: Runnable? = null
    private var timersPaused = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        installImmersive()

        playerView = findViewById(R.id.player_view)
        webView = findViewById(R.id.web_view)

        device = DeviceAddress(this)
        player = NativePlayer(this, playerView) { name, value -> emitToJs(name, value) }
        updater = ApkUpdater(this) { state, value -> emitUpdateToJs(state, value) }
        webView.addJavascriptInterface(
            AndroidBridge(this, player, device, updater) { reloadWebApp() },
            JS_BRIDGE
        )

        configureWebView()

        gestures = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onLongPress(e: MotionEvent) {
                // долгое касание экрана = долгое OK → круглое меню цветных кнопок
                evaluate(JS_LONG_PRESS)
            }
        })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = injectKey(KeyCodes.BACK)
        })

        // Сеть поднялась/сменилась после старта — пересчитать MAC и сообщить веб-слою
        device.watchNetwork {
            evaluate(JS_NETWORK_CHANGED)
        }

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

        webView.webViewClient = object : WebViewClient() {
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
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (e: Throwable) {
                    /* нет приложения для такой ссылки */
                }
                return true
            }

            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                // у интерфейса свои экраны ошибок (портал недоступен и т. п.) — только лог
                android.util.Log.w(TAG, "web error ${error.errorCode} ${request.url}: ${error.description}")
            }

            override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                // невалидный сертификат не принимаем никогда
                handler.cancel()
            }
        }

        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
    }

    /* ---------------- клавиши ---------------- */

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val code = event.keyCode
        // какие клавиши реально шлёт пульт: adb logcat -s AndrozonTV
        if (event.action == KeyEvent.ACTION_DOWN) android.util.Log.d(TAG, "key ${KeyEvent.keyCodeToString(code)} ($code)")
        if (code in KeyCodes.OK_KEYS) return handleOkKey(event)
        if (code == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) injectKey(KeyCodes.BACK)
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
                if (!okLongFired && !event.isCanceled) injectKey(KeyCodes.ENTER)
                okLongFired = false
                true
            }
            else -> true
        }
    }

    private fun longPressTimeout(): Long =
        ViewConfiguration.getLongPressTimeout().toLong().coerceIn(400L, 800L)

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        gestures.onTouchEvent(ev)
        return super.dispatchTouchEvent(ev)
    }

    /* ---------------- жизненный цикл ---------------- */

    override fun onResume() {
        super.onResume()
        if (timersPaused) {
            webView.resumeTimers()
            timersPaused = false
        }
        installImmersive()
        updater.resumePendingInstall()
    }

    override fun onPause() {
        // интерфейс сам ставит эфир на паузу (как по visibilitychange на Tizen) —
        // состояние веб-слоя остаётся согласованным, звука в фоне нет
        evaluate(JS_BACKGROUND)
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        // даём веб-слою четверть секунды на обработку паузы и останавливаем JS-таймеры,
        // чтобы приложение не опрашивало портал в фоне
        main.postDelayed({
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
                webView.pauseTimers()
                timersPaused = true
            }
        }, 250)
    }

    override fun onDestroy() {
        okLongPress?.let { main.removeCallbacks(it) }
        main.removeCallbacksAndMessages(null)
        player.release()
        webView.destroy()
        super.onDestroy()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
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
        private const val JS_BACKGROUND = "window.__azBackground&&window.__azBackground()"
    }
}
