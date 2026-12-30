CREATE TABLE "catalog_media_recommendation" (
	"source_id" uuid PRIMARY KEY NOT NULL,
	"source_seq" bigint NOT NULL,
	"version" integer NOT NULL,
	"popularity" real NOT NULL,
	"quality" real NOT NULL,
	"targets" uuid[] NOT NULL,
	"scores" real[] NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recommendation_scores_range" CHECK ("catalog_media_recommendation"."popularity" between 0 and 1 and "catalog_media_recommendation"."quality" between 0 and 1),
	CONSTRAINT "recommendation_targets" CHECK (cardinality("catalog_media_recommendation"."targets") = cardinality("catalog_media_recommendation"."scores") and cardinality("catalog_media_recommendation"."targets") <= 50 and not "catalog_media_recommendation"."source_id" = any("catalog_media_recommendation"."targets"))
);
--> statement-breakpoint
ALTER TABLE "catalog_media_recommendation" ADD CONSTRAINT "catalog_media_recommendation_source_id_catalog_media_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."catalog_media"("id") ON DELETE cascade ON UPDATE no action;