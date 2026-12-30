# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy>=2.1,<3", "onnxruntime>=1.22,<2", "psycopg[binary]>=3.2,<4", "tokenizers==0.22.2"]
# ///
"""Re-encode only the reference sources and search unchanged target vectors."""

import json
import os
import sys
from pathlib import Path

import psycopg

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2] / "apps/catalog"))
from embeddings import DEFAULT_DB, VERSION, Encoder, document


def probe(db, encoder, source):
    title, kind, genres, metadata, description = db.execute(
        "SELECT title,kind,genres,metadata,description FROM catalog_media WHERE id=%s", (source,)
    ).fetchone()
    results = {}
    for key, name in (("control", title), ("noTitle", "")):
        text = document(name, kind, genres, metadata, description)
        vector = encoder.vectors([encoder.tokenizer.encode(text).ids])[0]
        # The extra arithmetic forces an exhaustive sort instead of an HNSW scan.
        rows = db.execute(
            """
            SELECT e.media_id FROM catalog_media_embedding e
            JOIN catalog_media m ON m.id=e.media_id
            WHERE e.model=%s AND m.kind=%s AND m.deleted_at IS NULL
              AND coalesce(m.season_number,1)<=1 AND lower(trim(m.title))<>lower(trim(%s))
            ORDER BY (e.embedding <=> %s::vector) + 0, e.media_id LIMIT 50
            """,
            (VERSION, kind, title, vector.tolist()),
        )
        results[key] = [str(row[0]) for row in rows]
    return results


if __name__ == "__main__":
    with psycopg.connect(os.environ.get("CATALOG_DATABASE_URL", DEFAULT_DB)) as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        encoder = Encoder(2)
        sources = [
            line.split("\t")[0] for line in (HERE / "references.tsv").read_text().splitlines()
        ]
        print(json.dumps({source: probe(db, encoder, source) for source in sources}))
