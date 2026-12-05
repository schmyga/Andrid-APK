package de.androzon.tv

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.widget.Toast

/**
 * Мост JavaScript ↔ Kotlin. Объект доступен в веб-слое как `window.AndrozonNative`
 * (js/android.js). Все методы вызываются из WebView на потоке JavaBridge:
 * команды уходят в главный поток через NativePlayer, геттеры читают готовые
 * снимки состояния — блокировок нет.
 */
class AndroidBridge(
    private val activity: Activity,
    private val player: NativePlayer,
    private val device: DeviceAddress,
    private val updater: ApkUpdater,
    private val recorder: FlightRecorder,
    private val onDiagEvent: (status: String, message: String) -> Unit,
    private val onReloadApp: () -> Unit
) {
    private val isTv: Boolean = detectTv(activity)

    /* ---------------- приложение ---------------- */

    @JavascriptInterface
    fun appVersion(): String = BuildConfig.WEB_VERSION

    @JavascriptInterface
    fun platform(): String = "android"

    @JavascriptInterface
    fun androidVersion(): Int = Build.VERSION.SDK_INT

    @JavascriptInterface
    fun isTv(): Boolean = isTv

    @JavascriptInterface
    fun deviceModel(): String = device.current.model

    /* ---------------- адрес устройства (MAC / ID) ---------------- */

    /** Реальный MAC (Ethernet на приставках) или пустая строка, если система его не отдаёт. */
    @JavascriptInterface
    fun getMac(): String = device.current.mac

    /** Стабильный ID устройства без префикса; js/app.js сам добавит «ID-». */
    @JavascriptInterface
    fun getDeviceId(): String = device.current.id

    /** Откуда взят MAC: ethernet / if:wlan0 / sys:eth0 / wifi / "" — для диагностики. */
    @JavascriptInterface
    fun macSource(): String = device.current.macSource

    /** Пересчитать MAC/ID прямо сейчас (вызывается из настроек и при смене сети). */
    @JavascriptInterface
    fun refreshAddress(): String {
        val a = device.refresh()
        recorder.log("NET", "refreshAddress mac=${a.mac} src=${a.macSource} id=${a.id}")
        return a.mac
    }

    /* ---------------- диагностика (FlightRecorder) ---------------- */

    @JavascriptInterface
    fun diagLog(tag: String, message: String) {
        recorder.log(tag, message)
    }

    @JavascriptInterface
    fun diagHeartbeat(snapshot: String) {
        recorder.onJsHeartbeat(snapshot)
    }

    @JavascriptInterface
    fun exportDiagnostics(portalUrl: String) {
        val cur = device.current
        val devKey = cur.mac.ifBlank { "ID-${cur.id}" }
        recorder.export(activity, portalUrl, devKey, isTv, onDiagEvent)
    }

    @JavascriptInterface
    fun shareExportedLog(): Boolean = recorder.shareLastLog(activity)

    @JavascriptInterface
    fun stopLogServer() {
        recorder.stopHttpServer()
    }

    @JavascriptInterface
    fun hasLastFreeze(): Boolean = recorder.hasLastFreeze()

    /* ---------------- плеер (эмуляция AVPlay, см. NativePlayer) ---------------- */

    @JavascriptInterface
    fun playerOpen(url: String) {
        player.open(url)
    }

    @JavascriptInterface
    fun playerSetLive(live: Boolean) {
        player.setLive(live)
    }

    @JavascriptInterface
    fun playerPrepare() {
        player.prepare()
    }

    @JavascriptInterface
    fun playerPlay() {
        player.play()
    }

    @JavascriptInterface
    fun playerPause() {
        player.pause()
    }

    @JavascriptInterface
    fun playerStop() {
        player.stop()
    }

    @JavascriptInterface
    fun playerClose() {
        player.close()
    }

    @JavascriptInterface
    fun playerSeek(ms: Long) {
        player.seekTo(ms)
    }

    @JavascriptInterface
    fun playerPosition(): Long = player.positionMs

    @JavascriptInterface
    fun playerDuration(): Long = player.durationMs

    /** JSON-массив всех дорожек текущего потока: [{type,index,language,extra_info}] */
    @JavascriptInterface
    fun playerTotalTracks(): String = player.totalTracksJson

    /** JSON-массив играющих дорожек: [{type,index,language,extra_info}] */
    @JavascriptInterface
    fun playerCurrentStreams(): String = player.currentStreamsJson

    /** {"width":1920,"height":1080} или пустая строка, пока размер кадра не известен. */
    @JavascriptInterface
    fun playerVideoSize(): String = player.videoSizeJson

    /** Кодек/декодер текущей звуковой дорожки (JSON) — значок в панели плеера. */
    @JavascriptInterface
    fun playerAudioInfo(): String = player.audioInfoJson

    /** Диагностика декодеров (JSON): FFmpeg, MediaCodec, текущий звук, последняя ошибка. */
    @JavascriptInterface
    fun playerDiagnostics(): String = player.diagnostics()

    @JavascriptInterface
    fun playerSelectTrack(type: String, index: Int): Boolean = player.selectTrack(type, index)

    @JavascriptInterface
    fun playerDisplayMethod(mode: String) {
        player.displayMethod(mode)
    }

    @JavascriptInterface
    fun setPreferredAudioLanguage(lang: String) {
        player.setPreferredAudioLanguage(lang)
    }

    /* ---------------- система ---------------- */

    @JavascriptInterface
    fun keepScreenOn(on: Boolean) {
        activity.runOnUiThread {
            if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    /** Полная перезагрузка веб-слоя после смены плейлиста/профиля на портале. */
    @JavascriptInterface
    fun reloadApp() {
        recorder.log("SYS", "reloadApp()")
        onReloadApp()
    }

    /** Скачать и установить обновление APK поверх приложения без потери настроек. */
    @JavascriptInterface
    fun installUpdate(url: String) {
        recorder.log("UPDATE", "installUpdate url=$url")
        updater.start(url)
    }

    /** Выход из приложения (BACK → «Да» в диалоге выхода). */
    @JavascriptInterface
    fun exit() {
        recorder.log("SYS", "exit()")
        activity.runOnUiThread { activity.finishAndRemoveTask() }
    }

    /** Открыть адрес снаружи: страница обновления, Play Store, RuStore, сайт поддержки. */
    @JavascriptInterface
    fun openUrl(url: String) {
        recorder.log("SYS", "openUrl url=$url")
        activity.runOnUiThread {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (e: Throwable) {
                Toast.makeText(activity, url, Toast.LENGTH_LONG).show()
            }
        }
    }

    @JavascriptInterface
    fun toast(text: String) {
        activity.runOnUiThread { Toast.makeText(activity, text, Toast.LENGTH_SHORT).show() }
    }

    companion object {
        fun detectTv(context: Context): Boolean {
            val pm = context.packageManager
            val leanback = pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
                pm.hasSystemFeature("android.software.leanback.only")
            val uiMode = (context.getSystemService(Context.UI_MODE_SERVICE) as? android.app.UiModeManager)
                ?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION
            val noTouch = !pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)
            return leanback || uiMode || noTouch
        }
    }
}
