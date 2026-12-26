CREATE FUNCTION trackt_metadata_terms(value jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT ARRAY(
    SELECT item #>> '{}'
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE '[]'::jsonb END) AS item
    WHERE jsonb_typeof(item) = 'string'
  )
$$;--> statement-breakpoint
ALTER TABLE "catalog_media"
  ADD COLUMN "tags" text[] GENERATED ALWAYS AS (trackt_metadata_terms(metadata->'tags')) STORED,
  ADD COLUMN "moods" text[] GENERATED ALWAYS AS (trackt_metadata_terms(metadata->'moods')) STORED,
  ADD COLUMN "settings" text[] GENERATED ALWAYS AS (trackt_metadata_terms(metadata->'settings')) STORED,
  ADD COLUMN "universe_types" text[] GENERATED ALWAYS AS (trackt_metadata_terms(metadata->'universeTypes')) STORED;--> statement-breakpoint
CREATE INDEX "catalog_media_year_idx" ON "catalog_media" USING btree ("year");--> statement-breakpoint
CREATE INDEX "catalog_media_genres_gin_idx" ON "catalog_media" USING gin ("genres");--> statement-breakpoint
CREATE INDEX "catalog_media_tags_gin_idx" ON "catalog_media" USING gin ("tags");--> statement-breakpoint
CREATE INDEX "catalog_media_moods_gin_idx" ON "catalog_media" USING gin ("moods");--> statement-breakpoint
CREATE INDEX "catalog_media_settings_gin_idx" ON "catalog_media" USING gin ("settings");--> statement-breakpoint
CREATE INDEX "catalog_media_universe_types_gin_idx" ON "catalog_media" USING gin ("universe_types");
