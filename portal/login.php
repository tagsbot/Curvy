<?php
declare(strict_types=1);
require __DIR__ . '/inc/helpers.php';
if (!installed()) { header('Location: install.php'); exit; }
require __DIR__ . '/inc/auth.php';
require __DIR__ . '/inc/layout.php';
boot();
if (current_user()) redirect('dashboard.php');
need_csrf();

$err = '';
$email = strtolower(trim((string)($_POST['email'] ?? '')));

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (throttled()) {
        $err = 'Too many failed attempts from this connection. Wait fifteen minutes and try again.';
    } else {
        $pass = (string)($_POST['pass'] ?? '');
        $st = db()->prepare('SELECT * FROM users WHERE email = ? LIMIT 1');
        $st->execute([$email]);
        $u = $st->fetch();
        if ($u && $u['status'] === 'blocked') {
            note_attempt($email, false);
            $err = 'This account has been suspended.';
        } elseif ($u && password_verify($pass, $u['pass_hash'])) {
            note_attempt($email, true);
            if (password_needs_rehash($u['pass_hash'], PASSWORD_DEFAULT)) {
                $r = db()->prepare('UPDATE users SET pass_hash = ? WHERE id = ?');
                $r->execute([password_hash($pass, PASSWORD_DEFAULT), $u['id']]);
            }
            login_user($u);
            redirect('dashboard.php');
        } else {
            note_attempt($email, false);
            $err = 'Wrong email or password.';
        }
    }
}

page_head('Sign in');
?>
<h1>Sign in</h1>
<p class="lead">Your licence key and the latest download are inside.</p>
<?php if ($err): ?><div class="flash bad"><?= e($err) ?></div><?php endif; ?>
<div class="card">
  <form method="post">
    <?= csrf_field() ?>
    <label for="email">Email</label>
    <input id="email" name="email" type="email" value="<?= e($email) ?>" required autocomplete="username">
    <label for="pass">Password</label>
    <input id="pass" name="pass" type="password" required autocomplete="current-password">
    <div class="row"><button class="btn" type="submit">Sign in</button>
      <a class="btn ghost" href="register.php">I have an invite code</a></div>
  </form>
  <p class="hint">Forgotten your password? Ask whoever gave you your invite code to reset it.</p>
</div>
<?php page_foot();
