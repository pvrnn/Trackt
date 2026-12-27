CREATE TABLE "discord_ballot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"guild_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"message_id" text,
	"host_discord_id" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"ballot" jsonb NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"synced" integer DEFAULT 0 NOT NULL
);
