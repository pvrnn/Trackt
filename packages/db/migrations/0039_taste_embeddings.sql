CREATE TABLE "media_embedding" (
	"media_id" uuid PRIMARY KEY NOT NULL,
	"content_hash" text NOT NULL,
	"model" text NOT NULL,
	"embedding" real[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_embedding_dimensions" CHECK (cardinality("media_embedding"."embedding") = 384)
);
--> statement-breakpoint
CREATE TABLE "user_taste_embedding" (
	"user_id" uuid NOT NULL,
	"kind" "media_kind" NOT NULL,
	"negative" boolean NOT NULL,
	"samples" integer NOT NULL,
	"model" text NOT NULL,
	"embedding" real[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_taste_embedding_user_id_kind_negative_pk" PRIMARY KEY("user_id","kind","negative"),
	CONSTRAINT "user_taste_embedding_dimensions" CHECK (cardinality("user_taste_embedding"."embedding") = 384),
	CONSTRAINT "user_taste_embedding_samples" CHECK ("user_taste_embedding"."samples" > 0)
);
--> statement-breakpoint
ALTER TABLE "media_embedding" ADD CONSTRAINT "media_embedding_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_taste_embedding" ADD CONSTRAINT "user_taste_embedding_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;