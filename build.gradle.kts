// Корневой файл сборки AndrozonTV для Android (телефон + ТВ-приставка).
// Плагины объявлены здесь и применяются в :app (см. gradle/libs.versions.toml).
plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false   // модуль :ffmpeg (см. ffmpeg/README.md)
    alias(libs.plugins.kotlin.android) apply false
}
