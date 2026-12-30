# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy>=2.1,<3", "onnxruntime>=1.22,<2", "psycopg[binary]>=3.2,<4", "tokenizers==0.22.2"]
# ///
"""Compute exact cosines against every eligible format, without writing to PostgreSQL."""
import hashlib
import html
import json
import os
import re
import sys
import time
from itertools import batched
from pathlib import Path

import numpy as np
import psycopg

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "apps/catalog"))
from embeddings import DEFAULT_DB, Encoder, VERSION

OUT = ROOT / "data/recommendation-benchmark"


def fields(description, tags, moods, settings, worlds):
    text = html.unescape(re.sub(r"<[^>]+>", " ", description or ""))
    return {
        "story": " ".join(text.split()),
        "themes": ", ".join(tags),
        "mood": ", ".join(moods),
        "world": ", ".join(dict.fromkeys(settings + worlds)),
    }


def encode(model, texts):
    unique = sorted(set(texts) - {""})
    indices = {value: i for i, value in enumerate(unique)}
    matrix = np.zeros((len(unique) + 1, 384), dtype=np.float32)
    start = time.monotonic()
    for chunk in batched(range(len(unique)), 4096):
        tokens = model.tokenizer.encode_batch(["passage: " + unique[i] for i in chunk])
        order = sorted(range(len(tokens)), key=lambda i: len(tokens[i].ids))
        for batch in batched(order, 6):
            result = model.vectors([tokens[i].ids for i in batch])
            matrix[[chunk[i] for i in batch]] = result
        print(f"{chunk[-1]+1}/{len(unique)} documents in {time.monotonic() - start:.1f}s", flush=True)
    return matrix[[indices.get(t, -1) for t in texts]], len(unique)


def save_scores(name, matrix, sources):
    scores = matrix[sources] @ matrix.T
    valid = np.any(matrix, axis=1)
    scores[:, ~valid] = np.nan
    scores[~valid[sources], :] = np.nan
    scores.astype("<f4").tofile(OUT / f"cosine-{name}.bin")


def story_only():
    baseline = json.loads((OUT / "weighted.json").read_text())
    ids = [case["id"] for case in baseline["cases"]]
    digest = hashlib.sha256()
    texts = []
    order = []
    with psycopg.connect(os.environ.get("CATALOG_DATABASE_URL", DEFAULT_DB)) as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        with db.cursor(name="stories") as cursor:
            cursor.execute("""
                SELECT id::text, coalesce(description,'') FROM catalog_media
                WHERE deleted_at IS NULL AND (id=ANY(%s::uuid[]) OR
                    (coalesce(season_number,1)<=1 AND NOT genres && array['ecchi','hentai']))
                ORDER BY id
            """, (ids,))
            for uid, text in cursor:
                digest.update((uid + text + "\0").encode())
                order.append(uid)
                texts.append(fields(text, [], [], [], [])["story"])
    matrix, count = encode(Encoder(7), texts)
    save_scores("pinned", matrix, [order.index(uid) for uid in ids])
    result = dict(model=VERSION, sources=ids, count=count, fingerprint=digest.hexdigest())
    (OUT / "stories.json").write_text(json.dumps(result))


def main():
    old = json.loads((OUT / "weighted.json").read_text())
    ids = [case["id"] for case in old["cases"]]
    inputs = {}
    vectors = []
    with psycopg.connect(os.environ.get("CATALOG_DATABASE_URL", DEFAULT_DB)) as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        size, seq = db.execute("SELECT count(*),max(seq) FROM catalog_media WHERE deleted_at IS NULL").fetchone()
        if dict(size=size, version=seq) != old["catalog"]:
            raise ValueError("Catalog changed, refresh weighted baseline")
        with db.cursor(name="documents", binary=True) as cursor:
            cursor.execute("""
                SELECT m.id, m.description, m.tags, m.moods, m.settings, m.universe_types,
                       e.embedding::real[],e.model
                FROM catalog_media m LEFT JOIN catalog_media_embedding e ON m.id=e.media_id
                WHERE m.deleted_at IS NULL AND (m.id=ANY(%s::uuid[]) OR
                      (coalesce(m.season_number,1)<=1 AND NOT m.genres && array['ecchi','hentai']))
                ORDER BY m.id
            """, (ids,))
            for uid, description, tags, moods, settings, worlds, vector, version in cursor:
                if version != VERSION:
                    raise ValueError(f"Missing or incompatible vector for {uid}")
                inputs[str(uid)] = fields(description, tags, moods, settings, worlds)
                vectors.append(np.asarray(vector, dtype=np.float32))
    order = list(inputs)
    sources = [order.index(uid) for uid in ids]
    matrix = np.stack(vectors)
    del vectors
    save_scores("global", matrix / np.linalg.norm(matrix, axis=1, keepdims=True), sources)
    del matrix
    counts = {}
    model = Encoder(7)
    for name in ("themes", "mood", "world", "story"):
        print(name, flush=True)
        matrix, counts[name] = encode(model, [work[name] for work in inputs.values()])
        save_scores(name, matrix, sources)
        del matrix
    result = dict(model=VERSION, catalog=old["catalog"], order=order, sources=ids, counts=counts)
    (OUT / "cosines.json").write_text(json.dumps(result))


if __name__ == "__main__":
    story_only() if "--story-only" in sys.argv else main()
