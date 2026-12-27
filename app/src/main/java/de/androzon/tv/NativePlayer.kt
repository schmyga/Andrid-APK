package de.androzon.tv

import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Format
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
import androidx.media3.exoplayer.DecoderCounters
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.Renderer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.RendererCapabilities
import androidx.media3.exoplayer.audio.AudioRendererEventListener
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.MediaCodecAudioRenderer
import androidx.media3.exoplayer.mediacodec.MediaCodecRenderer
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.source.LoadEventInfo
import androidx.media3.exoplayer.source.MediaLoadData
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import android.os.Build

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
/** Порядок аудио-декодеров: true — для кодеков, которые умеет FFmpeg, аппаратный рендерер
 *  «отказывается» и звук идёт через FFmpeg; false — как решил бы трек-селектор (аппаратный первым,
 *  FFmpeg запасной). По умолчанию true на телефоне, false на ТВ; сторож звука может переключить. */
private object AudioPolicy {
    @Volatile var preferFfmpeg = false
}

@androidx.annotation.OptIn(UnstableApi::class)
class NativePlayer(
    context: Context,
    private val playerView: PlayerView,
    private val recorder: FlightRecorder? = null,
    private val emit: (name: String, value: String?) -> Unit
) {
    private val main = Handler(Looper.getMainLooper())
    private val appContext: Context = context.applicationContext

    /* ---- снимки состояния для синхронного моста (читаются с потока JavaBridge) ---- */
    @Volatile var positionMs: Long = 0; private set
    @Volatile var durationMs: Long = 0; private set
    @Volatile var totalTracksJson: String = "[]"; private set
    @Volatile var currentStreamsJson: String = "[]"; private set
    @Volatile var videoSizeJson: String = ""; private set
    /** Кодек/декодер текущей звуковой дорожки — значок «Формат: AC3 5.1 · FFmpeg» в панели. */
    @Volatile var audioInfoJson: String = ""; private set
    /** Последняя ошибка плеера (код + текст) — для диагностики в настройках. */
    @Volatile var lastError: String = ""; private set
    /** Имя аппаратного аудио-декодера, созданного MediaCodec-рендерером (из AnalyticsListener). */
    @Volatile private var audioDecoderName: String = ""
    /** Счётчики аудио-декодера (onAudioEnabled) и «звук реально пошёл» (позиция AudioSink растёт). */
    @Volatile private var audioCounters: DecoderCounters? = null
    @Volatile private var audioAdvancing = false
    /** Что сделал сторож звука (диагностика): причина и переключение порядка декодеров. */
    @Volatile private var audioWatchdogNote: String = ""
    private var policyFlipped = false
    private var watchdogRetries = 0
    private val tvDevice: Boolean = isTv(context)

    /* ---- состояние главного потока ---- */
    private var trackRefs: List<TrackRef> = emptyList()
    private var prepared = false
    private var contentType = C.CONTENT_TYPE_OTHER
    private var fallbackDone = false
    private var isLiveHint = true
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

    /* Декодеры: системные (MediaCodec); если выбранный декодер не заводится на потоке —
       ExoPlayer пробует следующий из списка (enableDecoderFallback). Когда в сборке есть
       модуль :ffmpeg (ffmpeg/README.md), его программные декодеры подключаются тоже:
       MP2, AC3/E-AC3, DTS, TrueHD, FLAC/ALAC, AAC, MP3… На ТВ-приставке звук идёт
       сначала через MediaCodec (там нужен passthrough Dolby/DTS в HDMI-ресивер),
       а FFmpeg — запасной. На телефоне и планшете passthrough нет, поэтому звук
       сначала декодирует FFmpeg (как VLC/SmartIPTV: «всё играет»), а MediaCodec —
       запасной; видео в обоих случаях — сначала MediaCodec. */
    private val renderersFactory = AzRenderersFactory(context, tvDevice)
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
        .setMediaSourceFactory(AzMediaSourceFactory(dataSourceFactory))
        .setSeekBackIncrementMs(SEEK_STEP_MS)
        .setSeekForwardIncrementMs(SEEK_STEP_MS)
        // во время воспроизведения не даём уснуть CPU и сети (телефон с погашенным экраном)
        .setWakeMode(C.WAKE_MODE_NETWORK)
        .build()

    /* Какой аппаратный декодер реально создан для звука (c2.android.aac.decoder,
       OMX.google.ac3.decoder …) — FFmpeg-рендерер событий не шлёт, для него
       показываем просто «FFmpeg». */
    private val audioDecoderListener = object : AnalyticsListener {
        override fun onAudioDecoderInitialized(
            eventTime: AnalyticsListener.EventTime,
            decoderName: String,
            initializedTimestampMs: Long,
            initializationDurationMs: Long
        ) {
            audioDecoderName = decoderName
            recorder?.log("PLAYER", "audioDecoder=$decoderName init=${initializationDurationMs}ms")
        }

        override fun onVideoDecoderInitialized(
            eventTime: AnalyticsListener.EventTime,
            decoderName: String,
            initializedTimestampMs: Long,
            initializationDurationMs: Long
        ) {
            recorder?.log("PLAYER", "videoDecoder=$decoderName init=${initializationDurationMs}ms")
        }

        override fun onAudioEnabled(eventTime: AnalyticsListener.EventTime, decoderCounters: DecoderCounters) {
            audioCounters = decoderCounters
            audioAdvancing = false
        }

        /* AudioSink начал выдавать кадры в динамик — единственный надёжный признак того,
           что звук есть (декодер может «работать» и молчать). */
        override fun onAudioPositionAdvancing(eventTime: AnalyticsListener.EventTime, playoutStartSystemTimeMs: Long) {
            audioAdvancing = true
            recorder?.log("PLAYER", "audioAdvancing=true")
        }

        override fun onDroppedVideoFrames(
            eventTime: AnalyticsListener.EventTime,
            droppedFrames: Int,
            elapsedMs: Long
        ) {
            if (droppedFrames > 0) {
                recorder?.log("PLAYER", "droppedFrames=$droppedFrames in ${elapsedMs}ms")
            }
        }

        override fun onLoadError(
            eventTime: AnalyticsListener.EventTime,
            loadEventInfo: LoadEventInfo,
            mediaLoadData: MediaLoadData,
            error: IOException,
            wasCanceled: Boolean
        ) {
            recorder?.log(
                "HLS-NET",
                "loadError dataType=${mediaLoadData.dataType} canceled=$wasCanceled " +
                    "dur=${loadEventInfo.loadDurationMs}ms bytes=${loadEventInfo.bytesLoaded} " +
                    "uri=${loadEventInfo.uri} err=${error.javaClass.simpleName}: ${error.message}"
            )
        }
    }

    init {
        player.addAnalyticsListener(audioDecoderListener)
        AudioPolicy.preferFfmpeg = !tvDevice
    }

    private val listener = object : Player.Listener {
        override fun onPlaybackStateChanged(playbackState: Int) {
            when (playbackState) {
                Player.STATE_IDLE -> recorder?.log("PLAYER", "state=IDLE")
                Player.STATE_BUFFERING -> {
                    recorder?.log("PLAYER", "state=BUFFERING pos=${player.currentPosition}ms")
                    emit("bufferingstart", null)
                }
                Player.STATE_READY -> {
                    snapshotAll()
                    recorder?.log(
                        "PLAYER",
                        "state=READY first=${!prepared} pos=${player.currentPosition}ms dur=${player.duration}ms audio=$audioInfoJson"
                    )
                    if (!prepared) {
                        prepared = true
                        emit("prepared", null)
                        armAudioWatchdog()
                    }
                    emit("bufferingcomplete", null)
                }
                Player.STATE_ENDED -> {
                    recorder?.log("PLAYER", "state=ENDED pos=${player.currentPosition}ms")
                    emit("completed", null)
                }
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.w(TAG, "player error ${error.errorCodeName}: ${error.message}")
            recorder?.log(
                "PLAYER-ERR",
                "code=${error.errorCodeName} msg=${error.message} " +
                    "cause=${error.cause?.javaClass?.simpleName}: ${error.cause?.message} url=$currentUrl"
            )
            lastError = tizenErrorName(error)
            // Адрес без расширения могли принять не за тот тип контента —
            // одна попытка сыграть его как HLS (или наоборот, как обычный файл).
            if (!prepared && !fallbackDone && isContentTypeError(error)) {
                fallbackDone = true
                contentType = if (contentType == C.CONTENT_TYPE_HLS) C.CONTENT_TYPE_OTHER else C.CONTENT_TYPE_HLS
                recorder?.log("PLAYER", "retrying contentType=$contentType for $currentUrl")
                setMediaAndPrepare()
                return
            }
            emit("error", tizenErrorName(error))
        }

        override fun onTracksChanged(tracks: Tracks) = snapshotTracks(tracks)

        override fun onVideoSizeChanged(videoSize: VideoSize) {
            if (videoSize.width > 0 && videoSize.height > 0) {
                recorder?.log("PLAYER", "videoSize=${videoSize.width}x${videoSize.height}")
            }
            snapshotSize(videoSize)
        }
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
        isLiveHint = true
        contentType = inferContentType(url)
        requestHeaders = basicAuthHeaders(url)
        recorder?.log("PLAYER", "open contentType=$contentType url=$currentUrl")
        positionMs = 0
        durationMs = 0
        videoSizeJson = ""
        totalTracksJson = "[]"
        currentStreamsJson = "[]"
        audioInfoJson = ""
        lastError = ""
        audioDecoderName = ""
        audioCounters = null
        audioAdvancing = false
        audioWatchdogNote = ""
        policyFlipped = false
        watchdogRetries = 0
        main.removeCallbacks(audioWatchdog)
        AudioPolicy.preferFfmpeg = !tvDevice
        player.stop()
        player.clearMediaItems()
        player.volume = 1f
        trackRefs = emptyList()
        startTicker()
    }

    fun setLive(live: Boolean) = main.post {
        isLiveHint = live
        recorder?.log("PLAYER", "setLive=$live")
    }

    fun prepare() = main.post {
        recorder?.log("PLAYER", "prepare live=$isLiveHint url=$currentUrl")
        setMediaAndPrepare()
    }

    fun play() = main.post {
        recorder?.log("PLAYER", "play()")
        player.play()
    }

    fun pause() = main.post {
        recorder?.log("PLAYER", "pause()")
        player.pause()
    }

    fun stop() = main.post {
        recorder?.log("PLAYER", "stop()")
        player.stop()
        stopTicker()
        main.removeCallbacks(audioWatchdog)
        positionMs = 0
        durationMs = 0
    }

    fun close() = main.post {
        recorder?.log("PLAYER", "close()")
        player.clearMediaItems()
        stopTicker()
        main.removeCallbacks(audioWatchdog)
        positionMs = 0
        durationMs = 0
        videoSizeJson = ""
        totalTracksJson = "[]"
        currentStreamsJson = "[]"
        trackRefs = emptyList()
        prepared = false
    }

    fun seekTo(ms: Long) = main.post {
        recorder?.log("PLAYER", "seekTo(${ms}ms) prepared=$prepared")
        if (prepared) player.seekTo(ms.coerceAtLeast(0))
    }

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
        if (isLiveHint) {
            player.setMediaItem(builder.build(), true)
        } else {
            // Архив M3U (?utc=…&lutc=nowUnix, timeshift_abs-…) часто идёт без #EXT-X-ENDLIST:
            // C.TIME_UNSET прыгнул бы в конец окна (прямой эфир) вместо начала передачи (0 мс).
            player.setMediaItem(builder.build(), positionMs.coerceAtLeast(0L))
        }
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
        /* при close()/stop() приходит пустой список групп — сохраняем снимок последнего потока для диагностики в настройках */
        if (!prepared && groups.isEmpty()) return
        snapshotAudioInfo(tracks)
    }

    /* ---- звук: чем декодируется текущая дорожка ---- */

    private fun snapshotAudioInfo(tracks: Tracks) {
        val o = JSONObject()
        var picked: Format? = null
        var hasAudio = false
        var selected = false
        var videoCount = 0
        val groups = tracks.groups
        for (g in 0 until groups.size) {
            val group = groups[g]
            if (group.type == C.TRACK_TYPE_VIDEO) { videoCount += group.length; continue }
            if (group.type != C.TRACK_TYPE_AUDIO) continue
            for (t in 0 until group.length) {
                hasAudio = true
                val f = group.getTrackFormat(t)
                if (group.isTrackSelected(t)) {
                    if (!selected) { selected = true; picked = f }
                } else if (picked == null) picked = f
            }
        }
        val f = picked
        if (f != null) {
            o.put("mime", f.sampleMimeType ?: "")
            o.put("codec", codecShort(f.sampleMimeType))
            o.put("channels", f.channelCount.takeIf { it > 0 } ?: JSONObject.NULL)
            o.put("sampleRate", f.sampleRate.takeIf { it > 0 } ?: JSONObject.NULL)
            o.put("language", f.language ?: "")
        } else {
            o.put("mime", "")
            o.put("codec", "")
        }
        o.put("videoTracks", videoCount)
        /* selected=false при наличии аудиогрупп: ни один рендерер не поддерживает формат — звук не идёт */
        o.put("selected", !hasAudio || selected)
        val list = JSONArray()
        for (g in 0 until groups.size) {
            val group = groups[g]
            if (group.type != C.TRACK_TYPE_AUDIO) continue
            for (t in 0 until group.length) {
                val tf = group.getTrackFormat(t)
                val sup = try {
                    when (group.getTrackSupport(t)) {
                        C.FORMAT_HANDLED -> "handled"
                        C.FORMAT_UNSUPPORTED_TYPE -> "unsupported-type"
                        C.FORMAT_UNSUPPORTED_SUBTYPE -> "unsupported-subtype"
                        C.FORMAT_UNSUPPORTED_DRM -> "unsupported-drm"
                        else -> "exceeds-capabilities"
                    }
                } catch (e: Throwable) { "?" }
                val one = JSONObject()
                one.put("mime", tf.sampleMimeType ?: "")
                one.put("codecs", tf.codecs ?: "")
                one.put("channels", tf.channelCount.takeIf { it > 0 } ?: JSONObject.NULL)
                one.put("sampleRate", tf.sampleRate.takeIf { it > 0 } ?: JSONObject.NULL)
                one.put("language", tf.language ?: "")
                one.put("selected", group.isTrackSelected(t))
                one.put("support", sup)
                list.put(one)
            }
        }
        o.put("tracks", list)
        val dec = activeAudioDecoder()
        o.put("renderer", dec.first)
        o.put("decoder", dec.second)
        audioInfoJson = o.toString()
    }

    /** Активный аудио-рендерер (состояние ≠ disabled) и имя его декодера. */
    private fun activeAudioDecoder(): Pair<String, String> {
        try {
            val n = player.rendererCount
            for (i in 0 until n) {
                val r: Renderer = player.getRenderer(i)
                if (r.trackType != C.TRACK_TYPE_AUDIO) continue
                val state = try { r.state } catch (e: Throwable) { Renderer.STATE_DISABLED }
                if (state == Renderer.STATE_DISABLED) continue
                val cls = r.javaClass.simpleName
                val kind = if (cls.contains("Ffmpeg", true)) "ffmpeg" else "mediacodec"
                if (r is MediaCodecRenderer) return Pair(kind, audioDecoderName)
                return Pair(kind, "")
            }
        } catch (e: Throwable) {
        }
        return Pair("", "")
    }

    /* ---- сторож звука ----
     * Дорожка в потоке есть, рендерер включён, но через несколько секунд после старта ни один
     * кадр не дошёл до динамика (позиция AudioSink не растёт) — значит, выбранный декодер
     * на этом потоке молчит. Меняем порядок декодеров (FFmpeg ↔ MediaCodec) и перечитываем
     * тот же поток; один раз на open(). */
    private val audioWatchdog = Runnable { checkAudioRunning() }

    private fun armAudioWatchdog() {
        main.removeCallbacks(audioWatchdog)
        audioAdvancing = false
        watchdogRetries = 0
        main.postDelayed(audioWatchdog, AUDIO_WATCH_MS)
    }

    private fun hasAudioTrack(): Boolean {
        val groups = player.currentTracks.groups
        for (g in 0 until groups.size) {
            if (groups[g].type == C.TRACK_TYPE_AUDIO && groups[g].length > 0) return true
        }
        return false
    }

    private fun checkAudioRunning() {
        if (!prepared || policyFlipped) return
        if (!hasAudioTrack()) {
            audioWatchdogNote = if (player.videoSize.width > 0) "звуковой дорожки в потоке нет" else ""
            return
        }
        if (player.playbackState != Player.STATE_READY || !player.playWhenReady) {
            // ещё буферизует или на паузе — проверим позже (не более двух раз)
            if (watchdogRetries++ < 2) main.postDelayed(audioWatchdog, AUDIO_WATCH_MS)
            return
        }
        if (audioAdvancing) { audioWatchdogNote = ""; return }
        val counters = audioCounters
        try { counters?.ensureUpdated() } catch (e: Throwable) { }
        val rendered = counters?.renderedOutputBufferCount ?: 0
        if (rendered > 0 && watchdogRetries++ < 2) {
            main.postDelayed(audioWatchdog, 3_000L)
            return
        }
        val active = activeAudioDecoder().first.isNotEmpty()
        val reason = when {
            !active -> "нет поддерживающего рендерера"
            rendered > 0 -> "выход звука молчит"
            else -> "декодер молчит"
        }
        flipAudioPolicy(reason)
    }

    private fun flipAudioPolicy(reason: String) {
        policyFlipped = true
        if (!AudioPolicy.preferFfmpeg && !AzMediaCodecAudioRenderer.ffmpegAvailable()) {
            audioWatchdogNote = "$reason → альтернатив нет (FFmpeg нет в сборке)"
            Log.w(TAG, "audio watchdog: $reason, but FFmpeg is unavailable")
            recorder?.log("AUDIO-WD", "reason=$reason -> no FFmpeg available")
            return
        }
        val from = if (AudioPolicy.preferFfmpeg) "FFmpeg" else "MediaCodec"
        AudioPolicy.preferFfmpeg = !AudioPolicy.preferFfmpeg
        val to = if (AudioPolicy.preferFfmpeg) "FFmpeg" else "MediaCodec"
        audioWatchdogNote = "$reason → $from → $to"
        Log.w(TAG, "audio watchdog: $reason, audio decoders $from -> $to, restarting")
        recorder?.log("AUDIO-WD", "reason=$reason flip $from -> $to")
        val item = player.currentMediaItem ?: return
        val live = try { player.isCurrentMediaItemLive } catch (e: Throwable) { false }
        val pos = player.currentPosition.coerceAtLeast(0)
        val wasPlaying = player.playWhenReady
        if (live) player.setMediaItem(item, true) else player.setMediaItem(item, pos)
        player.prepare()
        player.playWhenReady = wasPlaying
    }

    private fun snapshotSize(videoSize: VideoSize) {
        if (videoSize.width <= 0 || videoSize.height <= 0) return
        val o = JSONObject()
        o.put("width", videoSize.width)
        o.put("height", videoSize.height)
        videoSizeJson = o.toString()
    }

    private fun codecShort(mime: String?): String {
        val m = (mime ?: "").lowercase(Locale.US)
        return when {
            m == "audio/ac3" -> "AC3"
            m == "audio/eac3" || m == "audio/eac3-joc" -> "E-AC3"
            m == "audio/ac4" -> "AC-4"
            m == "audio/mpeg-l1" -> "MP1"
            m == "audio/mpeg-l2" -> "MP2"
            m == "audio/mpeg" -> "MP3"
            m == "audio/mp4a-latm" || m == "audio/aac" -> "AAC"
            m == "audio/vnd.dts" -> "DTS"
            m == "audio/vnd.dts.hd; variant=lbr" -> "DTS Express"
            m.startsWith("audio/vnd.dts") -> "DTS-HD"
            m == "audio/opus" -> "Opus"
            m == "audio/vorbis" -> "Vorbis"
            m == "audio/flac" -> "FLAC"
            m == "audio/alac" -> "ALAC"
            m == "audio/amr-wb" -> "AMR-WB"
            m == "audio/amr-nb" -> "AMR-NB"
            m == "audio/truehd" -> "TrueHD"
            m.startsWith("audio/g711") || m == "audio/raw" || m.startsWith("audio/pcm") -> "PCM"
            m == "audio/wma" || m == "audio/x-ms-wma" -> "WMA"
            mime.isNullOrBlank() -> ""
            else -> (mime ?: "").substringAfter("audio/").uppercase(Locale.US).take(12)
        }
    }

    /**
     * Диагностика для экрана настроек: есть ли модуль FFmpeg и какие декодеры
     * он собрал, какие звуковые форматы умеет аппарат (MediaCodec), что играет
     * сейчас и какая была последняя ошибка. Вызывается из потока моста —
     * только чтение снимков и списков декодеров, к плееру не обращается.
     */
    fun diagnostics(): String {
        val o = JSONObject()
        o.put("version", BuildConfig.WEB_VERSION)
        o.put("device", Build.MODEL + " · Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")")
        val tv = isTv(appContext)
        o.put("tv", tv)
        o.put("audioPolicy", if (AudioPolicy.preferFfmpeg) "ffmpeg-first" else "mediacodec-first")
        o.put("audioWatchdog", audioWatchdogNote)
        o.put("audioAdvancing", audioAdvancing)
        o.put("audioRendered", try { val c = audioCounters; c?.ensureUpdated(); c?.renderedOutputBufferCount ?: 0 } catch (e: Throwable) { 0 })
        var ffOk = false
        var ffVersion = ""
        val dec = JSONObject()
        try {
            val cls = Class.forName("androidx.media3.decoder.ffmpeg.FfmpegLibrary")
            ffOk = cls.getMethod("isAvailable").invoke(null) as Boolean
            if (ffOk) ffVersion = cls.getMethod("getVersion").invoke(null) as String
            val sup = cls.getMethod("supportsFormat", String::class.java)
            val probeMimes = listOf(
                "mp3" to MimeTypes.AUDIO_MPEG,
                "mp2" to MimeTypes.AUDIO_MPEG_L2,
                "ac3" to MimeTypes.AUDIO_AC3,
                "eac3" to MimeTypes.AUDIO_E_AC3,
                "dca" to MimeTypes.AUDIO_DTS,
                "truehd" to MimeTypes.AUDIO_TRUEHD,
                "aac" to MimeTypes.AUDIO_AAC,
                "flac" to MimeTypes.AUDIO_FLAC,
                "alac" to MimeTypes.AUDIO_ALAC,
                "opus" to MimeTypes.AUDIO_OPUS,
                "vorbis" to MimeTypes.AUDIO_VORBIS,
                "pcm_mulaw" to MimeTypes.AUDIO_MLAW,
                "pcm_alaw" to MimeTypes.AUDIO_ALAW
            )
            for ((name, mime) in probeMimes) {
                dec.put(name, ffOk && (sup.invoke(null, mime) as Boolean))
            }
        } catch (e: Throwable) {
            o.put("ffmpegError", e.toString())
        }
        o.put("ffmpeg", ffOk)
        o.put("ffmpegVersion", ffVersion)
        o.put("ffmpegDecoders", dec)
        val mc = JSONObject()
        for (mime in listOf("audio/ac3", "audio/eac3", "audio/mpeg-L2", "audio/vnd.dts", MimeTypes.AUDIO_AAC)) {
            try {
                val names = JSONArray()
                for (info in MediaCodecUtil.getDecoderInfos(mime, false, false)) names.put(info.name)
                mc.put(mime, names)
            } catch (e: Throwable) {
                mc.put(mime, JSONArray())
            }
        }
        o.put("mediaCodec", mc)
        o.put("audioInfo", try { JSONObject(audioInfoJson.ifEmpty { "{}" }) } catch (e: Throwable) { JSONObject() })
        o.put("lastError", lastError)
        return o.toString()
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

    /** ТВ-приставка (Android TV) — режим UiMode «television» или отсутствие сенсорного экрана. */
    private fun isTv(ctx: Context): Boolean {
        val um = ctx.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        if (um?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION) return true
        val pm = ctx.packageManager
        return !pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN) ||
            pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
    }

    /** Фабрика рендереров: на телефоне звук идёт через FFmpeg для всех форматов,
        которые он декодирует; аппаратный декодер — запасной. */
    @androidx.annotation.OptIn(UnstableApi::class)
    private class AzRenderersFactory(ctx: Context, private val ffmpegAudioFirst: Boolean) :
        DefaultRenderersFactory(ctx) {
        override fun buildAudioRenderers(
            context: Context,
            extensionRendererMode: Int,
            mediaCodecSelector: MediaCodecSelector,
            enableDecoderFallback: Boolean,
            audioSink: AudioSink,
            eventHandler: Handler,
            eventListener: AudioRendererEventListener,
            out: ArrayList<Renderer>
        ) {
            super.buildAudioRenderers(
                context, extensionRendererMode, mediaCodecSelector, enableDecoderFallback,
                audioSink, eventHandler, eventListener, out
            )
            val ffIndex = out.indexOfFirst { it.javaClass.name.contains("Ffmpeg", ignoreCase = true) }
            if (!ffmpegAudioFirst || ffIndex < 0) return   // модуля FFmpeg нет в сборке — как было
            /* Трек-селектор Media3 всегда предпочитает аппаратный декодер
               (usesPrimaryDecoder/usesHardwareAcceleration в AudioTrackInfo), поэтому
               одним порядком рендереров FFmpeg не выбрать: для форматов, которые он
               декодирует, аппаратный аудио-рендерер «не умеет». Иначе выходило
               «AAC · c2.aac.decoder» — а звук на таких потоках молчит. */
            val mcIndex = out.indexOfFirst { it is MediaCodecAudioRenderer }
            if (mcIndex >= 0) {
                out[mcIndex] = AzMediaCodecAudioRenderer(
                    context, mediaCodecSelector, enableDecoderFallback, eventHandler, eventListener, audioSink
                )
            }
            val ff = out.removeAt(ffIndex)
            out.add(0, ff)
            Log.i("AndrozonPlayer", "audio: FFmpeg first (phone) for " + AzMediaCodecAudioRenderer.FFMPEG_CODECS.keys.joinToString(" ") +
                "; handles: " + AzMediaCodecAudioRenderer.FFMPEG_CODECS.keys.filter { AzMediaCodecAudioRenderer.ffmpegHandles(it) }.joinToString(" "))
        }
    }

    /** Аппаратный звук: для кодеков из FFmpeg-модуля отвечает «формат не поддерживается». */
    @androidx.annotation.OptIn(UnstableApi::class)
    private class AzMediaCodecAudioRenderer(
        context: Context,
        mediaCodecSelector: MediaCodecSelector,
        enableDecoderFallback: Boolean,
        eventHandler: Handler?,
        eventListener: AudioRendererEventListener?,
        audioSink: AudioSink
    ) : MediaCodecAudioRenderer(
        context, mediaCodecSelector, enableDecoderFallback, eventHandler, eventListener, audioSink
    ) {
        override fun supportsFormat(mediaCodecSelector: MediaCodecSelector, format: Format): Int {
            val mime = format.sampleMimeType?.lowercase(Locale.US) ?: ""
            if (mime.isNotEmpty() && AudioPolicy.preferFfmpeg && ffmpegHandles(mime)) {
                return RendererCapabilities.create(C.FORMAT_UNSUPPORTED_SUBTYPE)
            }
            return super.supportsFormat(mediaCodecSelector, format)
        }

        companion object {
            /* MIME → имя декодера FFmpeg (как в FfmpegAudioRenderer.getCodecName) */
            val FFMPEG_CODECS: Map<String, String> = mapOf(
                "audio/aac" to "aac", "audio/mp4a-latm" to "aac",
                "audio/mpeg" to "mp3", "audio/mpeg-l1" to "mp3", "audio/mpeg-l2" to "mp3",
                "audio/ac3" to "ac3", "audio/eac3" to "eac3", "audio/eac3-joc" to "eac3",
                "audio/vnd.dts" to "dca", "audio/vnd.dts.hd" to "dca",
                "audio/truehd" to "mlp",
                "audio/flac" to "flac", "audio/alac" to "alac",
                "audio/opus" to "opus", "audio/vorbis" to "vorbis",
                "audio/amr-nb" to "amrnb", "audio/amr-wb" to "amrwb",
                "audio/g711-alaw" to "pcm_alaw", "audio/g711-mlaw" to "pcm_mulaw"
            )
            private val cache = ConcurrentHashMap<String, Boolean>()

            /** Ровно критерий FfmpegAudioRenderer — FfmpegLibrary.supportsFormat(mime): модуль в
             * сборке и в нём есть декодер именно для этого MIME. Например, AAC LATM/LOAS модуль
             * не декодирует — тогда дорожка должна остаться за MediaCodec, а не остаться без
             * рендерера вовсе (иначе видео идёт, а звука нет). */
            fun ffmpegHandles(mime: String): Boolean {
                return cache.getOrPut(mime) {
                    try {
                        val cls = Class.forName("androidx.media3.decoder.ffmpeg.FfmpegLibrary")
                        val available = cls.getMethod("isAvailable").invoke(null) as Boolean
                        available && (cls.getMethod("supportsFormat", String::class.java).invoke(null, mime) as Boolean)
                    } catch (e: Throwable) {
                        false
                    }
                }
            }

            /** Есть хоть какой-то программный декодер FFmpeg (альтернатива для сторожа). */
            fun ffmpegAvailable(): Boolean {
                if (cache[MimeTypes.AUDIO_AAC] == null) ffmpegHandles(MimeTypes.AUDIO_AAC)
                if (cache["audio/ac3"] == null) ffmpegHandles("audio/ac3")
                if (cache["audio/mpeg"] == null) ffmpegHandles("audio/mpeg")
                return (cache[MimeTypes.AUDIO_AAC] == true) || (cache["audio/ac3"] == true) || (cache["audio/mpeg"] == true)
            }
        }
    }

    companion object {
        private const val TAG = "AndrozonPlayer"

        /** Столько секунд после старта ждём первый кадр звука, прежде чем менять декодер. */
        private const val AUDIO_WATCH_MS = 5_000L

        /** Как на Tizen: русская дорожка предпочтительна при нескольких. */
        const val PREFERRED_AUDIO_LANGUAGE = "ru"

        /** Пусть провайдер видит обычный клиент, а не голый HttpURLConnection. */
        val USER_AGENT: String = "AndrozonTV/" + BuildConfig.WEB_VERSION + " (Android; de.androzon.tv)"

        private const val CONNECT_TIMEOUT_MS = 10_000
        private const val READ_TIMEOUT_MS = 20_000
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
