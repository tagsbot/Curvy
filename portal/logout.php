<?php
declare(strict_types=1);
require __DIR__ . '/inc/helpers.php';
require __DIR__ . '/inc/auth.php';
boot();
logout();
header('Location: index.php');
