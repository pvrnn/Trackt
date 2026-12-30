CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "catalog_media_embedding" (
	"media_id" uuid PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"content_hash" text NOT NULL,
	"embedding" vector(384) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalog_media_neighbor" (
	"source_id" uuid NOT NULL,
	"target_id" uuid NOT NULL,
	"similarity" real NOT NULL,
	CONSTRAINT "catalog_media_neighbor_source_id_target_id_pk" PRIMARY KEY("source_id","target_id"),
	CONSTRAINT "catalog_media_neighbor_no_self" CHECK ("catalog_media_neighbor"."source_id" <> "catalog_media_neighbor"."target_id")
);
--> statement-breakpoint
ALTER TABLE "catalog_media_embedding" ADD CONSTRAINT "catalog_media_embedding_media_id_catalog_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."catalog_media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_media_neighbor" ADD CONSTRAINT "catalog_media_neighbor_source_id_catalog_media_embedding_media_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."catalog_media_embedding"("media_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_media_neighbor" ADD CONSTRAINT "catalog_media_neighbor_target_id_catalog_media_embedding_media_id_fk" FOREIGN KEY ("target_id") REFERENCES "public"."catalog_media_embedding"("media_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_media_embedding_cosine_idx" ON "catalog_media_embedding" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "catalog_media_neighbor_target_idx" ON "catalog_media_neighbor" USING btree ("target_id");