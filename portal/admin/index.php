<?php
declare(strict_types=1);
define('IN_ADMIN', true);
require __DIR__ . '/../inc/helpers.php';
require __DIR__ . '/../inc/auth.php';
require __DIR__ . '/../inc/layout.php';
require __DIR__ . '/../inc/adminnav.php';
boot();
require_admin();

$one = fn(string $sql) => (int)db()->query($sql)->fetch()['c'];
$members  = $one('SELECT COUNT(*) c FROM users WHERE is_admin = 0');
$blocked  = $one('SELECT COUNT(*) c FROM users WHERE status = "blocked"');
$freeKeys = $one('SELECT COUNT(*) c FROM licence_keys WHERE status = "free"');
$given    = $one('SELECT COUNT(*) c FROM licence_keys WHERE status = "assigned"');
$dls      = $one('SELECT COUNT(*) c FROM downloads');
$codes    = $one('SELECT COUNT(*) c FROM invites WHERE active = 1');

$recent = db()->query(
  'SELECT u.name, u.email, u.created_at, i.code
     FROM users u LEFT JOIN invites i ON i.id = u.invite_id
    WHERE u.is_admin = 0 ORDER BY u.id DESC LIMIT 8')->fetchAll();

page_head('Admin', true);
admin_nav('index');
?>
<h1>Overview</h1>
<?php if ($freeKeys === 0): ?>
  <div class="flash bad">There are no unused licence keys left. New members cannot be given one until you upload more.</div>
<?php elseif ($freeKeys < 5): ?>
  <div class="flash warn">Only <?= $freeKeys ?> licence keys left in the pool. Generate another batch soon.</div>
<?php endif; ?>

<div class="card">
  <div class="stat">
    <div><b><?= $members ?></b><span>members</span></div>
    <div><b><?= $given ?></b><span>keys given out</span></div>
    <div><b><?= $freeKeys ?></b><span>keys spare</span></div>
    <div><b><?= $dls ?></b><span>downloads</span></div>
    <div><b><?= $codes ?></b><span>live invite codes</span></div>
    <div><b><?= $blocked ?></b><span>suspended</span></div>
  </div>
</div>

<h2>Newest members</h2>
<div class="card">
  <?php if (!$recent): ?><p class="hint">Nobody has registered yet.</p><?php else: ?>
  <table>
    <tr><th>Name</th><th>Email</th><th>Invite code</th><th>Joined</th></tr>
    <?php foreach ($recent as $r): ?>
      <tr><td><?= e($r['name']) ?></td><td><?= e($r['email']) ?></td>
          <td><?= $r['code'] ? '<code>' . e($r['code']) . '</code>' : '&mdash;' ?></td>
          <td><?= e(date('j M Y', strtotime($r['created_at']))) ?></td></tr>
    <?php endforeach; ?>
  </table>
  <?php endif; ?>
</div>

<h2>How the pieces fit</h2>
<div class="card">
  <ol class="steps">
    <li>You make an <b>invite code</b> and give it to someone. Without a code they cannot register.</li>
    <li>They register, sign in, and the portal hands them one <b>licence key</b> from the pool.</li>
    <li>You keep the pool topped up from <code>curvy://admin</code> inside Curvy &mdash; the signing key never leaves your PC.</li>
    <li>To withdraw someone's access, suspend them here <i>and</i> add their member id to the policy file in Curvy. Suspending stops downloads; the policy stops the browser.</li>
  </ol>
</div>
<?php page_foot();
