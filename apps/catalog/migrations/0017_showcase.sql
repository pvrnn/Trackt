CREATE TABLE "catalog_showcase" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"year" integer,
	"genres" text[] NOT NULL,
	"status" text,
	"season_number" integer,
	"has_cover" boolean NOT NULL,
	"main_format" boolean NOT NULL,
	"audience" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalog_showcase" ADD CONSTRAINT "catalog_showcase_id_catalog_media_id_fk" FOREIGN KEY ("id") REFERENCES "public"."catalog_media"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "catalog_showcase_order_idx" ON "catalog_showcase" USING btree ("kind","has_cover" DESC NULLS LAST,"main_format" DESC NULLS LAST,"audience" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "catalog_showcase_title_idx" ON "catalog_showcase" USING btree ("kind","title","has_cover" DESC NULLS LAST,"season_number" NULLS FIRST,"id");
--> statement-breakpoint
-- Keep the format lists in sync with DERIVATIVE_FORMATS in @trackt/shared.
CREATE VIEW catalog_showcase_source AS
SELECT id, kind, title, year, genres, status, season_number, cover_url IS NOT NULL AS has_cover,
       CASE
         WHEN kind = 'anime' AND search_format IN ('tv short', 'special', 'ova', 'music', 'pv', 'cm') THEN false
         WHEN kind = 'manga' AND search_format = 'one shot' THEN false
         ELSE true
       END AS main_format,
       COALESCE(
         CASE WHEN search_popularity ~ '^[0-9]+$'
           AND pg_input_is_valid(search_popularity, 'bigint')
           THEN (search_popularity)::bigint END,
         CASE WHEN search_rating_count ~ '^[0-9]+$'
           AND pg_input_is_valid(search_rating_count, 'bigint')
           THEN (search_rating_count)::bigint END,
         0
       ) AS audience
FROM catalog_media
WHERE deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM unnest(genres) AS genre WHERE lower(genre) IN ('ecchi', 'hentai')
  );
--> statement-breakpoint
CREATE FUNCTION sync_catalog_showcase() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM catalog_showcase WHERE id = OLD.id;
  END IF;
  INSERT INTO catalog_showcase SELECT * FROM catalog_showcase_source WHERE id = NEW.id;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER catalog_media_showcase
  AFTER INSERT OR UPDATE OF kind, title, year, genres, status, season_number, cover_url, metadata, deleted_at
  ON catalog_media FOR EACH ROW EXECUTE FUNCTION sync_catalog_showcase();
--> statement-breakpoint
INSERT INTO catalog_showcase SELECT * FROM catalog_showcase_source;
--> statement-breakpoint
ANALYZE catalog_showcase;
