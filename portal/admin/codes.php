<?php
declare(strict_types=1);
define('IN_ADMIN', true);
require __DIR__ . '/../inc/helpers.php';
require __DIR__ . '/../inc/auth.php';
require __DIR__ . '/../inc/layout.php';
require __DIR__ . '/../inc/adminnav.php';
boot();
require_admin();
need_csrf();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $act = (string)($_POST['act'] ?? '');
    if ($act === 'new') {
        $code  = strtoupper(trim((string)($_POST['code'] ?? '')));
        if ($code === '') {
            /* readable, no ambiguous characters */
            $alpha = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
            $code = 'CURVY-';
            for ($i = 0; $i < 6; $i++) $code .= $alpha[random_int(0, strlen($alpha) - 1)];
        }
        $uses  = max(1, (int)($_POST['max_uses'] ?? 1));
        $label = trim((string)($_POST['label'] ?? ''));
        $exp   = trim((string)($_POST['expires_at'] ?? ''));
        try {
            $st = db()->prepare('INSERT INTO invites (code, label, max_uses, expires_at, created_at)
                                 VALUES (?,?,?,?,?)');
            $st->execute([$code, $label ?: null, $uses, $exp ?: null, now()]);
            flash('Code ' . $code . ' created.');
        } catch (PDOException $e) {
            flash('That code already exists.', 'bad');
        }
    } elseif ($act === 'toggle') {
        $st = db()->prepare('UPDATE invites SET active = 1 - active WHERE id = ?');
        $st->execute([(int)($_POST['id'] ?? 0)]);
        flash('Code updated.');
    } elseif ($act === 'delete') {
        $st = db()->prepare('DELETE FROM invites WHERE id = ?');
        $st->execute([(int)($_POST['id'] ?? 0)]);
        flash('Code deleted. Members who already used it keep their accounts.');
    }
    redirect('codes.php');
}

$rows = db()->query('SELECT * FROM invites ORDER BY id DESC')->fetchAll();
page_head('Invite codes', true);
admin_nav('codes');
?>
<h1>Invite codes</h1>
<p class="lead">Nobody can create an account without one of these. Give a code to a person, or make one code that several people share.</p>

<div class="card">
  <form method="post">
    <?= csrf_field() ?>
    <input type="hidden" name="act" value="new">
    <div class="grid2">
      <div><label for="label">Who is it for? (your note)</label>
        <input id="label" name="label" type="text" placeholder="Ali, office team"></div>
      <div><label for="code">Code (leave empty and one is made for you)</label>
        <input id="code" name="code" type="text" placeholder="CURVY-K7M2QX" autocomplete="off"></div>
      <div><label for="max_uses">How many people may use it</label>
        <input id="max_uses" name="max_uses" type="number" value="1" min="1" max="500"></div>
      <div><label for="expires_at">Stops working on (optional)</label>
        <input id="expires_at" name="expires_at" type="date"></div>
    </div>
    <div class="row"><button class="btn" type="submit">Create code</button></div>
  </form>
</div>

<div class="card">
  <?php if (!$rows): ?><p class="hint">No codes yet.</p><?php else: ?>
  <table>
    <tr><th>Code</th><th>For</th><th>Used</th><th>Expires</th><th>Status</th><th></th></tr>
    <?php foreach ($rows as $r):
      $dead = (int)$r['active'] !== 1
           || ($r['expires_at'] && $r['expires_at'] < gmdate('Y-m-d'))
           || (int)$r['used_count'] >= (int)$r['max_uses']; ?>
      <tr>
        <td><code><?= e($r['code']) ?></code></td>
        <td><?= e($r['label'] ?: '—') ?></td>
        <td><?= (int)$r['used_count'] ?> / <?= (int)$r['max_uses'] ?></td>
        <td><?= $r['expires_at'] ? e(date('j M Y', strtotime($r['expires_at']))) : '—' ?></td>
        <td><?= $dead ? '<span class="pill mute">used up</span>' : '<span class="pill ok">live</span>' ?></td>
        <td style="white-space:nowrap">
          <form method="post" style="display:inline">
            <?= csrf_field() ?><input type="hidden" name="id" value="<?= (int)$r['id'] ?>">
            <input type="hidden" name="act" value="toggle">
            <button class="btn ghost" type="submit"><?= (int)$r['active'] === 1 ? 'Switch off' : 'Switch on' ?></button>
          </form>
          <form method="post" style="display:inline" onsubmit="return confirm('Delete this code?')">
            <?= csrf_field() ?><input type="hidden" name="id" value="<?= (int)$r['id'] ?>">
            <input type="hidden" name="act" value="delete">
            <button class="btn ghost" type="submit">Delete</button>
          </form>
        </td>
      </tr>
    <?php endforeach; ?>
  </table>
  <?php endif; ?>
</div>
<?php page_foot();
