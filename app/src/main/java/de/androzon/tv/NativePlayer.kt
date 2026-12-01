package de.androzon.tv

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/**
 * Нативный плеер на Media3/ExoPlayer. Предоставляет тот же набор операций, что и
 * Tizen AVPlay, поэтому js/player.js работает без изменений через мост
 * (js/android.js → AndroidBridge → NativePlayer):
 *
 *   open(url) · prepare() · play() · pause() · stop() · close() · seekTo(ms)
 *   position() · duration() · totalTracks() · currentStreams() · videoSize()
 *   selectTrack(type, index) · displayMethod(mode)
 *
 * События уходят в JS через [emit]: prepared, prepareError, bufferingstart,
 * bufferingcomplete, currentplaytime, completed, error.
 *
 * Потоки: HLS (m3u8, в т.ч. archive/catchup), DASH (mpd), MPEG-TS, MP4/MKV/AVI/
 * MOV/WebM/FLV и прочие контейнеры через встроенные извлекатели; кодеки —
 * аппаратные декодеры устройства (H.264, H.265/HEVC, VP9, AV1 — всё, что
 * поддерживает приставка/телефон), 1080p/4K, 24/25/30/50/60 fps; несколько
 * аудиодорожек HLS/TS/MKV переключаются через selectTrack.
 *
 * Все методы можно вызывать с любого потока (мост JavaScript вызывает их со
 * своего потока) — команды публикуются в главный поток, а синхронные геттеры
 * читают снимки состояния, которые обновляются в главном потоке.
 */
