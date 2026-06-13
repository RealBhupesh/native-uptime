PRAGMA foreign_keys = ON;

CREATE TABLE `sites` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `name` text NOT NULL,
  `primary_url` text NOT NULL,
  `enabled` integer DEFAULT true NOT NULL,
  `current_status` text DEFAULT 'unknown' NOT NULL,
  `certificate_warning_days` integer DEFAULT 14 NOT NULL,
  `certificate_expires_at` text,
  `last_certificate_check_at` text,
  `last_certificate_alert_at` text,
  `sandbox_hosts_json` text DEFAULT '[]' NOT NULL,
  `discovery_enabled` integer DEFAULT true NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);

CREATE TABLE `http_checks` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `site_id` integer NOT NULL,
  `kind` text NOT NULL,
  `name` text NOT NULL,
  `url` text NOT NULL,
  `method` text DEFAULT 'GET' NOT NULL,
  `headers_json` text DEFAULT '[]' NOT NULL,
  `body` text,
  `body_type` text,
  `assertions_json` text DEFAULT '[]' NOT NULL,
  `enabled` integer DEFAULT true NOT NULL,
  `current_status` text DEFAULT 'unknown' NOT NULL,
  `last_checked_at` text,
  `last_latency_ms` integer,
  `last_reason` text,
  `discovery_source` text,
  `confidence` integer,
  `deleted_discovery_key` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON DELETE cascade
);
CREATE INDEX `http_checks_site_idx` ON `http_checks` (`site_id`);
CREATE INDEX `http_checks_due_idx` ON `http_checks` (`enabled`,`last_checked_at`);

CREATE TABLE `http_check_secrets` (
  `check_id` integer PRIMARY KEY NOT NULL,
  `envelope_json` text NOT NULL,
  `key_version` integer DEFAULT 1 NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`check_id`) REFERENCES `http_checks`(`id`) ON DELETE cascade
);

CREATE TABLE `http_check_results` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `check_id` integer NOT NULL,
  `checked_at` text NOT NULL,
  `run_key` text NOT NULL,
  `manual` integer DEFAULT false NOT NULL,
  `state` text NOT NULL,
  `reason` text NOT NULL,
  `message` text NOT NULL,
  `status_code` integer,
  `latency_ms` integer NOT NULL,
  `assertions_json` text DEFAULT '[]' NOT NULL,
  `excerpt` text,
  UNIQUE (`run_key`),
  FOREIGN KEY (`check_id`) REFERENCES `http_checks`(`id`) ON DELETE cascade
);
CREATE INDEX `http_check_results_check_time_idx` ON `http_check_results` (`check_id`,`checked_at`);

CREATE TABLE `discovery_runs` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `site_id` integer NOT NULL,
  `status` text NOT NULL,
  `started_at` text NOT NULL,
  `completed_at` text,
  `candidates_found` integer DEFAULT 0 NOT NULL,
  `activated_count` integer DEFAULT 0 NOT NULL,
  `warnings_json` text DEFAULT '[]' NOT NULL,
  FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON DELETE cascade
);
CREATE INDEX `discovery_runs_site_time_idx` ON `discovery_runs` (`site_id`,`started_at`);

CREATE TABLE `discovery_candidates` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `site_id` integer NOT NULL,
  `normalized_url` text NOT NULL,
  `method` text DEFAULT 'GET' NOT NULL,
  `source` text NOT NULL,
  `confidence` integer NOT NULL,
  `decision` text NOT NULL,
  `first_seen_at` text NOT NULL,
  `last_seen_at` text NOT NULL,
  FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON DELETE cascade,
  UNIQUE (`site_id`,`normalized_url`,`method`)
);

CREATE TABLE `site_incidents` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `site_id` integer NOT NULL,
  `opened_at` text NOT NULL,
  `latest_failure_at` text NOT NULL,
  `closed_at` text,
  `cause` text NOT NULL,
  `opening_message` text NOT NULL,
  FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON DELETE cascade
);
CREATE INDEX `site_incidents_site_time_idx` ON `site_incidents` (`site_id`,`opened_at`);
CREATE UNIQUE INDEX `site_incidents_one_open_idx` ON `site_incidents` (`site_id`) WHERE `closed_at` IS NULL;

CREATE TABLE `incident_events` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `incident_id` integer NOT NULL,
  `check_id` integer,
  `kind` text NOT NULL,
  `occurred_at` text NOT NULL,
  `message` text NOT NULL,
  FOREIGN KEY (`incident_id`) REFERENCES `site_incidents`(`id`) ON DELETE cascade,
  FOREIGN KEY (`check_id`) REFERENCES `http_checks`(`id`) ON DELETE set null
);
CREATE INDEX `incident_events_incident_time_idx` ON `incident_events` (`incident_id`,`occurred_at`);

CREATE TABLE `incident_checks` (
  `incident_id` integer NOT NULL,
  `check_id` integer NOT NULL,
  `first_failed_at` text NOT NULL,
  `last_failed_at` text NOT NULL,
  `recovered_at` text,
  FOREIGN KEY (`incident_id`) REFERENCES `site_incidents`(`id`) ON DELETE cascade,
  FOREIGN KEY (`check_id`) REFERENCES `http_checks`(`id`) ON DELETE cascade,
  UNIQUE (`incident_id`,`check_id`)
);

