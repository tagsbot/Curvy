<?php
/* One-time setup. Delete this file once it has run. */
declare(strict_types=1);
require __DIR__ . '/inc/helpers.php';
boot();

if (installed()) {
    page_head_min('Already set up');
    echo '<h1>Already set up</h1><p class="lead">The portal is configured. Delete <code>install.php</code> from the server now &mdash; leaving it there is a loose end.</p>'
       . '<div class="row"><a class="btn" href="index.php">Open the portal</a></div>';
    page_foot_min();
    exit;
}

function page_head_min(string $t): void { ?><!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title><?= e($t) ?> · Curvy</title>
<link rel="stylesheet" href="assets/style.css"></head><body>
<header class="top"><span class="brand"><span class="mark">C</span> Curvy setup</span></header><main><?php }
function page_foot_min(): void { echo '</main></body></html>'; }

$err = [];
$ok  = false;

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $f = fn(string $k) => trim((string)($_POST[$k] ?? ''));
    $host = $f('db_host') ?: 'localhost';
    $name = $f('db_name'); $user = $f('db_user'); $pass = (string)($_POST['db_pass'] ?? '');
    $aname = $f('admin_name'); $amail = strtolower($f('admin_email'));
    $apass = (string)($_POST['admin_pass'] ?? '');

    if ($name === '' || $user === '') $err[] = 'Database name and user are required.';
    if ($aname === '') $err[] = 'Enter your name.';
    if (!filter_var($amail, FILTER_VALIDATE_EMAIL)) $err[] = 'Enter a valid admin email.';
    if (strlen($apass) < 12) $err[] = 'Use an admin password of at least 12 characters.';

    if (!$err) {
        try {
            $pdo = new PDO("mysql:host=$host;dbname=$name;charset=utf8mb4", $user, $pass, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            ]);
            require __DIR__ . '/inc/db.php';
            foreach (array_filter(array_map('trim', explode(';', SCHEMA))) as $stmt) $pdo->exec($stmt);

            $st = $pdo->prepare('INSERT INTO users (name, email, pass_hash, is_admin, created_at)
                                 VALUES (?,?,?,1,?)');
            $st->execute([$aname, $amail, password_hash($apass, PASSWORD_DEFAULT), gmdate('Y-m-d H:i:s')]);

            $conf = "<?php\n/* Written by install.php. Keep this file private. */\nreturn "
                  . var_export([
                        'db_host' => $host, 'db_name' => $name,
                        'db_user' => $user, 'db_pass' => $pass,
                        'site'    => 'Curvy',
                    ], true) . ";\n";
            if (@file_put_contents(__DIR__ . '/inc/config.php', $conf) === false) {
                $err[] = 'The database is ready, but inc/config.php could not be written. Make the inc folder writable and try again.';
            } else {
                @chmod(__DIR__ . '/inc/config.php', 0640);
                $ok = true;
            }
        } catch (Throwable $e) {
            $err[] = 'Database error: ' . $e->getMessage();
        }
    }
}

page_head_min('Set up Curvy portal');
if ($ok) { ?>
  <h1>Done</h1>
  <div class="flash ok">The portal is ready and your admin account exists.</div>
  <div class="card">
    <h3>Two things, right now</h3>
    <ol class="steps">
      <li><b>Delete <code>install.php</code> from the server.</b> While it is there, it is the one page that writes configuration.</li>
      <li>Sign in, make an invite code, and upload a batch of licence keys from <code>curvy://admin</code>.</li>
    </ol>
    <div class="row"><a class="btn" href="login.php">Sign in</a></div>
  </div>
<?php } else { ?>
  <h1>Set up the portal</h1>
  <p class="lead">Create the database in your hosting panel first, then put its details here. This page runs once.</p>
  <?php foreach ($err as $x): ?><div class="flash bad"><?= e($x) ?></div><?php endforeach; ?>
  <div class="card">
    <form method="post">
      <h3>Database</h3>
      <div class="grid2">
        <div><label for="db_host">Host</label><input id="db_host" name="db_host" value="<?= e($_POST['db_host'] ?? 'localhost') ?>"></div>
        <div><label for="db_name">Database name</label><input id="db_name" name="db_name" value="<?= e($_POST['db_name'] ?? '') ?>" required></div>
        <div><label for="db_user">Database user</label><input id="db_user" name="db_user" value="<?= e($_POST['db_user'] ?? '') ?>" required></div>
        <div><label for="db_pass">Database password</label><input id="db_pass" name="db_pass" type="password"></div>
      </div>
      <h3 style="margin-top:26px">Your admin account</h3>
      <div class="grid2">
        <div><label for="admin_name">Name</label><input id="admin_name" name="admin_name" value="<?= e($_POST['admin_name'] ?? '') ?>" required></div>
        <div><label for="admin_email">Email</label><input id="admin_email" name="admin_email" type="email" value="<?= e($_POST['admin_email'] ?? '') ?>" required></div>
      </div>
      <label for="admin_pass">Password (12 characters or more)</label>
      <input id="admin_pass" name="admin_pass" type="password" required minlength="12">
      <div class="row"><button class="btn" type="submit">Set up</button></div>
    </form>
  </div>
<?php }
page_foot_min();
