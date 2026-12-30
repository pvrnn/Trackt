# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy>=2.1,<3", "onnxruntime>=1.22,<2", "psycopg[binary]>=3.2,<4", "tokenizers==0.22.2"]
# ///
"""Offline catalog indexing. Run with uv run embeddings.py from apps/catalog."""

import argparse
import hashlib
import html
import os
import re
import sys
import time
from itertools import batched
from pathlib import Path
from urllib.request import urlretrieve

import numpy as np
import onnxruntime as ort
import psycopg
from tokenizers import Tokenizer

REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
MODEL = f"intfloat/multilingual-e5-small@{REVISION}/onnx"
WEIGHTS = "model_qint8_avx512_vnni.onnx"
FILES = {
    WEIGHTS: "dd476dd0c2514e9b9be83aeb3853fac0763e0bdf4a71645407587d77c48a2d88",
    "tokenizer.json": "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",
}
VERSION = f"{MODEL}/{WEIGHTS}:mean:256:v1"
CACHE = Path.home() / ".cache/trackt/multilingual-e5-small"
DEFAULT_DB = "postgres://trackt:trackt@localhost:5433/trackt_catalog"


def artifact(name):
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / name
    if not path.exists():
        temp = path.with_suffix(f".{os.getpid()}.part")
        urlretrieve(
            f"https://huggingface.co/intfloat/multilingual-e5-small/resolve/{REVISION}/onnx/{name}",
            temp,
        )
        if hashlib.sha256(temp.read_bytes()).hexdigest() != FILES[name]:
            raise ValueError(f"Invalid download for {name}")
        temp.replace(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != FILES[name]:
        raise ValueError(f"Invalid cached file {path}")
    return str(path)


class Encoder:
    def __init__(self, threads):
        self.tokenizer = Tokenizer.from_file(artifact("tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=256)
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        self.session = ort.InferenceSession(
            artifact(WEIGHTS), options, providers=["CPUExecutionProvider"]
        )

    def vectors(self, sequences):
        ids = np.full((len(sequences), max(map(len, sequences))), 1, dtype=np.int64)
        mask = np.zeros_like(ids)
        for i, sequence in enumerate(sequences):
            ids[i, : len(sequence)] = sequence
            mask[i, : len(sequence)] = 1
        (hidden,) = self.session.run(
            None, {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)}
        )
        # Padding must not contribute to E5's mean pooling.
        pooled = (hidden * mask[..., None].astype(np.float32)).sum(axis=1)
        pooled /= mask.sum(axis=1, keepdims=True)
        norms = np.linalg.norm(pooled, axis=1, keepdims=True)
        if not np.isfinite(norms).all() or (norms == 0).any():
            raise ValueError("Invalid embedding")
        return pooled / norms


def document(title, kind, genres, metadata, description):
    parts = [f"passage: {title} ({kind})"]
    for field, values in [
        ("Genres", genres),
        ("Themes", metadata.get("tags")),
        ("Mood", metadata.get("moods")),
        ("Pacing", metadata.get("pacing")),
        ("Setting", metadata.get("settings")),
        ("World", metadata.get("universeTypes")),
        ("Universe", metadata.get("universes")),
        ("Gameplay", metadata.get("gameplayMechanics")),
        ("Modes", metadata.get("gameModes")),
        ("World structure", metadata.get("worldStructures")),
        ("Perspective", metadata.get("cameraPerspectives")),
    ]:
        if isinstance(values, list):
            values = ", ".join(x for x in values if isinstance(x, str) and x)
        if isinstance(values, str) and values:
            parts.append(f"{field}: {values}")
    if description:
        parts.append(html.unescape(re.sub(r"<[^>]+>", " ", description)))
    return " ".join(". ".join(parts).split())


def populate(db, threads):
    encoder = None
    start = time.monotonic()
    total = changed = 0
    last = None
    while True:
        rows = db.execute(
            """
            SELECT m.id, m.title, m.kind, m.genres, m.metadata, m.description,
                   e.model, e.content_hash FROM catalog_media m
            LEFT JOIN catalog_media_embedding e ON e.media_id = m.id
            WHERE m.deleted_at IS NULL AND (%s::uuid IS NULL OR m.id > %s)
            ORDER BY m.id LIMIT 512
        """,
            (last, last),
        ).fetchall()
        if not rows:
            break
        last = rows[-1][0]
        total += len(rows)
        pending = []
        for media_id, title, kind, genres, metadata, description, model, previous in rows:
            text = document(title, kind, genres, metadata, description)
            digest = hashlib.sha256(text.encode()).hexdigest()
            if model != VERSION or previous != digest:
                pending.append((media_id, digest, text))
        if not pending:
            continue
        if encoder is None:
            encoder = Encoder(threads)
        tokens = encoder.tokenizer.encode_batch([p[2] for p in pending])
        ordered = sorted(zip(pending, tokens), key=lambda item: len(item[1].ids))
        updates = []
        for batch in batched(ordered, 6):
            vectors = encoder.vectors([t.ids for _, t in batch])
            for ((media_id, digest, _), _), vector in zip(batch, vectors, strict=True):
                updates.append((media_id, VERSION, digest, vector.tolist()))
        with db.transaction(), db.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO catalog_media_embedding (media_id, model, content_hash, embedding)
                VALUES (%s, %s, %s, %s::vector)
                ON CONFLICT (media_id) DO UPDATE SET
                    model = excluded.model, content_hash = excluded.content_hash,
                    embedding = excluded.embedding, updated_at = now()
            """,
                updates,
            )
        changed += len(updates)
        print(
            f"scanned={total} embedded={changed} rate={changed / (time.monotonic() - start):.1f}/s",
            flush=True,
        )
    removed = db.execute("""
        DELETE FROM catalog_media_embedding e USING catalog_media m
        WHERE e.media_id = m.id AND m.deleted_at IS NOT NULL
    """).rowcount
    print(f"scanned={total} updated={changed} removed={removed}", flush=True)


def search(db, text, kind, threads):
    encoder = Encoder(threads)
    tokens = encoder.tokenizer.encode("query: " + text)
    vector = encoder.vectors([tokens.ids])[0].tolist()
    # HNSW filters by kind after scanning. Keep searching until the limit is met.
    db.execute("SET hnsw.iterative_scan = strict_order")
    db.execute("SET hnsw.ef_search = 300")
    rows = db.execute(
        """
        SELECT m.kind, m.title, m.year, 1 - (e.embedding <=> %(vector)s::vector)
        FROM catalog_media_embedding e JOIN catalog_media m ON m.id=e.media_id
        WHERE e.model=%(model)s AND m.deleted_at IS NULL
          AND (%(kind)s::text IS NULL OR m.kind=%(kind)s)
          AND coalesce(m.season_number,1) <= 1
        ORDER BY e.embedding <=> %(vector)s::vector LIMIT 10
    """,
        {"model": VERSION, "vector": vector, "kind": kind},
    ).fetchall()
    for media_kind, title, year, score in rows:
        print(f"{score:.4f}  {media_kind}  {title} ({year or '?'})")


def complete_count(db):
    total, ready = db.execute(
        """
        SELECT count(*), count(*) FILTER (WHERE e.model=%s)
        FROM catalog_media m LEFT JOIN catalog_media_embedding e ON e.media_id=m.id
        WHERE m.deleted_at IS NULL
    """,
        (VERSION,),
    ).fetchone()
    if not total or total != ready:
        raise RuntimeError(f"Only {ready}/{total} live works have a current embedding")
    return total


def export(db):
    with db.transaction(), db.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        print(VERSION, complete_count(db), sep="\t", flush=True)
        with cur.copy("""
            COPY (SELECT e.media_id, e.content_hash, e.embedding,
                    encode(convert_to(jsonb_build_object(
                      'genres', m.genres, 'targets', coalesce(r.targets, '{}'::uuid[]),
                      'metadata', jsonb_strip_nulls(jsonb_build_object(
                        'tags', m.tags, 'moods', m.moods, 'settings', m.settings,
                        'universeTypes', m.universe_types, 'universes', m.universes,
                        'pacing', m.metadata->'pacing', 'providerPopularity', m.search_popularity,
                        'ratingMean', coalesce(m.metadata->>'ratingMean', m.search_score),
                        'ratingCount', m.search_rating_count
                      )))::text, 'UTF8'), 'hex')
                  FROM catalog_media_embedding e JOIN catalog_media m ON m.id=e.media_id
                  LEFT JOIN catalog_media_recommendation r
                    ON r.source_id=m.id AND r.source_seq=m.seq
                  WHERE m.deleted_at IS NULL ORDER BY e.media_id) TO STDOUT
        """) as rows:
            for row in rows:
                sys.stdout.buffer.write(row)


def nearest(rows, limit=50):
    if not rows:
        return
    ids, titles, eligible, vectors = zip(*rows)
    vectors = np.asarray(vectors, dtype=np.float32)
    vectors /= np.linalg.norm(vectors, axis=1, keepdims=True)
    titles = np.unique(titles, return_inverse=True)[1]
    candidates = np.flatnonzero(eligible)
    if not len(candidates):
        return
    targets = vectors[candidates]
    k = min(len(targets), limit)
    # Blocked dot products give exact cosine neighbors without a catalog-sized square matrix.
    for start in range(0, len(rows), 256):
        scores = vectors[start : start + 256] @ targets.T
        same_title = titles[start : start + 256, None] == titles[candidates]
        scores[same_title] = -np.inf
        top = np.argpartition(scores, -k, axis=1)[:, -k:]
        for offset, indices in enumerate(top):
            for j in indices:
                value = scores[offset, j]
                if value != -np.inf:
                    yield ids[start + offset], ids[candidates[j]], float(value)


def neighbors(db):
    complete_count(db)
    kinds = db.execute(
        "SELECT DISTINCT kind FROM catalog_media WHERE deleted_at IS NULL ORDER BY kind"
    ).fetchall()
    for (kind,) in kinds:
        with db.transaction(), db.cursor() as cur:
            rows = db.execute(
                """
                SELECT e.media_id, lower(trim(m.title)), coalesce(m.season_number,1)<=1,
                       e.embedding::real[]
                FROM catalog_media_embedding e JOIN catalog_media m ON m.id=e.media_id
                WHERE m.kind=%s AND m.deleted_at IS NULL AND e.model=%s ORDER BY e.media_id
            """,
                (kind, VERSION),
                binary=True,
            ).fetchall()
            cur.execute("CREATE TEMP TABLE candidates (LIKE catalog_media_neighbor) ON COMMIT DROP")
            with cur.copy("COPY candidates FROM STDIN (FORMAT BINARY)") as copy:
                copy.set_types(["uuid", "uuid", "float4"])
                for row in nearest(rows):
                    copy.write_row(row)
            cur.execute("ANALYZE candidates")
            cur.execute(
                """
                DELETE FROM catalog_media_neighbor n USING catalog_media m
                WHERE m.id=n.source_id AND m.kind=%s AND NOT EXISTS (
                    SELECT 1 FROM candidates c WHERE c.source_id=n.source_id AND c.target_id=n.target_id
                )
            """,
                (kind,),
            )
            removed = cur.rowcount
            cur.execute("""
                INSERT INTO catalog_media_neighbor SELECT * FROM candidates
                ON CONFLICT (source_id, target_id) DO UPDATE SET similarity=excluded.similarity
                WHERE catalog_media_neighbor.similarity IS DISTINCT FROM excluded.similarity
            """)
            changed = cur.rowcount
        print(
            f"{kind}: {len(rows)} works, {changed} neighbors written, {removed} removed", flush=True
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--threads", type=int, default=min(7, os.cpu_count() or 1))
    commands = parser.add_mutually_exclusive_group()
    commands.add_argument("--query", help="Search from raw text, without an LLM")
    commands.add_argument("--neighbors", action="store_true", help="Refresh same-kind neighbors")
    commands.add_argument(
        "--export", action="store_true", help="Stream the catalog vector snapshot"
    )
    parser.add_argument("--kind", help="Restrict a query to one media kind")
    args = parser.parse_args()
    if args.threads < 1 or (args.kind and not args.query):
        parser.error("Use positive threads and supply --kind only with --query")
    with psycopg.connect(os.environ.get("CATALOG_DATABASE_URL", DEFAULT_DB), autocommit=True) as db:
        if args.query:
            return search(db, args.query, args.kind, args.threads)
        lock = db.execute("SELECT pg_try_advisory_lock(hashtext('catalog_embeddings'))")
        if not lock.fetchone()[0]:
            raise RuntimeError("Another catalog embedding job is active")
        if args.export:
            export(db)
        elif args.neighbors:
            neighbors(db)
        else:
            populate(db, args.threads)


if __name__ == "__main__":
    main()
