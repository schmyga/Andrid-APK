package de.androzon.tv

import android.view.KeyEvent

/**
 * Таблица клавиш: коды Android (KeyEvent.KEYCODE_*) → коды Tizen TV, которые
 * понимает веб-слой (js/ui.js, объект K). Стрелки, OK и цифры Android WebView
 * сам превращает в DOM-события, поэтому их сюда не включаем — см. MainActivity.
 */
object KeyCodes {

    // Tizen TV key codes (js/ui.js → K)
    const val ENTER = 13
    const val LEFT = 37
    const val UP = 38
    const val RIGHT = 39
    const val DOWN = 40
    const val BACK = 10009
    const val EXIT = 10182
    const val INFO = 457
    const val GUIDE = 458
    const val TOOLS = 10135
    const val PLAY = 415
    const val PAUSE = 19
    const val PLAYPAUSE = 10252
    const val STOP = 413
    const val FF = 417
    const val REW = 412
    const val CHUP = 427
    const val CHDN = 428
    const val RED = 403
    const val GREEN = 404
    const val YELLOW = 405
    const val BLUE = 406

    /** Клавиши «OK» на пультах и геймпадах — обрабатываются в MainActivity (длинное нажатие). */
    val OK_KEYS: Set<Int> = setOf(
        KeyEvent.KEYCODE_DPAD_CENTER,
        KeyEvent.KEYCODE_ENTER,
        KeyEvent.KEYCODE_NUMPAD_ENTER,
        KeyEvent.KEYCODE_BUTTON_A
    )

    /** Код Tizen для клавиши Android или null, если WebView сам переведёт её в DOM. */
    fun tizenCodeFor(keyCode: Int): Int? = when (keyCode) {
        KeyEvent.KEYCODE_PROG_RED -> RED
        KeyEvent.KEYCODE_PROG_GREEN -> GREEN
        KeyEvent.KEYCODE_PROG_YELLOW -> YELLOW
        KeyEvent.KEYCODE_PROG_BLUE -> BLUE
        KeyEvent.KEYCODE_INFO -> INFO
        KeyEvent.KEYCODE_GUIDE -> GUIDE
        KeyEvent.KEYCODE_MENU -> TOOLS
        KeyEvent.KEYCODE_SETTINGS -> BLUE
        KeyEvent.KEYCODE_MEDIA_PLAY -> PLAY
        KeyEvent.KEYCODE_MEDIA_PAUSE -> PAUSE
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> PLAYPAUSE
        KeyEvent.KEYCODE_MEDIA_STOP -> STOP
        KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> FF
        KeyEvent.KEYCODE_MEDIA_REWIND -> REW
        KeyEvent.KEYCODE_CHANNEL_UP, KeyEvent.KEYCODE_MEDIA_NEXT -> CHUP
        KeyEvent.KEYCODE_CHANNEL_DOWN, KeyEvent.KEYCODE_MEDIA_PREVIOUS -> CHDN
        KeyEvent.KEYCODE_ESCAPE, KeyEvent.KEYCODE_BUTTON_B -> BACK
        KeyEvent.KEYCODE_NUMPAD_0 -> '0'.code
        KeyEvent.KEYCODE_NUMPAD_1 -> '1'.code
        KeyEvent.KEYCODE_NUMPAD_2 -> '2'.code
        KeyEvent.KEYCODE_NUMPAD_3 -> '3'.code
        KeyEvent.KEYCODE_NUMPAD_4 -> '4'.code
        KeyEvent.KEYCODE_NUMPAD_5 -> '5'.code
        KeyEvent.KEYCODE_NUMPAD_6 -> '6'.code
        KeyEvent.KEYCODE_NUMPAD_7 -> '7'.code
        KeyEvent.KEYCODE_NUMPAD_8 -> '8'.code
        KeyEvent.KEYCODE_NUMPAD_9 -> '9'.code
        else -> null
    }
}
