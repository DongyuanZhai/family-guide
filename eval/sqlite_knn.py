"""Perform a local cosine KNN comparison in a temporary on-disk sqlite-vec database."""

import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from time import perf_counter_ns

import sqlite_vec


def connect(path):
    db = sqlite3.connect(path)
    db.enable_load_extension(True)
    try:
        sqlite_vec.load(db)
    finally:
        db.enable_load_extension(False)
    return db


def run(path, rows, queries, depths):
    db = connect(path)
    start = perf_counter_ns()
    with db:
        db.execute("CREATE VIRTUAL TABLE guide USING vec0("
                   "id text primary key, embedding float[256] distance_metric=cosine)")
        db.executemany("INSERT INTO guide (id, embedding) VALUES (?, ?)",
                       ((row["id"], sqlite_vec.serialize_float32(row["values"])) for row in rows))
    db.close()
    build_ms = (perf_counter_ns() - start) / 1e6

    # Reopen the file. Only the queries are in memory, never the previous connection.
    db = connect(path)
    version = db.execute("SELECT vec_version()").fetchone()[0]
    sql = "SELECT id, distance FROM guide WHERE embedding MATCH ? AND k = ? ORDER BY distance"
    encoded = [sqlite_vec.serialize_float32(q) for q in queries]
    measurements = []
    for depth in depths:
        results, timings = [], []
        for vector in encoded[:10]:
            db.execute(sql, (vector, depth)).fetchall()
        for iteration in range(5):
            for vector in encoded:
                start = perf_counter_ns()
                matches = db.execute(sql, (vector, depth)).fetchall()
                timings.append((perf_counter_ns() - start) / 1e6)
                if iteration == 0:
                    results.append([{"id": key, "score": 1 - distance} for key, distance in matches])
        measurements.append({"depth": depth, "results": results, "timings": timings})
    db.close()
    return {"version": version, "sqlite": sqlite3.sqlite_version, "bytes": path.stat().st_size,
            "buildMs": build_ms, "measurements": measurements}


if __name__ == "__main__":
    payload = json.load(sys.stdin)
    with TemporaryDirectory(prefix="family-guide-") as folder:
        report = run(Path(folder) / "guide.db", **payload)
    json.dump(report, sys.stdout, allow_nan=False)
