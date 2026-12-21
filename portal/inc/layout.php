<?php
declare(strict_types=1);

function page_head(string $title, bool $wide = false): void {
    $u = function_exists('current_user') ? current_user() : null;
    ?><!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title><?= e($title) ?> &middot; Curvy</title>
<link rel="stylesheet" href="<?= e(asset('assets/style.css')) ?>">
</head><body>
<header class="top">
  <a class="brand" href="<?= e(base()) ?>index.php"><span class="mark">C</span> Curvy</a>
  <nav>
    <?php if ($u): ?>
      <a href="<?= e(base()) ?>dashboard.php">My account</a>
      <?php if ((int)$u['is_admin'] === 1): ?><a href="<?= e(base()) ?>admin/index.php">Admin</a><?php endif; ?>
      <a href="<?= e(base()) ?>logout.php">Sign out</a>
    <?php else: ?>
      <a href="<?= e(base()) ?>login.php">Sign in</a>
    <?php endif; ?>
  </nav>
</header>
<main class="<?= $wide ? 'wide' : '' ?>">
<?php
    $f = flash();
    if ($f) echo '<div class="flash ' . e($f['k']) . '">' . e($f['m']) . '</div>';
}

function page_foot(): void {
    ?>
</main>
<footer>Curvy &middot; a private build. Questions go to whoever gave you your invite code.</footer>
</body></html><?php
}

/* Works whether the portal sits at the root of a subdomain or in a
   subfolder, and whether the page is at the top level or in /admin. */
function base(): string {
    return defined('IN_ADMIN') ? '../' : '';
}
function asset(string $p): string { return base() . $p; }
