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
$name = trim((string)($_POST['name'] ?? ''));
$email = strtolower(trim((string)($_POST['email'] ?? '')));
$code = trim((string)($_POST['code'] ?? ($_GET['code'] ?? '')));

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $pass  = (string)($_POST['pass'] ?? '');
    $pass2 = (string)($_POST['pass2'] ?? '');

    if ($name === '' || mb_strlen($name) > 120)      $err = 'Enter your name.';
    elseif (!filter_var($email, FILTER_VALIDATE_EMAIL)) $err = 'That email address does not look right.';
    elseif (strlen($pass) < 10)                      $err = 'Use a password of at least 10 characters.';
    elseif ($pass !== $pass2)                        $err = 'The two passwords do not match.';
    elseif ($code === '')                            $err = 'An invite code is required.';

    if ($err === '') {
        $st = db()->prepare('SELECT * FROM invites WHERE code = ? LIMIT 1');
        $st->execute([$code]);
        $inv = $st->fetch();
        if (!$inv || (int)$inv['active'] !== 1) {
            $err = 'That invite code is not valid.';
        } elseif ($inv['expires_at'] !== null && $inv['expires_at'] < gmdate('Y-m-d')) {
            $err = 'That invite code has expired.';
        } elseif ((int)$inv['used_count'] >= (int)$inv['max_uses']) {
            $err = 'That invite code has already been used.';
        }
    }

    if ($err === '') {
        $st = db()->prepare('SELECT id FROM users WHERE email = ? LIMIT 1');
        $st->execute([$email]);
        if ($st->fetch()) $err = 'There is already an account with that email address.';
    }

    if ($err === '') {
        $pdo = db();
        $pdo->beginTransaction();
        try {
            /* claim one use of the code, refusing if someone else just took the last one */
            $up = $pdo->prepare('UPDATE invites SET used_count = used_count + 1
                                 WHERE id = ? AND used_count < max_uses AND active = 1');
            $up->execute([$inv['id']]);
            if ($up->rowCount() !== 1) throw new RuntimeException('code just ran out');

            $ins = $pdo->prepare('INSERT INTO users (name, email, pass_hash, invite_id, created_at)
                                  VALUES (?,?,?,?,?)');
            $ins->execute([$name, $email, password_hash($pass, PASSWORD_DEFAULT), $inv['id'], now()]);
            $uid = (int)$pdo->lastInsertId();
            $pdo->commit();

            $st = $pdo->prepare('SELECT * FROM users WHERE id = ?');
            $st->execute([$uid]);
            login_user($st->fetch());
            flash('Welcome to Curvy. Your licence key is below.');
            redirect('dashboard.php');
        } catch (Throwable $ex) {
            $pdo->rollBack();
            $err = 'That invite code has just been used up. Ask for a new one.';
        }
    }
}

page_head('Create an account');
?>
<h1>Create your account</h1>
<p class="lead">Accounts are free. You need an invite code from us to create one.</p>
<?php if ($err): ?><div class="flash bad"><?= e($err) ?></div><?php endif; ?>
<div class="card">
  <form method="post">
    <?= csrf_field() ?>
    <label for="code">Invite code</label>
    <input id="code" name="code" type="text" value="<?= e($code) ?>" required autocomplete="off">
    <div class="grid2">
      <div><label for="name">Your name</label>
        <input id="name" name="name" type="text" value="<?= e($name) ?>" required></div>
      <div><label for="email">Email</label>
        <input id="email" name="email" type="email" value="<?= e($email) ?>" required autocomplete="username"></div>
      <div><label for="pass">Password</label>
        <input id="pass" name="pass" type="password" required autocomplete="new-password" minlength="10"></div>
      <div><label for="pass2">Repeat password</label>
        <input id="pass2" name="pass2" type="password" required autocomplete="new-password" minlength="10"></div>
    </div>
    <p class="hint">At least 10 characters. Use something you do not use anywhere else.</p>
    <div class="row"><button class="btn" type="submit">Create account</button>
      <a class="btn ghost" href="login.php">I already have one</a></div>
  </form>
</div>
<?php page_foot();
