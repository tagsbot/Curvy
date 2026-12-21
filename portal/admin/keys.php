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

$report = null;

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $act = (string)($_POST['act'] ?? '');

    if ($act === 'upload' || $act === 'paste') {
        $raw = '';
        if ($act === 'upload') {
            if (!isset($_FILES['pool']) || $_FILES['pool']['error'] !== UPLOAD_ERR_OK) {
                flash('No file arrived. It may be larger than the host allows.', 'bad');
                redirect('keys.php');
            }
            $raw = (string)file_get_contents($_FILES['pool']['tmp_name']);
        } else {
            $raw = (string)($_POST['json'] ?? '');
        }

        $data = json_decode($raw, true);
        $list = is_array($data['keys'] ?? null) ? $data['keys'] : (is_array($data) ? $data : null);
        if (!is_array($list)) {
            flash('That file is not a Curvy key batch.', 'bad');
            redirect('keys.php');
        }
        $batch = substr((string)($data['batch'] ?? gmdate('Y-m-d')), 0, 64);

        $added = 0; $skipped = 0; $bad = 0;
        $ins = db()->prepare('INSERT IGNORE INTO licence_keys
            (member_id, key_text, expires_at, batch, created_at) VALUES (?,?,?,?,?)');
        foreach ($list as $row) {
            $id  = trim((string)($row['id']  ?? ''));
            $key = trim((string)($row['key'] ?? ''));
            if ($id === '' || strpos($key, 'CURVY1.') !== 0) { $bad++; continue; }
            $exp = !empty($row['exp']) ? gmdate('Y-m-d', (int)$row['exp']) : null;
            $ins->execute([$id, $key, $exp, $batch, now()]);
            if ($ins->rowCount() === 1) $added++; else $skipped++;
        }
        $report = compact('added', 'skipped', 'bad');
        flash($added . ' keys added to the pool.');
    } elseif ($act === 'void') {
        $st = db()->prepare('UPDATE licence_keys SET status = "void" WHERE id = ? AND status = "free"');
        $st->execute([(int)($_POST['id'] ?? 0)]);
        flash('Key marked void. It will not be given to anyone.');
        redirect('keys.php');
    } elseif ($act === 'clearfree') {
        db()->exec('DELETE FROM licence_keys WHERE status = "free"');
        flash('Unused keys cleared.');
        redirect('keys.php');
    }
}

$free = (int)db()->query('SELECT COUNT(*) c FROM licence_keys WHERE status = "free"')->fetch()['c'];
$rows = db()->query(
  'SELECT k.*, u.name, u.email FROM licence_keys k
     LEFT JOIN users u ON u.id = k.user_id
    ORDER BY k.status = "free" DESC, k.id DESC LIMIT 300')->fetchAll();

page_head('Licence keys', true);
admin_nav('keys');
?>
<h1>Licence keys</h1>
<p class="lead">Keys are made inside Curvy, where your signing key lives, and uploaded here as a batch. The private key never touches this server, so even if the site were broken into, nobody could forge a key.</p>

<?php if ($report): ?>
  <div class="flash ok"><?= (int)$report['added'] ?> added
    <?php if ($report['skipped']): ?>&middot; <?= (int)$report['skipped'] ?> were already here<?php endif; ?>
    <?php if ($report['bad']): ?>&middot; <?= (int)$report['bad'] ?> ignored as unreadable<?php endif; ?></div>
<?php endif; ?>

<div class="card">
  <h3>Add a batch &mdash; <?= $free ?> spare right now</h3>
  <ol class="steps">
    <li>Open Curvy, go to <code>curvy://admin</code>, load your signing key.</li>
    <li>Under <b>Issue a licence key</b> use <b>Generate a batch</b>, pick how many and an expiry date.</li>
    <li>Save the file and upload it here.</li>
  </ol>
  <form method="post" enctype="multipart/form-data" style="margin-top:18px">
    <?= csrf_field() ?>
    <input type="hidden" name="act" value="upload">
    <label for="pool">Batch file (.json)</label>
    <input id="pool" name="pool" type="file" accept=".json,application/json" required>
    <div class="row"><button class="btn" type="submit">Upload batch</button></div>
  </form>
  <form method="post" style="margin-top:8px">
    <?= csrf_field() ?>
    <input type="hidden" name="act" value="paste">
    <label for="json">…or paste the file contents</label>
    <textarea id="json" name="json" placeholder='{"batch":"2026-12","keys":[{"id":"m-0001","key":"CURVY1.…"}]}'></textarea>
    <div class="row"><button class="btn ghost" type="submit">Add pasted keys</button></div>
  </form>
</div>

<div class="card">
  <h3>The pool</h3>
  <table>
    <tr><th>Member id</th><th>Status</th><th>Given to</th><th>Expires</th><th>Batch</th><th></th></tr>
    <?php foreach ($rows as $r): ?>
      <tr>
        <td><code><?= e($r['member_id']) ?></code></td>
        <td><?php
          if ($r['status'] === 'free')     echo '<span class="pill ok">spare</span>';
          elseif ($r['status'] === 'void') echo '<span class="pill bad">void</span>';
          else                             echo '<span class="pill">given out</span>';
        ?></td>
        <td><?= $r['name'] ? e($r['name']) . '<div class="hint" style="margin:0">' . e($r['email']) . '</div>' : '&mdash;' ?></td>
        <td><?= $r['expires_at'] ? e(date('j M Y', strtotime($r['expires_at']))) : '&mdash;' ?></td>
        <td class="hint"><?= e($r['batch'] ?: '—') ?></td>
        <td><?php if ($r['status'] === 'free'): ?>
          <form method="post" style="display:inline">
            <?= csrf_field() ?><input type="hidden" name="id" value="<?= (int)$r['id'] ?>">
            <input type="hidden" name="act" value="void">
            <button class="btn ghost" type="submit">Void</button>
          </form>
        <?php endif; ?></td>
      </tr>
    <?php endforeach; ?>
  </table>
</div>

<div class="card">
  <h3>Withdrawing someone's access</h3>
  <p class="hint">Deleting a key here does not stop a copy of Curvy that is already activated &mdash; that copy has the key saved on its own machine. To actually stop it, open <code>curvy://admin</code>, put that member id in the withdraw box, sign the policy and upload <code>policy.json</code> to the URL in their key. Suspending the member here stops them downloading again; the policy stops the browser.</p>
</div>
<?php page_foot();
