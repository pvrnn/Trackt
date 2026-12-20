ALTER TABLE "discord_link" ADD COLUMN "oauth_account_id" uuid;--> statement-breakpoint
ALTER TABLE "discord_link" ADD COLUMN "display_name" text;--> statement-breakpoint
ALTER TABLE "discord_link" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "discord_link" ADD COLUMN "visible" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "discord_link" ADD COLUMN "synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "discord_link" ADD CONSTRAINT "discord_link_oauth_account_id_account_id_fk" FOREIGN KEY ("oauth_account_id") REFERENCES "public"."account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "discord_login_identity" ON "account" USING btree ("account_id") WHERE "account"."provider_id" = 'discord';--> statement-breakpoint
CREATE UNIQUE INDEX "discord_login_owner" ON "account" USING btree ("user_id") WHERE "account"."provider_id" = 'discord';