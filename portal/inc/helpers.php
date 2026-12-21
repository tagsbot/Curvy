<?php
/* Small helpers shared by every page. Nothing clever on purpose - this
   has to run on ordinary shared hosting with no extensions beyond PDO. */
declare(strict_types=1);

function e($s): string { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); }

function boot(): void {
    if (session_status() === PHP_SESSION_NONE) {
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
              || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https');
        session_set_cookie_params([
            'lifetime' => 0, 'path' => '/', 'httponly' => true,
            'samesite' => 'Lax', 'secure' => $https,
        ]);
        session_name('curvysid');
        session_start();
    }
    header('X-Frame-Options: DENY');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header("Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; script-src 'self'; form-action 'self'; frame-ancestors 'none'");
}

function csrf(): string {
    if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(32));
    return $_SESSION['csrf'];
}
function csrf_field(): string { return '<input type="hidden" name="_t" value="' . e(csrf()) . '">'; }
function csrf_ok(): bool {
    return isset($_POST['_t'], $_SESSION['csrf'])
        && hash_equals($_SESSION['csrf'], (string)$_POST['_t']);
}
function need_csrf(): void {
    if ($_SERVER['REQUEST_METHOD'] === 'POST' && !csrf_ok()) {
        http_response_code(400);
        exit('This form expired. Go back, reload the page and try again.');
    }
}

function ip(): string {
    return substr((string)($_SERVER['REMOTE_ADDR'] ?? ''), 0, 45);
}

function now(): string { return gmdate('Y-m-d H:i:s'); }

function redirect(string $to): void { header('Location: ' . $to); exit; }

/* where the portal lives, from the page asking */
function home(): string { return defined('IN_ADMIN') ? '../' : ''; }

function flash(?string $msg = null, string $kind = 'ok') {
    if ($msg !== null) { $_SESSION['flash'] = ['m' => $msg, 'k' => $kind]; return null; }
    $f = $_SESSION['flash'] ?? null;
    unset($_SESSION['flash']);
    return $f;
}

function bytes(int $n): string {
    if ($n >= 1073741824) return round($n / 1073741824, 2) . ' GB';
    if ($n >= 1048576)    return round($n / 1048576, 1) . ' MB';
    if ($n >= 1024)       return round($n / 1024) . ' KB';
    return $n . ' B';
}

function installed(): bool { return is_file(__DIR__ . '/config.php'); }
