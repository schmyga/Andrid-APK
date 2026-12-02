package de.androzon.tv;

import androidx.annotation.OptIn;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.common.util.Util;
import androidx.media3.datasource.DataSource;
import androidx.media3.exoplayer.drm.DrmSessionManagerProvider;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.upstream.CmcdConfiguration;
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.text.SubtitleParser;

/**
 * Фабрика источников: для HLS отключает {@code allowChunklessPreparation} и подключает
 * {@link AzHlsExtractorFactory}, для остальных типов (DASH, RTSP, прогрессивные TS/MKV/MP4…)
 * делегирует {@link DefaultMediaSourceFactory} с расширенными флагами MPEG-TS.
 *
 * <p>При {@code allowChunklessPreparation = true} (по умолчанию в Media3) вариант
 * {@code #EXT-X-STREAM-INF:…,CODECS="avc1.640028"} без объявленного аудио-кодека подготавливается
 * «без сегментов» только с видео-группой, а любой звук внутри {@code .ts} (AAC, AC-3, E-AC-3, MP2)
 * навсегда отбрасывается в {@code HlsSampleStreamWrapper}.
 */
@OptIn(markerClass = UnstableApi.class)
final class AzMediaSourceFactory implements MediaSource.Factory {

  private final DefaultMediaSourceFactory defaultFactory;
  private final HlsMediaSource.Factory hlsFactory;

  AzMediaSourceFactory(DataSource.Factory dataSourceFactory) {
    DefaultExtractorsFactory extractorsFactory =
        new DefaultExtractorsFactory()
            .setTsExtractorFlags(AzHlsExtractorFactory.TS_FLAGS)
            .setConstantBitrateSeekingEnabled(true);
    this.defaultFactory = new DefaultMediaSourceFactory(dataSourceFactory, extractorsFactory);
    this.hlsFactory =
        new HlsMediaSource.Factory(dataSourceFactory)
            .setAllowChunklessPreparation(false)
            .setExtractorFactory(new AzHlsExtractorFactory());
  }

  @Override
  public MediaSource.Factory setCmcdConfigurationFactory(
      CmcdConfiguration.Factory cmcdConfigurationFactory) {
    defaultFactory.setCmcdConfigurationFactory(cmcdConfigurationFactory);
    hlsFactory.setCmcdConfigurationFactory(cmcdConfigurationFactory);
    return this;
  }

  @Override
  public MediaSource.Factory setDrmSessionManagerProvider(
      DrmSessionManagerProvider drmSessionManagerProvider) {
    defaultFactory.setDrmSessionManagerProvider(drmSessionManagerProvider);
    hlsFactory.setDrmSessionManagerProvider(drmSessionManagerProvider);
    return this;
  }

  @Override
  public MediaSource.Factory setLoadErrorHandlingPolicy(
      LoadErrorHandlingPolicy loadErrorHandlingPolicy) {
    defaultFactory.setLoadErrorHandlingPolicy(loadErrorHandlingPolicy);
    hlsFactory.setLoadErrorHandlingPolicy(loadErrorHandlingPolicy);
    return this;
  }

  @Override
  @Deprecated
  @SuppressWarnings("deprecation")
  public MediaSource.Factory experimentalParseSubtitlesDuringExtraction(
      boolean parseSubtitlesDuringExtraction) {
    defaultFactory.experimentalParseSubtitlesDuringExtraction(parseSubtitlesDuringExtraction);
    hlsFactory.experimentalParseSubtitlesDuringExtraction(parseSubtitlesDuringExtraction);
    return this;
  }

  @Override
  public MediaSource.Factory setSubtitleParserFactory(
      SubtitleParser.Factory subtitleParserFactory) {
    defaultFactory.setSubtitleParserFactory(subtitleParserFactory);
    hlsFactory.setSubtitleParserFactory(subtitleParserFactory);
    return this;
  }

  @Override
  public int[] getSupportedTypes() {
    return defaultFactory.getSupportedTypes();
  }

  @Override
  public MediaSource createMediaSource(MediaItem mediaItem) {
    MediaItem.LocalConfiguration cfg = mediaItem.localConfiguration;
    if (cfg != null
        && Util.inferContentTypeForUriAndMimeType(cfg.uri, cfg.mimeType) == C.CONTENT_TYPE_HLS) {
      return hlsFactory.createMediaSource(mediaItem);
    }
    return defaultFactory.createMediaSource(mediaItem);
  }
}
