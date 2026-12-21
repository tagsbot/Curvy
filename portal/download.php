<?php
declare(strict_types=1);
require __DIR__ . '/inc/helpers.php';
if (!installed()) { header('Location: install.php'); exit; }
require __DIR__ . '/inc/auth.php';
boot();
$u = require_login();

$id = (int)($_GET['id'] ?? 0);
$st = db()->prepare('SELECT * FROM releases WHERE id = ? LIMIT 1');
$st->execute([$id]);
$rel = $st->fetch();
if (!$rel) { http_response_code(404); exit('That download does not exist.'); }

/* The file lives outside anything the web server will serve directly,
   so the only way to it is through this page, and only once signed in. */
$path = realpath(__DIR__ . '/storage/releases/' . basename($rel['filename']));
$root = realpath(__DIR__ . '/storage/releases');
if ($path === false || $root === false || strpos($path, $root) !== 0 || !is_file($path)) {
    http_response_code(404);
    exit('That file is missing from the server. Please tell us.');
}

$log = db()->prepare('INSERT INTO downloads (user_id, release_id, ip, created_at) VALUES (?,?,?,?)');
$log->execute([$u['id'], $rel['id'], ip(), now()]);

$size = filesize($path);
$name = basename((string)($rel['display_name'] ?: $rel['filename']));

while (ob_get_level() > 0) ob_end_clean();
set_time_limit(0);
ignore_user_abort(true);

$start = 0;
$end   = $size - 1;
$code  = 200;

/* Resume support, so a dropped connection on a 120 MB file does not
   mean starting over. */
if (!empty($_SERVER['HTTP_RANGE']) && preg_match('/bytes=(\d*)-(\d*)/', $_SERVER['HTTP_RANGE'], $m)) {
    if ($m[1] !== '') $start = (int)$m[1];
    if ($m[2] !== '') $end   = (int)$m[2];
    if ($start > $end || $start >= $size) {
        header('HTTP/1.1 416 Range Not Satisfiable');
        header("Content-Range: bytes */$size");
        exit;
    }
    if ($end >= $size) $end = $size - 1;
    $code = 206;
}
$length = $end - $start + 1;

http_response_code($code);
header('Content-Type: application/octet-stream');
header('Content-Disposition: attachment; filename="' . $name . '"');
header('Content-Length: ' . $length);
header('Accept-Ranges: bytes');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: private, no-store');
if ($code === 206) header("Content-Range: bytes $start-$end/$size");

$fh = fopen($path, 'rb');
if ($fh === false) { http_response_code(500); exit; }
fseek($fh, $start);
$left = $length;
while ($left > 0 && !feof($fh) && !connection_aborted()) {
    $chunk = fread($fh, (int)min(262144, $left));
    if ($chunk === false) break;
    echo $chunk;
    flush();
    $left -= strlen($chunk);
}
fclose($fh);
