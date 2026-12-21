<?php
/* Database connection and the one-time schema. */
declare(strict_types=1);

function db(): PDO {
    static $pdo = null;
    if ($pdo instanceof PDO) return $pdo;
    $c = require __DIR__ . '/config.php';
    $dsn = "mysql:host={$c['db_host']};dbname={$c['db_name']};charset=utf8mb4";
    $pdo = new PDO($dsn, $c['db_user'], $c['db_pass'], [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
    ]);
    return $pdo;
}

function cfg(string $key, $fallback = null) {
    static $c = null;
    if ($c === null) $c = require __DIR__ . '/config.php';
    return $c[$key] ?? $fallback;
}

const SCHEMA = <<<'SQL'
CREATE TABLE IF NOT EXISTS users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(120) NOT NULL,
  email         VARCHAR(190) NOT NULL UNIQUE,
  pass_hash     VARCHAR(255) NOT NULL,
  is_admin      TINYINT(1)   NOT NULL DEFAULT 0,
  status        ENUM('active','blocked') NOT NULL DEFAULT 'active',
  invite_id     INT NULL,
  created_at    DATETIME NOT NULL,
  last_login    DATETIME NULL,
  last_ip       VARCHAR(45) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS invites (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(64) NOT NULL UNIQUE,
  label       VARCHAR(190) NULL,
  max_uses    INT NOT NULL DEFAULT 1,
  used_count  INT NOT NULL DEFAULT 0,
  expires_at  DATE NULL,
  active      TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS licence_keys (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  member_id   VARCHAR(64) NOT NULL UNIQUE,
  key_text    TEXT NOT NULL,
  expires_at  DATE NULL,
  batch       VARCHAR(64) NULL,
  user_id     INT NULL,
  assigned_at DATETIME NULL,
  status      ENUM('free','assigned','void') NOT NULL DEFAULT 'free',
  created_at  DATETIME NOT NULL,
  INDEX (status), INDEX (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS releases (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  version     VARCHAR(32) NOT NULL,
  kind        ENUM('installer','portable') NOT NULL DEFAULT 'installer',
  filename     VARCHAR(190) NOT NULL,
  display_name VARCHAR(190) NULL,
  size_bytes  BIGINT NOT NULL DEFAULT 0,
  sha256      VARCHAR(64) NULL,
  notes       TEXT NULL,
  is_current  TINYINT(1) NOT NULL DEFAULT 0,
  created_at  DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS downloads (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT NOT NULL,
  release_id INT NULL,
  ip         VARCHAR(45) NULL,
  created_at DATETIME NOT NULL,
  INDEX (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS login_attempts (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  ip         VARCHAR(45) NOT NULL,
  email      VARCHAR(190) NULL,
  ok         TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  INDEX (ip, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
SQL;
