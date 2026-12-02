package de.androzon.tv

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import android.provider.Settings
import java.io.File
import java.net.NetworkInterface
import java.util.Locale
import java.util.UUID

/**
 * Адрес устройства для привязки на портале (аналог webapis.network.getMac / productinfo.getDuid на Tizen).
 *
 * MAC. Начиная с Android 6 система не отдаёт сторонним приложениям Wi-Fi MAC
 * (вместо него 02:00:00:00:00:00). MAC Ethernet (eth0…) на приставках доступен
 * через NetworkInterface.getHardwareAddress() — это и есть «реальный MAC
 * приставки», который видит роутер и который вносит провайдер. Источники по
 * приоритету: NetworkInterface (eth*, затем любые другие, кроме lo), затем
 * /sys/class/net/<if>/address, затем WifiManager (работает на старых прошивках).
 *
 * ID. Если MAC недоступен (телефон, Wi-Fi), приложение показывает стабильный ID
 * вида «ID-XXXXXXXXXXXXXXXX»: берётся ANDROID_ID (не меняется при переустановке
 * приложения с той же подписью), при его отсутствии генерируется UUID. Первый
 * полученный ID запоминается в SharedPreferences и больше не меняется — так
 * привязка «прилипает» к приложению, как номер устройства. Портал принимает
 * и MAC, и ID (api.php?mac=…&id=…) и находит устройство по любому из них.
 */
class DeviceAddress(private val context: Context) {

    data class Address(val mac: String, val id: String, val macSource: String, val model: String)

    private val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    @Volatile
    private var cached: Address = detect()

    val current: Address get() = cached

    /** Пересчитать адрес (вызывается при смене сети: кабель могли воткнуть позже старта). */
    fun refresh(): Address {
        val fresh = detect()
        cached = fresh
        return fresh
    }

    private fun detect(): Address {
        val macInfo = findMac()
        return Address(
            mac = macInfo.first,
            id = stableId(),
            macSource = macInfo.second,
            model = modelName()
        )
    }

    /* ---------------- MAC ---------------- */

    private fun findMac(): Pair<String, String> {
        try {
            val ifaces = NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
            // сначала кабельные (eth*), потом остальные, кроме петли
            val ordered = ifaces.sortedWith(
                compareByDescending<NetworkInterface> { isEthernet(it) }
                    .thenBy { it.name }
            )
            for (nif in ordered) {
                if (nif.isLoopback) continue
                if (!nif.isUp) continue
                val mac = formatMac(nif.hardwareAddress)
                if (mac != null) return Pair(mac, if (isEthernet(nif)) SRC_ETHERNET else SRC_INTERFACE + nif.name)
            }
            // интерфейсы могли быть выключены в момент опроса — пробуем /sys
            for (nif in ordered) {
                if (nif.isLoopback) continue
                val mac = readSysMac(nif.name)
                if (mac != null) return Pair(mac, SRC_SYS + nif.name)
            }
        } catch (e: Throwable) {
            /* NetworkInterface недоступен — идём дальше */
        }
        // /sys/class/net/eth0/address без перечисления интерфейсов
        for (name in listOf("eth0", "eth1", "wlan0")) {
            val mac = readSysMac(name)
            if (mac != null) return Pair(mac, SRC_SYS + name)
        }
        // старые прошивки (Android ≤ 5) отдают Wi-Fi MAC через WifiManager
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            val mac = wifiMac()
            if (mac != null) return Pair(mac, SRC_WIFI)
        }
        return Pair("", "")
    }

    private fun isEthernet(nif: NetworkInterface): Boolean = nif.name.startsWith("eth")

    private fun formatMac(bytes: ByteArray?): String? {
        if (bytes == null || bytes.size != 6) return null
        val sb = StringBuilder(17)
        var allZero = true
        for (b in bytes) {
            val v = b.toInt() and 0xFF
            if (v != 0) allZero = false
            if (sb.isNotEmpty()) sb.append(':')
            sb.append(String.format(Locale.US, "%02X", v))
        }
        if (allZero) return null
        val mac = sb.toString()
        // стандартная «заглушка» Android для Wi-Fi
        if (mac == "02:00:00:00:00:00") return null
        return mac
    }

    private fun readSysMac(iface: String): String? {
        return try {
            val text = File("/sys/class/net/$iface/address").readText().trim()
            if (text.matches(Regex("([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}"))) {
                formatMac(text.split(':').map { it.toInt(16).toByte() }.toByteArray())
            } else null
        } catch (e: Throwable) {
            null
        }
    }

    @SuppressLint("HardwareIds", "MissingPermission")
    private fun wifiMac(): String? {
        return try {
            val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager ?: return null
            val info = wm.connectionInfo ?: return null
            val raw = info.macAddress ?: return null
            val hex = raw.replace(":", "").replace("-", "")
            if (hex.length != 12) null
            else formatMac(hex.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
        } catch (e: Throwable) {
            null
        }
    }

    /* ---------------- ID ---------------- */

    private fun stableId(): String {
        prefs.getString(KEY_DEVICE_ID, null)?.let { if (it.length >= 8) return it }
        val androidId = try {
            Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        } catch (e: Throwable) {
            null
        }
        val id = when {
            !androidId.isNullOrBlank() && androidId != "9774d56d682e549c" ->
                androidId.uppercase(Locale.US).replace(Regex("[^A-Z0-9]"), "")
            else -> UUID.randomUUID().toString().replace("-", "").uppercase(Locale.US)
        }
        prefs.edit().putString(KEY_DEVICE_ID, id).apply()
        return id
    }

    private fun modelName(): String {
        val m = Build.MODEL ?: ""
        val b = Build.BOARD ?: ""
        val man = Build.MANUFACTURER ?: ""
        return listOf(man, m, b).filter { it.isNotBlank() }.distinct().joinToString(" ")
    }

    /* ---------------- сеть ---------------- */

    /** Следить за появлением/сменой сети: после каждого изменения MAC пересчитывается. */
    fun watchNetwork(onChange: () -> Unit) {
        val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        try {
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) { changed(onChange) }
                override fun onLost(network: Network) { changed(onChange) }
                override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
                    if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) changed(onChange)
                }
            }
            cm.registerNetworkCallback(
                // без фильтров: любое появление/потеря сети; лишние срабатывания
                // отсекаются в changed() по времени и пересчёту MAC
                android.net.NetworkRequest.Builder().build(),
                callback
            )
        } catch (e: Throwable) {
            /* нет ACCESS_NETWORK_STATE или старая прошивка — просто не следим */
        }
    }

    private var lastChange = 0L
    private fun changed(onChange: () -> Unit) {
        val now = System.currentTimeMillis()
        if (now - lastChange < 1500) return
        lastChange = now
        refresh()
        onChange()
    }

    companion object {
        private const val PREFS = "androzontv.device"
        private const val KEY_DEVICE_ID = "device_id"
        const val SRC_ETHERNET = "ethernet"
        const val SRC_INTERFACE = "if:"
        const val SRC_SYS = "sys:"
        const val SRC_WIFI = "wifi"
    }
}
