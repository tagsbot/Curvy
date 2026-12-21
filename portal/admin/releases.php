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

$dir = __DIR__ . '/../storage/releases';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $act = (string)($_POST['act'] ?? '');

    if ($act === 'upload') {
        $ver  = trim((string)($_POST['version'] ?? ''));
        $kind = ($_POST['kind'] ?? 'installer') === 'portable' ? 'portable' : 'installer';
        $notes = trim((string)($_POST['notes'] ?? ''));

        if ($ver === '' || !preg_match('/^[0-9][0-9.]{0,15}$/', $ver)) {
            flash('Enter a version like 1.6.0', 'bad');
            redirect('releases.php');
        }
        if (!isset($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
            $why = ($_FILES['file']['error'] ?? -1) === UPLOAD_ERR_INI_SIZE
                 ? 'The file is bigger than this hosting allows in one upload. Upload it with File Manager or FTP into storage/releases/ instead, then use "Register a file already on the server" below.'
                 : 'The upload did not arrive.';
            flash($why, 'bad');
            redirect('releases.php');
        }
        $shown = basename((string)$_FILES['file']['name']);
        if (!preg_match('/\.exe$/i', $shown)) { flash('Only .exe installers, please.', 'bad'); redirect('releases.php'); }
        $shown = preg_replace('/[^A-Za-z0-9._-]/', '-', $shown);
        $name  = stored_name($shown);
        if (!is_dir($dir)) @mkdir($dir, 0755, true);
        if (!move_uploaded_file($_FILES['file']['tmp_name'], $dir . '/' . $name)) {
            flash('Could not save the file. Check that storage/releases is writable.', 'bad');
            redirect('releases.php');
        }
        add_release($ver, $kind, $name, $shown, $notes);
        flash('Uploaded ' . $name);
        redirect('releases.php');
    }

    if ($act === 'register') {
        $ver  = trim((string)($_POST['version'] ?? ''));
        $kind = ($_POST['kind'] ?? 'installer') === 'portable' ? 'portable' : 'installer';
        $shown = basename(trim((string)($_POST['filename'] ?? '')));
        $notes = trim((string)($_POST['notes'] ?? ''));
        if ($ver === '' || $shown === '' || !is_file($dir . '/' . $shown)) {
            flash('No such file in storage/releases/. Check the name.', 'bad');
            redirect('releases.php');
        }
        /* rename it to something nobody can guess, so the file is not
           reachable by URL even if the folder rules are ignored */
        $name = stored_name($shown);
        if (!@rename($dir . '/' . $shown, $dir . '/' . $name)) {
            flash('Could not rename the file in storage/releases. Check folder permissions.', 'bad');
            redirect('releases.php');
        }
        add_release($ver, $kind, $name, $shown, $notes);
        flash('Registered ' . $shown);
        redirect('releases.php');
    }

    if ($act === 'current') {
        db()->exec('UPDATE releases SET is_current = 0');
        $st = db()->prepare('UPDATE releases SET is_current = 1 WHERE id = ?');
        $st->execute([(int)($_POST['id'] ?? 0)]);
        flash('That is now the version members are offered.');
        redirect('releases.php');
    }

    if ($act === 'delete') {
        $st = db()->prepare('SELECT * FROM releases WHERE id = ?');
        $st->execute([(int)($_POST['id'] ?? 0)]);
        $r = $st->fetch();
        if ($r) {
            $p = $dir . '/' . basename($r['filename']);
            if (is_file($p)) @unlink($p);
            db()->prepare('DELETE FROM releases WHERE id = ?')->execute([$r['id']]);
            flash('Removed.');
        }
        redirect('releases.php');
    }
}

function stored_name(string $shown): string {
    return bin2hex(random_bytes(12)) . '__' . $shown;
}

