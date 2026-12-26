# Does this guide need a vector database?

For 785 entries, I would keep the in-memory scan. It is already fast, has no network dependency and is easy to rebuild with the book. I added an optional [Vectorize adapter](../lib/vector-store.mjs) and tested the trade-off first with a local [sqlite-vec](https://alexgarcia.xyz/sqlite-vec/features/knn.html) database. No remote index is required.

## Local experiment

I used the same 256-dimensional vectors, the same 120 synthetic questions and two candidate depths. The smaller search feeds reciprocal rank fusion. The larger one supplies passages for reranking. I built a SQLite database on disk, closed it and reopened it before searching. The comparison then passed the returned IDs through the same validation and cosine rescoring the app uses for a remote lookup.

| Candidates needed | Rows fetched | Identical ordered neighbors | Same downstream order | Exact scan p50 / p95 | SQLite KNN p50 / p95 | Local rescore p50 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 24 | 32 | 120/120 | 120/120 | 0.214 / 0.248 ms | 0.231 / 0.275 ms | 0.006 ms |
| 48 | 64 | 120/120 | 120/120 | 0.216 / 0.247 ms | 0.256 / 0.301 ms | 0.011 ms |

For the first row I compared the final 12 passages. For the second I compared the 64 passages **before** applying the cross-encoder. An exact match here says nothing about whether an answer is correct.

The packed vector asset was **230,308 bytes**. The standalone SQLite file used **1,175,552 bytes** for float32 vectors, IDs and database structures. These serve different purposes. A remote deployment still keeps the packed vector asset for rescoring and fallback.

**One near-tie mattered.** For the question about which records to keep before returning a work computer, the 24th and 25th neighbors scored 0.893356197 and 0.893355816 locally. Asking SQLite for exactly 24 lost one of the original neighbors on this machine. Fetching one third more rows and recomputing cosine with the original vectors recovered it. This test cannot guarantee identical results from an approximate cloud index.

Measured on macOS arm64 with Node.js 24.24.0, Python 3.12.14, SQLite 3.53.1, sqlite-vec 0.1.6 and book `9c131a5`. Each lookup path used ten warmups and five passes over 120 pre-encoded queries per depth. Times cover the JS scan or the SQLite query with row materialization, excluding loading, query encoding, process startup, network calls, result validation and generation. The separate rescoring column uses one pass. The small differences can vary between runs.

### Repeat the comparison

Use a Python build with SQLite extension loading enabled. Install the extension only for this experiment. The app and the Node test suite have no Python dependency.

```sh
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install sqlite-vec==0.1.6
node eval/compare-vectors.mjs
```

The [driver](../eval/compare-vectors.mjs) reads the current checked-in assets and prints the book revision, counts, latency percentiles and case numbers for disagreements. The [Python helper](../eval/sqlite_knn.py) stores its temporary database outside the repository. Only the query strings matter for this backend comparison. Run against the recorded revision to reproduce the table.

## Optional Cloudflare deployment

The default path works without an account change. These steps are only for a deployment that intentionally enables a remote index. Queries send a numeric embedding to Cloudflare and can incur [Vectorize usage charges](https://developers.cloudflare.com/vectorize/platform/pricing/). Treat query vectors as private data.

1. Run `node scripts/build-index.mjs --check` in the release checkout. Export the verified document vectors to a private file outside the site. The exporter prints the expected namespace on stderr. Each line contains only a versioned row ID, a namespace and a normalized float32 vector. No raw query or book text goes into this file.

   ```sh
   index_file=$(mktemp)
   node scripts/export-vectors.mjs > "$index_file"
   ```

2. Choose an existing Vectorize v2 index with **256 dimensions and cosine distance**, or [create an index](https://developers.cloudflare.com/vectorize/best-practices/create-indexes/) in your own account. Upload the records with the [Vectorize CLI](https://developers.cloudflare.com/vectorize/reference/wrangler-commands/). For an index named `family-guide`, the Wrangler command is `npx wrangler vectorize upsert family-guide --file "$index_file"`. Writes are asynchronous. Wait for indexing to finish and check the uploaded count before activating the namespace. An incomplete upload can still contain enough rows to answer a query.
3. In the intended [Pages environment](https://developers.cloudflare.com/pages/functions/bindings/#vectorize-indexes), bind that index as `VECTORS`. Set `VECTORIZE_NAMESPACE` to the exact value from the export and redeploy. Check `X-Vector-Backend` on an authorized request. The possible values are `vectorize`, `local` and `off`. An unsuccessful attempt also supplies `X-Vector-Fallback` without exposing question text.
4. Remove `VECTORIZE_NAMESPACE` and redeploy to roll back. The weekly refresh never writes to a cloud database. When the book or encoder changes, the new release automatically uses its local scan until its own namespace is uploaded and selected. Older previews can keep using their snapshots. Remove old namespaces only once they are no longer needed for rollback.

The namespace derives from the checked index header, which covers the book contents, embedding model and field weights. A missing binding, version mismatch, timeout (600 ms), unavailable service, wrong ID, duplicate ID or incomplete response falls back to the full local vector scan. Both paths preserve the BM25-only mode. Vectorize returns IDs and scores only, within the [documented query limits](https://developers.cloudflare.com/vectorize/platform/limits/). The app ignores remote ordering and rescores the selected rows locally. Missing candidates cannot be recovered by rescoring.

## 中文结论

当前 785 条原文全部放在内存里就能很快检索。对同一批 120 个模拟问题，SQLite 向量库多取约三分之一的候选后，用原始向量重新计算相似度，两个检索深度的顺序都与内存检索一致。以上是本机实验。线上 Vectorize 的延迟、费用和召回表现需要单独验证。

默认不开通云资源。需要启用时先上传当前版本的向量，核对数量，再绑定 `VECTORS` 并设置 `VECTORIZE_NAMESPACE`。每次原书或模型更新后，旧版本的云索引会自动停用，服务仍可使用本地向量。移除该变量即可关闭云查询。
