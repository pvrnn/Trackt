CREATE TABLE "pip_usage" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"questions" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "pip_usage" ADD CONSTRAINT "pip_usage_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;