@androidx.annotation.OptIn(UnstableApi::class)
class NativePlayer(
    context: Context,
    private val playerView: PlayerView,
    private val emit: (name: String, value: String?) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())

    /* ---- снимки состояния для синхронного моста (читаются с потока JavaBridge) ---- */
    @Volatile var positionMs: Long = 0; private set
    @Volatile var durationMs: Long = 0; private set
    @Volatile var totalTracksJson: String = "[]"; private set
    @Volatile var currentStreamsJson: String = "[]"; private set
    @Volatile var videoSizeJson: String = ""; private set

    /* ---- состояние главного потока ---- */
    private var trackRefs: List<TrackRef> = emptyList()
    private var prepared = false
    private var contentType = C.CONTENT_TYPE_OTHER
    private var fallbackDone = false
    private var currentUrl = ""
    private var tickerOn = false
    private var tickCount = 0

    /** Заголовки текущего потока (Basic-авторизация из user:pass@host). */
    @Volatile private var requestHeaders: Map<String, String> = emptyMap()

    private class TrackRef(val type: String, val groupIndex: Int, val trackIndex: Int)

    /* ---- сборка ExoPlayer ---- */

    private val httpFactory = DefaultHttpDataSource.Factory()
        .setUserAgent(USER_AGENT)
        .setAllowCrossProtocolRedirects(true)
        .setConnectTimeoutMs(CONNECT_TIMEOUT_MS)
        .setReadTimeoutMs(READ_TIMEOUT_MS)

    private val dataSourceFactory = ResolvingDataSource.Factory(
        DefaultDataSource.Factory(context, httpFactory)
    ) { dataSpec ->
        val headers = requestHeaders
        if (headers.isEmpty()) dataSpec else dataSpec.buildUpon().setHttpRequestHeaders(headers).build()
    }

    private val trackSelector = DefaultTrackSelector(context).apply {
        setParameters(
            buildUponParameters()
                // Как на Tizen: при нескольких дорожках предпочитаем русскую
                .setPreferredAudioLanguage(PREFERRED_AUDIO_LANGUAGE)
                // субтитры из потока сами не включаем — на Tizen их без запроса тоже нет
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        )
    }

    /* Системные декодеры; если выбранный декодер не заводится на потоке — ExoPlayer
       пробует следующий из списка (enableDecoderFallback). Когда в сборке есть модуль
       :ffmpeg (ffmpeg/README.md), его программные декодеры — запасные для форматов,
       которых нет в системе: MPEG audio L1/L2 (MP2), AC3/E-AC3, DTS, TrueHD, FLAC/ALAC… */
    private val renderersFactory = DefaultRenderersFactory(context)
        .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
        .setEnableDecoderFallback(true)

    private val loadControl = DefaultLoadControl.Builder()
        .setBufferDurationsMs(
            MIN_BUFFER_MS, MAX_BUFFER_MS,
            BUFFER_FOR_PLAYBACK_MS, BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS
        )
        .setPrioritizeTimeOverSizeThresholds(true)
        .build()

    val player: ExoPlayer = ExoPlayer.Builder(context, renderersFactory)
        .setTrackSelector(trackSelector)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(C.USAGE_MEDIA)
                .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                .build(),
            /* audio focus: при звонке/другом плеере звук приглушается или ставится на паузу */
            true
        )
        .setLoadControl(loadControl)
        .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
        .setSeekBackIncrementMs(SEEK_STEP_MS)
        .setSeekForwardIncrementMs(SEEK_STEP_MS)
        // во время воспроизведения не даём уснуть CPU и сети (телефон с погашенным экраном)
        .setWakeMode(C.WAKE_MODE_NETWORK)
        .build()

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            when (playbackState) {
                Player.STATE_BUFFERING -> emit("bufferingstart", null)
                Player.STATE_READY -> {
                    snapshotAll()
                    if (!prepared) {
                        prepared = true
                        emit("prepared", null)
                    }
                    emit("bufferingcomplete", null)
                }
                Player.STATE_ENDED -> emit("completed", null)
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.w(TAG, "player error ${error.errorCodeName}: ${error.message}")
            // Адрес без расширения могли принять не за тот тип контента —
            // одна попытка сыграть его как HLS (или наоборот, как обычный файл).
            if (!prepared && !fallbackDone && isContentTypeError(error)) {
                fallbackDone = true
                contentType = if (contentType == C.CONTENT_TYPE_HLS) C.CONTENT_TYPE_OTHER else C.CONTENT_TYPE_HLS
                setMediaAndPrepare()
                return
            }
            emit("error", tizenErrorName(error))
        }

        override fun onTracksChanged(tracks: Tracks) = snapshotTracks(tracks)

        override fun onVideoSizeChanged(videoSize: VideoSize) = snapshotSize(videoSize)
    }

    init {
        playerView.player = player
        playerView.useController = false
        playerView.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
        player.addListener(listener)
    }

    /* ---- команды (из моста) ---- */

    fun open(url: String) = main.post {
        currentUrl = stripUserInfo(url)
        prepared = false
        fallbackDone = false
        contentType = inferContentType(url)
        requestHeaders = basicAuthHeaders(url)
        positionMs = 0
        durationMs = 0
        videoSizeJson = ""
        totalTracksJson = "[]"
        currentStreamsJson = "[]"
        trackRefs = emptyList()
        startTicker()
        setMediaAndPrepare()
    }

    fun prepare() = main.post { player.prepare() }

    fun play() = main.post { player.play() }

    fun pause() = main.post { player.pause() }

    fun stop() = main.post {
        player.stop()
        stopTicker()
        positionMs = 0
        durationMs = 0
    }

    fun close() = main.post {
        player.clearMediaItems()
        stopTicker()
        positionMs = 0
        durationMs = 0
        videoSizeJson = ""
        totalTracksJson = "[]"
        currentStreamsJson = "[]"
        trackRefs = emptyList()
        prepared = false
    }

    fun seekTo(ms: Long) = main.post { if (prepared) player.seekTo(ms.coerceAtLeast(0)) }

    /** Язык дорожки по умолчанию (ISO 639-1/-2), например «ru». */
    fun setPreferredAudioLanguage(lang: String) = main.post {
        trackSelector.setParameters(
            trackSelector.buildUponParameters().setPreferredAudioLanguage(lang)
        )
    }

    /**
     * Выбор дорожки. [index] — позиция в плоском списке totalTracks():
     * сначала видео, затем аудио, затем субтитры (в порядке групп ExoPlayer).
     */
    fun selectTrack(type: String, index: Int): Boolean {
        if (index < 0) return false
        main.post {
            val ref = trackRefs.getOrNull(index) ?: return@post
            val trackType = when (ref.type) {
                "VIDEO" -> C.TRACK_TYPE_VIDEO
                "AUDIO" -> C.TRACK_TYPE_AUDIO
                "TEXT" -> C.TRACK_TYPE_TEXT
                else -> return@post
            }
            // тип из JS ('AUDIO') должен совпадать с типом дорожки по индексу
            if (type.isNotBlank() && !ref.type.equals(type, ignoreCase = true)) return@post
            val groups = player.currentTracks.groups
            val group = groups.getOrNull(ref.groupIndex) ?: return@post
            if (ref.trackIndex >= group.length) return@post
            val params = player.trackSelectionParameters.buildUpon()
                .setTrackTypeDisabled(trackType, false)
                .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, ref.trackIndex))
                .build()
            player.trackSelectionParameters = params
        }
        return true
    }

    /** Режим кадра: letterbox (оригинал) · full (растянуть) · auto (заполнить с обрезкой). */
    fun displayMethod(mode: String) = main.post {
        playerView.resizeMode = when (mode.lowercase(Locale.US)) {
            "full", "full_screen", "player_display_mode_full_screen" -> AspectRatioFrameLayout.RESIZE_MODE_FILL
            "auto", "auto_aspect_ratio", "player_display_mode_auto_aspect_ratio" -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
            else -> AspectRatioFrameLayout.RESIZE_MODE_FIT
        }
    }

    fun release() {
        main.post {
            stopTicker()
            playerView.player = null
            player.removeListener(listener)
            player.release()
        }
    }

    /* ---- внутреннее ---- */

    private fun setMediaAndPrepare() {
        val builder = MediaItem.Builder().setUri(currentUrl)
        when (contentType) {
            C.CONTENT_TYPE_HLS -> builder.setMimeType(MimeTypes.APPLICATION_M3U8)
            C.CONTENT_TYPE_DASH -> builder.setMimeType(MimeTypes.APPLICATION_MPD)
        }
        player.setMediaItem(builder.build(), true)
        player.prepare()
    }

    private fun startTicker() {
        if (tickerOn) return
        tickerOn = true
        tickCount = 0
        main.post(ticker)
    }

    private fun stopTicker() {
        tickerOn = false
        main.removeCallbacks(ticker)
    }

    private val ticker = object : Runnable {
        override fun run() {
            if (!tickerOn) return
            positionMs = player.currentPosition.coerceAtLeast(0)
            durationMs = if (player.duration == C.TIME_UNSET) 0 else player.duration.coerceAtLeast(0)
            if (++tickCount % 2 == 0) emit("currentplaytime", positionMs.toString())
            main.postDelayed(this, TICK_MS)
        }
    }

    private fun snapshotAll() {
        snapshotTracks(player.currentTracks)
        snapshotSize(player.videoSize)
        durationMs = if (player.duration == C.TIME_UNSET) 0 else player.duration.coerceAtLeast(0)
    }

    private fun snapshotTracks(tracks: Tracks) {
        val total = JSONArray()
        val current = JSONArray()
        val refs = ArrayList<TrackRef>()
        val groups = tracks.groups
        // группируем по типу: видео → аудио → субтитры, чтобы индексы были стабильными
        val order = listOf(C.TRACK_TYPE_VIDEO, C.TRACK_TYPE_AUDIO, C.TRACK_TYPE_TEXT)
        for (type in order) {
            for (g in 0 until groups.size) {
                val group = groups[g]
                if (group.type != type) continue
                for (t in 0 until group.length) {
                    val format = group.getTrackFormat(t)
                    val index = refs.size
                    val typeName = when (type) {
                        C.TRACK_TYPE_VIDEO -> "VIDEO"
                        C.TRACK_TYPE_AUDIO -> "AUDIO"
                        else -> "TEXT"
                    }
                    refs.add(TrackRef(typeName, g, t))
                    val info = JSONObject()
                    info.put("Width", format.width.takeIf { it > 0 } ?: JSONObject.NULL)
                    info.put("Height", format.height.takeIf { it > 0 } ?: JSONObject.NULL)
                    info.put("FrameRate", if (format.frameRate > 0f) format.frameRate.toInt() else JSONObject.NULL)
                    info.put("Codec", format.sampleMimeType ?: "")
                    info.put("Language", format.language ?: "")
                    info.put("Channels", format.channelCount.takeIf { it > 0 } ?: JSONObject.NULL)
                    info.put("SampleRate", format.sampleRate.takeIf { it > 0 } ?: JSONObject.NULL)
                    info.put("Label", format.label ?: "")
                    info.put("Bitrate", format.bitrate.takeIf { it > 0 } ?: JSONObject.NULL)
                    val item = JSONObject()
                    item.put("type", typeName)
                    item.put("index", index)
                    item.put("language", format.language ?: "")
                    item.put("extra_info", info.toString())
                    total.put(item)
                    if (group.isTrackSelected(t)) {
                        current.put(item)
                    }
                }
            }
        }
        trackRefs = refs
        totalTracksJson = total.toString()
        currentStreamsJson = current.toString()
    }

    private fun snapshotSize(videoSize: VideoSize) {
        if (videoSize.width <= 0 || videoSize.height <= 0) return
        val o = JSONObject()
        o.put("width", videoSize.width)
        o.put("height", videoSize.height)
        videoSizeJson = o.toString()
    }

    private fun isContentTypeError(e: PlaybackException): Boolean {
        if (e.errorCode in CONTENT_TYPE_ERRORS) return true
        var c: Throwable? = e.cause
        while (c != null) {
            val n = c.javaClass.name
            if (n.endsWith("ParserException") || n.endsWith("UnrecognizedInputFormatException")) return true
            c = c.cause
        }
        return false
    }

    /** Имя ошибки в терминах AVPlay — его разбирает avErrorText() в js/player.js. */
    private fun tizenErrorName(e: PlaybackException): String {
        val code = e.errorCode
        val name = when (code) {
            PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND,
            PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS -> "NO_SUCH_FILE"

            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
            PlaybackException.ERROR_CODE_IO_UNSPECIFIED -> "CONNECTION_FAILED"

            PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE,
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED,
            PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
            PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
            PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED,
            PlaybackException.ERROR_CODE_AUDIO_TRACK_OFFLOAD_INIT_FAILED,
            PlaybackException.ERROR_CODE_VIDEO_FRAME_PROCESSING_FAILED -> "NOT_SUPPORTED_FORMAT"

            else -> "PLAYBACK_ERROR"
        }
        val detail = StringBuilder()
        detail.append(e.errorCodeName ?: "")
        var msg: String? = e.message
        var c: Throwable? = e.cause
        var depth = 0
        while (msg.isNullOrBlank() && c != null && depth < 4) {
            msg = c.message
            c = c.cause
            depth++
        }
        if (!msg.isNullOrBlank()) detail.append(": ").append(msg.replace('\n', ' ').take(300))
        return "$name|$detail"
    }

    private fun inferContentType(url: String): Int {
        val path = runCatching { Uri.parse(url).path ?: "" }.getOrDefault("")
        val ext = path.lowercase(Locale.US).substringAfterLast('.', "")
        return when (ext) {
            "m3u8", "m3u" -> C.CONTENT_TYPE_HLS
            "mpd" -> C.CONTENT_TYPE_DASH
            "ts", "m2ts", "mts", "mp4", "m4v", "mkv", "webm", "avi", "mov", "flv", "mp3", "aac",
            "m4a", "ac3", "eac3", "wav", "ogg", "opus", "jpg", "png" -> C.CONTENT_TYPE_OTHER
            else -> if (HLS_HINT.containsMatchIn(url)) C.CONTENT_TYPE_HLS else C.CONTENT_TYPE_OTHER
        }
    }

    /** Basic-авторизация, записанная в адресе как http://user:pass@host/… */
    private fun basicAuthHeaders(url: String): Map<String, String> {
        return try {
            val uri = Uri.parse(url)
            val user = uri.userInfo ?: return emptyMap()
            if (!user.contains(':')) return emptyMap()
            val token = Base64.encodeToString(user.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
            mapOf("Authorization" to "Basic $token")
        } catch (e: Throwable) {
            emptyMap()
        }
    }

    private fun stripUserInfo(url: String): String {
        return try {
            val uri = Uri.parse(url)
            val userInfo = uri.userInfo ?: return url
            val host = uri.host ?: return url
            val authority = if (uri.port > 0) "$host:${uri.port}" else host
            // encodedAuthority() заменяет authority целиком — user:pass@ уходит из адреса
            uri.buildUpon().encodedAuthority(authority).build().toString()
        } catch (e: Throwable) {
            url
        }
    }

    companion object {
        private const val TAG = "AndrozonPlayer"

        /** Как на Tizen: русская дорожка предпочтительна при нескольких. */
        const val PREFERRED_AUDIO_LANGUAGE = "ru"

        /** Пусть провайдер видит обычный клиент, а не голый HttpURLConnection. */
        val USER_AGENT: String = "AndrozonTV/" + BuildConfig.WEB_VERSION + " (Android; de.androzon.tv)"

        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 30_000
        private const val TICK_MS = 500L
        private const val SEEK_STEP_MS = 30_000L

        // Буфер: быстрое включение канала (1,5 с до старта), но устойчивость к
        // скачкам сети (до 50 с вперед). Аналог setBufferingParam на Tizen.
        private const val MIN_BUFFER_MS = 15_000
        private const val MAX_BUFFER_MS = 50_000
        private const val BUFFER_FOR_PLAYBACK_MS = 1_500
        private const val BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS = 5_000

        /** HLS «без расширения»: те же признаки, что isHlsUrl() в js/player.js. */
        private val HLS_HINT = Regex("[?&](?:type|format|output|extension|ext|player)=(?:m3u8?|hls)(?:[&#]|$)", RegexOption.IGNORE_CASE)

        private val CONTENT_TYPE_ERRORS = setOf(
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED,
            PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE
        )
    }
}
