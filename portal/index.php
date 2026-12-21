<?php
declare(strict_types=1);
require __DIR__ . '/inc/helpers.php';
if (!installed()) { header('Location: install.php'); exit; }
require __DIR__ . '/inc/auth.php';
require __DIR__ . '/inc/layout.php';
boot();
$u = current_user();
if ($u) redirect('dashboard.php');

page_head('Curvy');
?>
<h1>Curvy</h1>
<p class="lead">A fast, private Windows browser with a built-in ad blocker, PDF, Word and Excel editors, and a hardened, sandboxed core. Curvy is shared with a small group, not sold or listed publicly.</p>

<div class="card">
  <h3>Already a member?</h3>
  <p class="hint">Sign in to download Curvy and get your licence key.</p>
  <div class="row"><a class="btn" href="login.php">Sign in</a></div>
</div>

<div class="card">
  <h3>Got an invite code?</h3>
  <p class="hint">Accounts are free, but you need a code from us to create one.</p>
  <div class="row"><a class="btn ghost" href="register.php">Create an account</a></div>
</div>

<h2>What you get</h2>
<div class="card">
  <ul class="hint" style="margin:0;padding-left:18px;line-height:2">
    <li>Ad and tracker blocking built in, no extension needed</li>
    <li>PDF, Word and Excel files open and edit inside the browser</li>
    <li>Print preview with printer detection</li>
    <li>Video downloader, YouTube included</li>
    <li>Every page sandboxed, HTTPS enforced, downloads checked</li>
  </ul>
</div>
<?php page_foot();
