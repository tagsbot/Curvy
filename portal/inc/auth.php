<?php
declare(strict_types=1);
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/helpers.php';

function current_user(): ?array {
    static $u = null;
    if ($u !== null) return $u ?: null;
    $id = $_SESSION['uid'] ?? null;
    if (!$id) { $u = false; return null; }
    $st = db()->prepare('SELECT * FROM users WHERE id = ? LIMIT 1');
    $st->execute([$id]);
    $row = $st->fetch();
    if (!$row || $row['status'] !== 'active') { logout(); $u = false; return null; }
    $u = $row;
    return $row;
}

function require_login(): array {
    $u = current_user();
    if (!$u) redirect((defined('IN_ADMIN') ? '../' : '') . 'login.php');
    return $u;
}

function require_admin(): array {
    $u = require_login();
    if ((int)$u['is_admin'] !== 1) { http_response_code(403); exit('Not allowed.'); }
    return $u;
}

function login_user(array $u): void {
    session_regenerate_id(true);
    $_SESSION['uid'] = (int)$u['id'];
    $st = db()->prepare('UPDATE users SET last_login = ?, last_ip = ? WHERE id = ?');
    $st->execute([now(), ip(), $u['id']]);
}

function logout(): void {
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(session_name(), '', time() - 42000, $p['path'], $p['domain'], $p['secure'], $p['httponly']);
    }
    session_destroy();
}

/* Simple throttle: five failures from one address in fifteen minutes and
   that address waits. Enough to make guessing passwords pointless. */
function throttled(): bool {
    $st = db()->prepare(
        'SELECT COUNT(*) c FROM login_attempts WHERE ip = ? AND ok = 0 AND created_at > ?');
    $st->execute([ip(), gmdate('Y-m-d H:i:s', time() - 900)]);
    return ((int)$st->fetch()['c']) >= 5;
}

function note_attempt(string $email, bool $ok): void {
    $st = db()->prepare('INSERT INTO login_attempts (ip, email, ok, created_at) VALUES (?,?,?,?)');
    $st->execute([ip(), substr($email, 0, 190), $ok ? 1 : 0, now()]);
    if ($ok) {
        $d = db()->prepare('DELETE FROM login_attempts WHERE ip = ? AND ok = 0');
        $d->execute([ip()]);
    }
}