CREATE TABLE `journeys` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `site_id` integer NOT NULL,
  `name` text NOT NULL,
  `enabled` integer DEFAULT true NOT NULL,
  `current_status` text DEFAULT 'unknown' NOT NULL,
  `last_run_at` text,
  `last_duration_ms` integer,
  `last_message` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON DELETE cascade
);
CREATE INDEX `journeys_site_idx` ON `journeys` (`site_id`);

CREATE TABLE `journey_steps` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `journey_id` integer NOT NULL,
  `position` integer NOT NULL,
  `type` text NOT NULL,
  `config_json` text NOT NULL,
  FOREIGN KEY (`journey_id`) REFERENCES `journeys`(`id`) ON DELETE cascade,
  UNIQUE (`journey_id`,`position`)
);

CREATE TABLE `journey_secrets` (
  `journey_id` integer PRIMARY KEY NOT NULL,
  `envelope_json` text NOT NULL,
  `key_version` integer DEFAULT 1 NOT NULL,
  `updated_at` text NOT NULL,
  FOREIGN KEY (`journey_id`) REFERENCES `journeys`(`id`) ON DELETE cascade
);

CREATE TABLE `journey_results` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `journey_id` integer NOT NULL,
  `checked_at` text NOT NULL,
  `run_key` text NOT NULL,
  `manual` integer DEFAULT false NOT NULL,
  `state` text NOT NULL,
  `message` text NOT NULL,
  `failed_step` integer,
  `duration_ms` integer NOT NULL,
  `artifact_url` text,
  UNIQUE (`run_key`),
  FOREIGN KEY (`journey_id`) REFERENCES `journeys`(`id`) ON DELETE cascade
);
CREATE INDEX `journey_results_journey_time_idx` ON `journey_results` (`journey_id`,`checked_at`);

CREATE TABLE `notifications` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `site_id` integer,
  `incident_id` integer,
  `kind` text NOT NULL,
  `idempotency_key` text NOT NULL UNIQUE,
  `status` text NOT NULL,
  `payload_json` text NOT NULL,
  `attempts` integer DEFAULT 0 NOT NULL,
  `next_attempt_at` text,
  `last_error` text,
  `created_at` text NOT NULL,
  `sent_at` text,
  FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON DELETE set null,
  FOREIGN KEY (`incident_id`) REFERENCES `site_incidents`(`id`) ON DELETE set null
);
CREATE INDEX `notifications_due_idx` ON `notifications` (`status`,`next_attempt_at`);

CREATE TABLE `operational_warnings` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `site_id` integer,
  `kind` text NOT NULL,
  `message` text NOT NULL,
  `occurred_at` text NOT NULL,
  `resolved_at` text,
  FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON DELETE cascade
);
CREATE INDEX `operational_warnings_site_time_idx` ON `operational_warnings` (`site_id`,`occurred_at`);

INSERT INTO `sites` (
  `id`, `name`, `primary_url`, `enabled`, `current_status`,
  `certificate_warning_days`, `certificate_expires_at`,
  `last_certificate_check_at`, `last_certificate_alert_at`,
  `created_at`, `updated_at`
)
SELECT
  `id`, `name`, `url`, `enabled`,
  CASE `current_status` WHEN 'up' THEN 'healthy' ELSE `current_status` END,
  `certificate_warning_days`, `certificate_expires_at`,
  `last_certificate_check_at`, `last_certificate_alert_at`,
  `created_at`, `updated_at`
FROM `monitors`;

INSERT INTO `http_checks` (
  `id`, `site_id`, `kind`, `name`, `url`, `method`, `assertions_json`,
  `enabled`, `current_status`, `last_checked_at`, `last_latency_ms`,
  `last_reason`, `created_at`, `updated_at`
)
SELECT
  `id`, `id`, 'primary', `name`, `url`, 'GET',
  CASE WHEN `keyword` IS NULL OR `keyword` = ''
    THEN '[{"type":"status","min":200,"max":399,"critical":true}]'
    ELSE '[{"type":"status","min":200,"max":399,"critical":true},{"type":"text","value":' || json_quote(`keyword`) || ',"critical":true}]'
  END,
  `enabled`, CASE `current_status` WHEN 'up' THEN 'healthy' ELSE `current_status` END,
  `last_checked_at`, `last_latency_ms`, `last_reason`, `created_at`, `updated_at`
FROM `monitors`;

INSERT INTO `http_check_results` (
  `id`, `check_id`, `checked_at`, `run_key`, `manual`, `state`, `reason`,
  `message`, `status_code`, `latency_ms`, `assertions_json`
)
SELECT
  `id`, `monitor_id`, `checked_at`, 'legacy:' || `id`, 0,
  CASE WHEN `ok` = 1 THEN 'healthy' ELSE 'down' END,
  `reason`, `message`, `status_code`, `latency_ms`, '[]'
FROM `checks`;

INSERT INTO `site_incidents` (
  `id`, `site_id`, `opened_at`, `latest_failure_at`, `closed_at`, `cause`, `opening_message`
)
SELECT `id`, `monitor_id`, `opened_at`, `opened_at`, `closed_at`, `cause`, `opening_message`
FROM `incidents`;

INSERT INTO `incident_checks` (`incident_id`, `check_id`, `first_failed_at`, `last_failed_at`, `recovered_at`)
SELECT `id`, `monitor_id`, `opened_at`, `opened_at`, `closed_at`
FROM `incidents`;
