CREATE TABLE `sites` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`origin` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tools` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`kind` text NOT NULL,
	`source` text DEFAULT 'inferred' NOT NULL,
	`recipe` text NOT NULL,
	`input_schema` text NOT NULL,
	`last_verified_at` integer,
	`verify_status` text NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "tools_kind_check" CHECK("tools"."kind" in ('read', 'write')),
	CONSTRAINT "tools_source_check" CHECK("tools"."source" in ('inferred', 'webmcp'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tools_site_name_uq` ON `tools` (`site_id`,`name`);