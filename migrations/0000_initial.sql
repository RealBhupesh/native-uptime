PRAGMA foreign_keys = ON;

CREATE TABLE `monitors` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `name` text NOT NULL,
  `url` text NOT NULL,
  `keyword` text,
  `enabled` integer DEFAULT true NOT NULL,
  `certificate_warning_days` integer DEFAULT 14 NOT NULL,
  `current_status` text DEFAULT 'unknown' NOT NULL,
  `last_checked_at` text,
  `last_latency_ms` integer,
  `last_reason` text,
  `certificate_expires_at` text,
  `last_certificate_check_at` text,
  `last_certificate_alert_at` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);

CREATE TABLE `checks` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `monitor_id` integer NOT NULL,
  `checked_at` text NOT NULL,
  `ok` integer NOT NULL,
  `reason` text NOT NULL,
  `message` text NOT NULL,
  `status_code` integer,
  `latency_ms` integer NOT NULL,
  FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `checks_monitor_time_idx` ON `checks` (`monitor_id`,`checked_at`);

CREATE TABLE `incidents` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `monitor_id` integer NOT NULL,
  `opened_at` text NOT NULL,
  `closed_at` text,
  `cause` text NOT NULL,
  `opening_message` text NOT NULL,
  FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX `incidents_monitor_time_idx` ON `incidents` (`monitor_id`,`opened_at`);

CREATE TABLE `leases` (
  `key` text PRIMARY KEY NOT NULL,
  `expires_at` text NOT NULL
);

CREATE TABLE `alert_deliveries` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `monitor_id` integer,
  `kind` text NOT NULL,
  `sent_at` text NOT NULL,
  `successful` integer NOT NULL,
  `error` text,
  FOREIGN KEY (`monitor_id`) REFERENCES `monitors`(`id`) ON UPDATE no action ON DELETE set null
);

