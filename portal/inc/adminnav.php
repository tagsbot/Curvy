<?php
declare(strict_types=1);
function admin_nav(string $here): void {
    $tabs = [
        'index'    => 'Overview',
        'codes'    => 'Invite codes',
        'users'    => 'Members',
        'keys'     => 'Licence keys',
        'releases' => 'Downloads',
    ];
    echo '<div class="row" style="margin:0 0 26px;gap:8px">';
    foreach ($tabs as $f => $label) {
        $on = $f === $here ? 'btn' : 'btn ghost';
        echo '<a class="' . $on . '" href="' . e($f) . '.php">' . e($label) . '</a>';
    }
    echo '</div>';
}
