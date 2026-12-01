# AndrozonTV: R8/ProGuard. Минификация в релизе выключена (app/build.gradle.kts),
# правила оставлены на случай, если её включат: мост JavaScript ↔ Kotlin должен
# сохранить все @JavascriptInterface-методы, иначе веб-слой потеряет плеер и MAC.

-keepclassmembers class de.androzon.tv.AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface, *Annotation*
-keep class de.androzon.tv.** { *; }

# Media3 поставляет собственные consumer rules; дополнительных правил не нужно.
-dontwarn org.checkerframework.**
