<?php
declare(strict_types=1);
require __DIR__ . '/inc/helpers.php';
if (!installed()) { header('Location: install.php'); exit; }
require __DIR__ . '/inc/auth.php';
require __DIR__ . '/inc/layout.php';
boot();
$u = require_login();

/* Hand this member a key from the pool, once. Taken inside a
   transaction with a row lock so two people signing up at the same
   moment can never be given the same key. */
function key_for(int $uid): ?array {
    $pdo = db();
    $st = $pdo->prepare('SELECT * FROM licence_keys WHERE user_id = ? AND status = "assigned" LIMIT 1');
    $st->execute([$uid]);
    $k = $st->fetch();
    if ($k) return $k;

    $pdo->beginTransaction();
    try {
        $pick = $pdo->prepare('SELECT id FROM licence_keys WHERE status = "free" ORDER BY id LIMIT 1 FOR UPDATE');
        $pick->execute();
        $row = $pick->fetch();
        if (!$row) { $pdo->rollBack(); return null; }
        $up = $pdo->prepare('UPDATE licence_keys SET user_id = ?, assigned_at = ?, status = "assigned"
                             WHERE id = ? AND status = "free"');
        $up->execute([$uid, now(), $row['id']]);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        return null;
    }
    $st->execute([$uid]);
    return $st->fetch() ?: null;
}

$key = key_for((int)$u['id']);

$rel = db()->query('SELECT * FROM releases WHERE is_current = 1 ORDER BY id DESC LIMIT 1')->fetch();
$all = db()->query('SELECT * FROM releases ORDER BY id DESC LIMIT 6')->fetchAll();

page_head('My account');
?>
<h1>Hello, <?= e($u['name']) ?></h1>
<p class="lead">Your copy of Curvy and the key that activates it.</p>

<div class="card">
  <h3>Download Curvy</h3>
  <?php if ($rel): ?>
    <p class="hint">Version <?= e($rel['version']) ?> &middot; <?= e(bytes((int)$rel['size_bytes'])) ?> &middot; Windows 10 and 11, 64-bit</p>
    <?php if ($rel['notes']): ?><p class="hint"><?= nl2br(e($rel['notes'])) ?></p><?php endif; ?>
    <div class="row"><a class="btn big" href="download.php?id=<?= (int)$rel['id'] ?>">Download for Windows</a></div>
    <?php if ($rel['sha256']): ?>
      <p class="hint" style="margin-top:14px">If you want to check the file is intact, its SHA-256 is<br>
      <code><?= e($rel['sha256']) ?></code></p>
    <?php endif; ?>
  <?php else: ?>
    <p class="hint">No build has been published yet. Check back shortly.</p>
  <?php endif; ?>
</div>

<div class="card">
  <h3>Your licence key</h3>
  <?php if ($key): ?>
    <p class="hint">Paste this into Curvy the first time you open it. It belongs to you &mdash; please do not pass it on.</p>
    <div class="keybox" id="k"><?= e($key['key_text']) ?></div>
    <div class="row">
      <button class="btn ghost" type="button" id="copy">Copy key</button>
      <?php if ($key['expires_at']): ?>
        <span class="hint" style="margin:0">Valid until <?= e(date('j F Y', strtotime($key['expires_at']))) ?></span>
      <?php endif; ?>
    </div>
  <?php else: ?>
    <div class="flash warn" style="margin:10px 0 0">No keys are left in the pool right now. Your account is fine &mdash; ask us to add more and the key will appear here.</div>
  <?php endif; ?>
</div>

<h2>Setting it up</h2>
<div class="card">
  <ol class="steps">
    <li>Download the installer above and run it. Windows may show a blue <b>&ldquo;Windows protected your PC&rdquo;</b> box the first time &mdash; click <b>More info</b>, then <b>Run anyway</b>. That appears because the file is new, not because anything is wrong with it.</li>
    <li>Open Curvy. It asks for a licence key.</li>
    <li>Paste the key from this page and press <b>Activate</b>.</li>
    <li>That is it. The key is remembered on that computer, so you only do this once.</li>
  </ol>
  <p class="hint">Using a second computer? Ask us &mdash; a key is tied to the machine it was activated on.</p>
</div>

<?php if (count($all) > 1): ?>
<h2>Earlier versions</h2>
<div class="card">
  <table>
    <tr><th>Version</th><th>Size</th><th>Published</th><th></th></tr>
    <?php foreach ($all as $r): ?>
      <tr>
        <td><?= e($r['version']) ?> <?php if ((int)$r['is_current'] === 1): ?><span class="pill ok">current</span><?php endif; ?></td>
        <td><?= e(bytes((int)$r['size_bytes'])) ?></td>
        <td><?= e(date('j M Y', strtotime($r['created_at']))) ?></td>
        <td><a href="download.php?id=<?= (int)$r['id'] ?>">Download</a></td>
      </tr>
    <?php endforeach; ?>
  </table>
</div>
<?php endif; ?>

<script src="assets/copy.js"></script>
<?php page_foot();
