ALTER TABLE "catalog_media"
  ADD COLUMN "search_format" text GENERATED ALWAYS AS (metadata->>'format') STORED,
  ADD COLUMN "search_score" text GENERATED ALWAYS AS (metadata->>'providerScore') STORED,
  ADD COLUMN "search_popularity" text GENERATED ALWAYS AS (metadata->>'providerPopularity') STORED,
  ADD COLUMN "search_rating_count" text GENERATED ALWAYS AS (metadata->>'ratingCount') STORED;
