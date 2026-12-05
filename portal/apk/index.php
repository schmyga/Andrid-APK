<?php
/*
 * Автоматическая точка обновлений Android-приложения AndrozonTV.
 * Размещается на сервере в папке:  https://iptv.androzon.de/apk/
 *
 * Как пользоваться:
 *   Просто положите свежий файл .apk (например, app-release.apk или
 *   AndrozonTV-1.5.32.apk) в эту папку /apk/ — ничего редактировать вручную
 *   не нужно! Скрипт сам прочитает номер версии изнутри APK (assets/version.json)
 *   и отдаст приложению JSON со ссылкой на скачивание.
 *
 *   • GET /apk/             → JSON с актуальной версией и прямой ссылкой на .apk
 *   • GET /apk/?download=1  → прямая переадресация (302) на свежий .apk (удобно для Downloader / браузера)
 */

if (isset($_SERVER['REQUEST_METHOD']) && strtoupper($_SERVER['REQUEST_METHOD']) === 'OPTIONS') {
    http_response_code(204);
    header('Access-Control-Allow-Origin: *');
    header('Access-Control-Allow-Methods: GET, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Range');
    exit;
}

function az_json_out($data, $code = 200)
{
    if (!headers_sent()) {
        http_response_code($code);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, max-age=0');
        header('Access-Control-Allow-Origin: *');
        header('Access-Control-Allow-Methods: GET, OPTIONS');
        header('Access-Control-Allow-Headers: Content-Type');
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function az_ver_cmp($a, $b)
{
    $pa = explode('.', preg_replace('/[^0-9.]/', '', (string)$a));
    $pb = explode('.', preg_replace('/[^0-9.]/', '', (string)$b));
    $n = max(count($pa), count($pb));
    for ($i = 0; $i < $n; $i++) {
        $x = isset($pa[$i]) ? (int)$pa[$i] : 0;
        $y = isset($pb[$i]) ? (int)$pb[$i] : 0;
        if ($x !== $y) return $x > $y ? 1 : -1;
    }
    return 0;
}

/* Чтение файла из ZIP/APK: через ZipArchive, либо напрямую по Central Directory
   (работает даже на хостингах без расширения php-zip). */
function az_zip_entry($apkPath, $entryName)
{
    if (class_exists('ZipArchive')) {
        $zip = new ZipArchive();
        if ($zip->open($apkPath) === true) {
            $raw = $zip->getFromName($entryName);
            $zip->close();
            if (is_string($raw) && $raw !== '') return $raw;
        }
    }
    $size = @filesize($apkPath);
    if (!$size || $size < 64) return '';
    $fp = @fopen($apkPath, 'rb');
    if (!$fp) return '';
    $tailLen = min($size, 65557);
    fseek($fp, $size - $tailLen);
    $tail = fread($fp, $tailLen);
    $eocdPos = strrpos($tail, "\x50\x4b\x05\x06");
    if ($eocdPos === false || strlen($tail) - $eocdPos < 22) {
        fclose($fp);
        return '';
    }
    $eocd = unpack('vdisk/vcdDisk/vcdEntriesDisk/vcdEntries/VcdSize/VcdOffset', substr($tail, $eocdPos + 4, 16));
    if (!$eocd || $eocd['cdSize'] <= 0 || $eocd['cdOffset'] < 0) {
        fclose($fp);
        return '';
    }
    fseek($fp, $eocd['cdOffset']);
    $cd = fread($fp, $eocd['cdSize']);
    $pos = 0;
    $cdLen = strlen($cd);
    $found = '';
    while ($pos + 46 <= $cdLen) {
        if (substr($cd, $pos, 4) !== "\x50\x4b\x01\x02") break;
        $hdr = unpack('vverMade/vverNeed/vflags/vmethod/vmtime/vmdate/Vcrc/VcompSize/VuncompSize/vnameLen/vextraLen/vcommentLen/vdiskStart/vintAttr/VextAttr/VlocalOffset', substr($cd, $pos + 4, 42));
        $name = substr($cd, $pos + 46, $hdr['nameLen']);
        $pos += 46 + $hdr['nameLen'] + $hdr['extraLen'] + $hdr['commentLen'];
        if ($name !== $entryName) continue;
        fseek($fp, $hdr['localOffset']);
        $lhRaw = fread($fp, 30);
        if (strlen($lhRaw) < 30 || substr($lhRaw, 0, 4) !== "\x50\x4b\x03\x04") break;
        $lh = unpack('vver/vflags/vmethod/vmtime/vmdate/Vcrc/VcompSize/VuncompSize/vnameLen/vextraLen', substr($lhRaw, 4, 26));
        fseek($fp, $hdr['localOffset'] + 30 + $lh['nameLen'] + $lh['extraLen']);
        $comp = $hdr['compSize'] > 0 ? fread($fp, $hdr['compSize']) : '';
        if ($hdr['method'] === 0) {
            $found = $comp;
        } elseif ($hdr['method'] === 8 && function_exists('gzinflate')) {
            $inf = @gzinflate($comp);
            if (is_string($inf)) $found = $inf;
        }
        break;
    }
    fclose($fp);
    return $found;
}

function az_apk_meta($apkPath)
{
    $ver = '';
    $code = 0;
    $notes = '';

    $vjson = az_zip_entry($apkPath, 'assets/version.json');
    if ($vjson !== '') {
        $parsed = json_decode($vjson, true);
        if (is_array($parsed)) {
            $ver = isset($parsed['version']) ? trim((string)$parsed['version']) : '';
            $code = isset($parsed['versionCode']) ? (int)$parsed['versionCode'] : 0;
            $notes = isset($parsed['notes']) ? trim((string)$parsed['notes']) : '';
        }
    }
    if ($ver === '') {
        $cfgJs = az_zip_entry($apkPath, 'assets/www/js/config.js');
        if ($cfgJs !== '' && preg_match('/version\s*:\s*[\'"]([0-9]+\.[0-9]+\.[0-9]+)[\'"]/', $cfgJs, $m)) {
            $ver = $m[1];
        }
    }
    if ($ver === '' && preg_match('/([0-9]+\.[0-9]+\.[0-9]+)/', basename($apkPath), $m)) {
        $ver = $m[1];
    }
    return array('version' => $ver, 'versionCode' => $code, 'notes' => $notes);
}

function az_base_url()
{
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') ||
        (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https') ||
        (isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443);
    $scheme = $https ? 'https' : 'http';
    $host = isset($_SERVER['HTTP_HOST']) ? $_SERVER['HTTP_HOST'] : 'iptv.androzon.de';
    $dir = rtrim(str_replace('\\', '/', dirname(isset($_SERVER['SCRIPT_NAME']) ? $_SERVER['SCRIPT_NAME'] : '/apk/index.php')), '/');
    return $scheme . '://' . $host . ($dir !== '' ? $dir : '') . '/';
}

/* Если рядом лежит ручной version.json — учитываем его примечания или резервную версию */
$manualFile = __DIR__ . '/version.json';
$manual = is_file($manualFile) ? json_decode((string)@file_get_contents($manualFile), true) : null;
if (!is_array($manual)) $manual = array();

$best = null;
$files = @scandir(__DIR__);
if (is_array($files)) {
    foreach ($files as $f) {
        if ($f === '' || $f[0] === '.') continue;
        if (!preg_match('/\.apk$/i', $f)) continue;
        $full = __DIR__ . '/' . $f;
        if (!is_file($full)) continue;
        $size = (int)@filesize($full);
        if ($size < 65536) continue;
        $meta = az_apk_meta($full);
        $ver = $meta['version'] !== '' ? $meta['version'] : (isset($manual['version']) ? trim((string)$manual['version']) : '');
        $mtime = (int)@filemtime($full);
        $cand = array(
            'file' => $f,
            'size' => $size,
            'mtime' => $mtime,
            'version' => $ver,
            'versionCode' => $meta['versionCode'],
            'notes' => $meta['notes'] !== '' ? $meta['notes'] : (isset($manual['notes']) ? (string)$manual['notes'] : ''),
        );
        if ($best === null) {
            $best = $cand;
            continue;
        }
        $cmp = az_ver_cmp($cand['version'], $best['version']);
        if ($cmp > 0 || ($cmp === 0 && $cand['mtime'] > $best['mtime'])) {
            $best = $cand;
        }
    }
}

if ($best === null) {
    if (!empty($manual['version']) && !empty($manual['url'])) {
        az_json_out(array(
            'ok' => true,
            'app' => 'AndrozonTV',
            'platform' => 'android',
            'version' => (string)$manual['version'],
            'url' => (string)$manual['url'],
            'notes' => isset($manual['notes']) ? (string)$manual['notes'] : '',
        ));
    }
    az_json_out(array(
        'ok' => false,
        'app' => 'AndrozonTV',
        'platform' => 'android',
        'version' => '',
        'url' => '',
    ));
}

$apkUrl = az_base_url() . rawurlencode($best['file']);

if (!empty($_GET['download'])) {
    header('Cache-Control: no-store, max-age=0');
    header('Location: ' . $apkUrl, true, 302);
    exit;
}

az_json_out(array(
    'ok' => true,
    'app' => 'AndrozonTV',
    'platform' => 'android',
    'version' => $best['version'],
    'versionCode' => $best['versionCode'],
    'url' => $apkUrl,
    'size' => $best['size'],
    'notes' => $best['notes'],
));
