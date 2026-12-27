<?php
/**
 * AndrozonTV — приём диагностических логов с Android-устройств и ТВ-приставок.
 * Размещается рядом с index.php по адресу: https://iptv.androzon.de/apk/log.php
 *
 * Приложение отправляет сюда лог по нажатию «Настройки → Журнал диагностики → Сохранить лог».
 * Логи сохраняются в подпапку ./logs/ (закрытую от внешнего веб-доступа через .htaccess),
 * откуда владелец сервера может скачать их по FTP/SFTP/файловому менеджеру хостинга.
 */

header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

header('Content-Type: application/json; charset=utf-8');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['ok' => false, 'error' => 'method_not_allowed']);
    exit;
}

$maxBytes = 6 * 1024 * 1024; // до 6 МБ
$raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
if ($raw === false || strlen($raw) === 0) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'empty_body']);
    exit;
}
if (strlen($raw) > $maxBytes) {
    $raw = substr($raw, 0, $maxBytes) . "\n...[truncated at 6MB]...\n";
}

$logDir = __DIR__ . '/logs';
if (!is_dir($logDir)) {
    @mkdir($logDir, 0750, true);
}

$htFile = $logDir . '/.htaccess';
if (!is_file($htFile)) {
    @file_put_contents(
        $htFile,
        "Options -Indexes\n<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Order allow,deny\n    Deny from all\n</IfModule>\n"
    );
}

$dev = isset($_GET['device']) ? preg_replace('/[^A-Za-z0-9_-]/', '', (string)$_GET['device']) : 'dev';
$dev = substr($dev, -16) ?: 'dev';
$ver = isset($_GET['v']) ? preg_replace('/[^0-9A-Za-z._-]/', '', (string)$_GET['v']) : '';
$shortId = substr(bin2hex(random_bytes(3)), 0, 6);
$stamp = gmdate('Ymd-His');
$fileName = sprintf('%s-%s%s-%s.txt', $stamp, $dev, $ver !== '' ? ('-v' . $ver) : '', $shortId);
$target = $logDir . '/' . $fileName;

// Удаляем предыдущие логи этого же устройства, чтобы оставался только последний
if ($dev !== 'dev') {
    $prevDevLogs = glob($logDir . '/*-' . $dev . '*.txt') ?: [];
    foreach ($prevDevLogs as $oldDevFile) {
        @unlink($oldDevFile);
    }
}

if (@file_put_contents($target, $raw) === false) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'write_failed']);
    exit;
}

// Храним не более 100 последних логов, чтобы не переполнять диск
$existing = glob($logDir . '/*.txt') ?: [];
if (count($existing) > 100) {
    sort($existing);
    $toDelete = array_slice($existing, 0, count($existing) - 100);
    foreach ($toDelete as $old) {
        @unlink($old);
    }
}

echo json_encode([
    'ok' => true,
    'id' => $shortId,
    'file' => $fileName,
    'bytes' => strlen($raw),
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
