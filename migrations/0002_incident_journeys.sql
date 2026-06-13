CREATE TABLE `incident_journeys` (
  `incident_id` integer NOT NULL,
  `journey_id` integer NOT NULL,
  `first_failed_at` text NOT NULL,
  `last_failed_at` text NOT NULL,
  `recovered_at` text,
  FOREIGN KEY (`incident_id`) REFERENCES `site_incidents`(`id`) ON DELETE cascade,
  FOREIGN KEY (`journey_id`) REFERENCES `journeys`(`id`) ON DELETE cascade,
  UNIQUE (`incident_id`,`journey_id`)
);
