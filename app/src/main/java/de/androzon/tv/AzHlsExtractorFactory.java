package de.androzon.tv;

import android.net.Uri;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.Format;
import androidx.media3.common.Metadata;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.util.TimestampAdjuster;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.analytics.PlayerId;
import androidx.media3.exoplayer.hls.DefaultHlsExtractorFactory;
import androidx.media3.exoplayer.hls.HlsExtractorFactory;
import androidx.media3.exoplayer.hls.HlsMediaChunkExtractor;
import androidx.media3.exoplayer.hls.HlsTrackMetadataEntry;
import androidx.media3.extractor.ExtractorInput;
import androidx.media3.extractor.text.SubtitleParser;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * Обёртка над {@link DefaultHlsExtractorFactory} для IPTV-потоков HLS (Flussonic, Astra, Nimble…).
 *
 * <p>Многие IPTV-серверы пишут в {@code #EXT-X-STREAM-INF} только видео-кодек
 * ({@code CODECS="avc1.640028"}), хотя внутри MPEG-TS сегментов ({@code tracks-v1a1/mono.m3u8})
 * мультиплексирован звук AAC/MP2/AC-3. Стандартный {@link DefaultHlsExtractorFactory} при
 * непустом {@code format.codecs} без {@code mp4a.*} выставляет
 * {@link DefaultTsPayloadReaderFactory#FLAG_IGNORE_AAC_STREAM}, из-за чего {@code TsExtractor}
 * целиком отбрасывает звуковую дорожку AAC и канал играет в полной тишине.
 *
 * <p>Сбрасываем {@code codecs} перед созданием TS-извлекателя для основных вариантов (а для
 * внешних аудио-рендиций гарантируем допуск AAC), чтобы все реальные элементарные потоки из PMT
 * доходили до декодера.
 */
@OptIn(markerClass = UnstableApi.class)
final class AzHlsExtractorFactory implements HlsExtractorFactory {

  static final int TS_FLAGS =
      DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
          | DefaultTsPayloadReaderFactory.FLAG_ENABLE_HDMV_DTS_AUDIO_STREAMS;

  private final DefaultHlsExtractorFactory delegate =
      new DefaultHlsExtractorFactory(TS_FLAGS, /* exposeCea608WhenMissingDeclarations= */ false);

  @Override
  public HlsMediaChunkExtractor createExtractor(
      Uri uri,
      Format format,
      @Nullable List<Format> muxedCaptionFormats,
      TimestampAdjuster timestampAdjuster,
      Map<String, List<String>> responseHeaders,
      ExtractorInput sniffingExtractorInput,
      PlayerId playerId)
      throws IOException {
    Format adjusted = adjustFormatForTs(format);
    return delegate.createExtractor(
        uri,
        adjusted,
        muxedCaptionFormats,
        timestampAdjuster,
        responseHeaders,
        sniffingExtractorInput,
        playerId);
  }

  @Override
  public HlsExtractorFactory setSubtitleParserFactory(
      SubtitleParser.Factory subtitleParserFactory) {
    delegate.setSubtitleParserFactory(subtitleParserFactory);
    return this;
  }

  @Override
  @SuppressWarnings("deprecation")
  public HlsExtractorFactory experimentalParseSubtitlesDuringExtraction(
      boolean parseSubtitlesDuringExtraction) {
    delegate.experimentalParseSubtitlesDuringExtraction(parseSubtitlesDuringExtraction);
    return this;
  }

  @Override
  public Format getOutputTextFormat(Format sourceFormat) {
    return delegate.getOutputTextFormat(sourceFormat);
  }

  private static Format adjustFormatForTs(Format format) {
    if (isExternalAudioRendition(format)) {
      String codecs = format.codecs;
      if (codecs != null
          && !MimeTypes.containsCodecsCorrespondingToMimeType(codecs, MimeTypes.AUDIO_AAC)) {
        return format.buildUpon().setCodecs(codecs + ",mp4a.40.2").build();
      }
      return format;
    }
    if (format.codecs != null) {
      return format.buildUpon().setCodecs(null).build();
    }
    return format;
  }

  private static boolean isExternalAudioRendition(Format format) {
    Metadata metadata = format.metadata;
    if (metadata == null) {
      return false;
    }
    for (int i = 0; i < metadata.length(); i++) {
      Metadata.Entry entry = metadata.get(i);
      if (entry instanceof HlsTrackMetadataEntry) {
        HlsTrackMetadataEntry hls = (HlsTrackMetadataEntry) entry;
        return hls.groupId != null
            && hls.variantInfos.isEmpty()
            && MimeTypes.isAudio(format.sampleMimeType);
      }
    }
    return false;
  }
}
