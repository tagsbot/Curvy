<?php
declare(strict_types=1);
define('IN_ADMIN', true);
require __DIR__ . '/../inc/helpers.php';
require __DIR__ . '/../inc/auth.php';
require __DIR__ . '/../inc/layout.php';
require __DIR__ . '/../inc/adminnav.php';
boot();
$me = require_admin();
need_csrf();

$newPass = null;
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $id  = (int)($_POST['id'] ?? 0);
    $act = (string)($_POST['act'] ?? '');
    if ($id === (int)$me['id'] && in_array($act, ['block', 'delete'], true)) {
        flash('You cannot suspend or delete your own account.', 'bad');
    } elseif ($act === 'block') {
        $st = db()->prepare('UPDATE users SET status = IF(status = "active", "blocked", "active") WHERE id = ?');
        $st->execute([$id]);
        flash('Member updated. Remember: this stops downloads, not the browser. To stop Curvy itself, add their member id to the policy file.');
    } elseif ($act === 'reset') {
        $alpha = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        $pw = '';
        for ($i = 0; $i < 14; $i++) $pw .= $alpha[random_int(0, strlen($alpha) - 1)];
        $st = db()->prepare('UPDATE users SET pass_hash = ? WHERE id = ?');
        $st->execute([password_hash($pw, PASSWORD_DEFAULT), $id]);
        $newPass = $pw;
        flash('Password reset. The new one is shown below, once. Send it to them some way other than plain email if you can.');
    } elseif ($act === 'delete') {
        $pdo = db();
        $pdo->prepare('UPDATE licence_keys SET status = "void" WHERE user_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM users WHERE id = ?')->execute([$id]);
        flash('Member deleted and their key marked void. Their copy of Curvy keeps working until you withdraw the key in the policy file.');
    }
    if ($newPass === null) redirect('users.php');
}

$rows = db()->query(
  'SELECT u.*, k.member_id, k.key_text, i.code AS invite_code,
          (SELECT COUNT(*) FROM downloads d WHERE d.user_id = u.id) AS dls
     FROM users u
     LEFT JOIN licence_keys k ON k.user_id = u.id AND k.status = "assigned"
     LEFT JOIN invites i ON i.id = u.invite_id
    ORDER BY u.id DESC')->fetchAll();

page_head('Members', true);
admin_nav('users');
?>
<h1>Members</h1>
<p class="lead">Everyone who has an account, and the key each of them was given.</p>
<?php if ($newPass): ?>
  <div class="card"><h3>New password</h3>
    <div class="keybox"><?= e($newPass) ?></div>
    <p class="hint">This is shown once. Copy it now.</p>
    <div class="row"><a class="btn ghost" href="users.php">Done</a></div></div>
<?php endif; ?>

<div class="card">
  <table>
    <tr><th>Member</th><th>Invite</th><th>Key</th><th>Downloads</th><th>Last seen</th><th></th></tr>
    <?php foreach ($rows as $r): ?>
      <tr>
        <td><b><?= e($r['name']) ?></b><?php if ((int)$r['is_admin'] === 1): ?> <span class="pill">admin</span><?php endif; ?>
            <?php if ($r['status'] === 'blocked'): ?> <span class="pill bad">suspended</span><?php endif; ?>
            <div class="hint" style="margin:2px 0 0"><?= e($r['email']) ?></div></td>
        <td><?= $r['invite_code'] ? '<code>' . e($r['invite_code']) . '</code>' : '&mdash;' ?></td>
        <td><?= $r['member_id'] ? '<code>' . e($r['member_id']) . '</code>' : '<span class="hint">none</span>' ?></td>
        <td><?= (int)$r['dls'] ?></td>
        <td><?= $r['last_login'] ? e(date('j M Y', strtotime($r['last_login']))) : '<span class="hint">never</span>' ?></td>
        <td style="white-space:nowrap">
          <?php foreach ([['block', $r['status'] === 'active' ? 'Suspend' : 'Restore'], ['reset', 'Reset password'], ['delete', 'Delete']] as $a): ?>
            <form method="post" style="display:inline"
                  onsubmit="return confirm('<?= e($a[1]) ?> <?= e($r['name']) ?>?')">
              <?= csrf_field() ?><input type="hidden" name="id" value="<?= (int)$r['id'] ?>">
              <input type="hidden" name="act" value="<?= e($a[0]) ?>">
              <button class="btn ghost" type="submit"><?= e($a[1]) ?></button>
            </form>
          <?php endforeach; ?>
        </td>
      </tr>
    <?php endforeach; ?>
  </table>
</div>
<?php page_foot();