function add_release(string $ver, string $kind, string $name, string $shown, string $notes): void {
    $dir = __DIR__ . '/../storage/releases';
    $path = $dir . '/' . $name;
    $size = (int)filesize($path);
    /* hashing 120 MB takes a moment but gives members something to check */
    $hash = @hash_file('sha256', $path) ?: null;
    db()->exec('UPDATE releases SET is_current = 0');
    $st = db()->prepare('INSERT INTO releases (version, kind, filename, display_name, size_bytes, sha256, notes, is_current, created_at)
                         VALUES (?,?,?,?,?,?,?,1,?)');
    $st->execute([$ver, $kind, $name, $shown, $size, $hash, $notes ?: null, now()]);
}

$rows = db()->query('SELECT r.*, (SELECT COUNT(*) FROM downloads d WHERE d.release_id = r.id) dls
                     FROM releases r ORDER BY r.id DESC')->fetchAll();
$loose = array_values(array_diff(
    array_map('basename', glob($dir . '/*.exe') ?: []),
    array_column($rows, 'filename')
));
$maxUpload = ini_get('upload_max_filesize');

page_head('Downloads', true);
admin_nav('releases');
?>
<h1>Downloads</h1>
<p class="lead">The installer members get. Only signed-in members can reach the file &mdash; it is served by a script, never linked directly.</p>

<div class="card">
  <h3>Upload an installer</h3>
  <p class="hint">This hosting accepts uploads up to <b><?= e($maxUpload) ?></b> through the browser. Curvy's installer is around 124 MB, so if that limit is smaller, put the file in <code>storage/releases/</code> with File Manager or FTP and register it below instead.</p>
  <form method="post" enctype="multipart/form-data">
    <?= csrf_field() ?>
    <input type="hidden" name="act" value="upload">
    <div class="grid2">
      <div><label for="version">Version</label><input id="version" name="version" type="text" placeholder="1.6.0" required></div>
      <div><label for="kind">Kind</label><select id="kind" name="kind">
        <option value="installer">Installer</option><option value="portable">Portable</option></select></div>
    </div>
    <label for="file">File (.exe)</label>
    <input id="file" name="file" type="file" accept=".exe" required>
    <label for="notes">What changed (members see this)</label>
    <textarea id="notes" name="notes" style="min-height:80px;font-family:inherit;font-size:14px"></textarea>
    <div class="row"><button class="btn" type="submit">Upload and make current</button></div>
  </form>
</div>

<?php if ($loose): ?>
<div class="card">
  <h3>Register a file already on the server</h3>
  <p class="hint">These .exe files are sitting in <code>storage/releases/</code> but are not registered yet.</p>
  <form method="post">
    <?= csrf_field() ?>
    <input type="hidden" name="act" value="register">
    <div class="grid2">
      <div><label for="filename">File</label><select id="filename" name="filename">
        <?php foreach ($loose as $f): ?><option><?= e($f) ?></option><?php endforeach; ?></select></div>
      <div><label for="version2">Version</label><input id="version2" name="version" type="text" placeholder="1.6.0" required></div>
    </div>
    <label for="notes2">What changed</label>
    <textarea id="notes2" name="notes" style="min-height:80px;font-family:inherit;font-size:14px"></textarea>
    <div class="row"><button class="btn" type="submit">Register and make current</button></div>
  </form>
</div>
<?php endif; ?>

<div class="card">
  <table>
    <tr><th>Version</th><th>File</th><th>Size</th><th>Downloads</th><th>Added</th><th></th></tr>
    <?php foreach ($rows as $r): ?>
      <tr>
        <td><?= e($r['version']) ?> <span class="pill mute"><?= e($r['kind']) ?></span>
            <?php if ((int)$r['is_current'] === 1): ?><span class="pill ok">current</span><?php endif; ?></td>
        <td class="hint"><?= e($r['display_name'] ?: $r['filename']) ?><?= is_file($dir . '/' . $r['filename']) ? '' : ' <span class="pill bad">missing</span>' ?></td>
        <td><?= e(bytes((int)$r['size_bytes'])) ?></td>
        <td><?= (int)$r['dls'] ?></td>
        <td><?= e(date('j M Y', strtotime($r['created_at']))) ?></td>
        <td style="white-space:nowrap">
          <?php if ((int)$r['is_current'] !== 1): ?>
          <form method="post" style="display:inline"><?= csrf_field() ?>
            <input type="hidden" name="id" value="<?= (int)$r['id'] ?>"><input type="hidden" name="act" value="current">
            <button class="btn ghost" type="submit">Make current</button></form>
          <?php endif; ?>
          <form method="post" style="display:inline" onsubmit="return confirm('Delete this build and its file?')">
            <?= csrf_field() ?><input type="hidden" name="id" value="<?= (int)$r['id'] ?>">
            <input type="hidden" name="act" value="delete">
            <button class="btn ghost" type="submit">Delete</button></form>
        </td>
      </tr>
    <?php endforeach; ?>
  </table>
</div>
<?php page_foot();
