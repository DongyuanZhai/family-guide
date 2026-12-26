"""Score exported public query/passage pairs locally. No API keys or remote inference."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
import time
import urllib.request

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

RELEASE = "https://huggingface.co/Xenova/bge-reranker-base/resolve/280bcc27a84e0b898c251e06fddb25171bd9b101/"
FILES = {
    "tokenizer.json": "48564c5c7d3fa64d85d95e65414a542385f88b0f128fd8d4163fd7a57f2be05c",
    "onnx/model_quantized.onnx": "dd98f3e67837d23210a6b7550c08cced4f61845b940ac45be3565840a10f3244",
}


def assets(folder, download):
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for key, expected in FILES.items():
        path = folder / Path(key).name
        temp = path.with_suffix(path.suffix + ".part")
        if not path.exists() and download:
            print("Downloading", key, file=sys.stderr)
            with urllib.request.urlopen(RELEASE + key, timeout=90) as source, temp.open("wb") as out:
                shutil.copyfileobj(source, out)
        candidate = path if path.is_file() else temp
        if not candidate.is_file():
            raise FileNotFoundError(f"Missing {path}. Use --download to fetch the pinned release.")
        with candidate.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise ValueError(f"Unexpected checksum for {candidate}")
        if candidate != path:
            candidate.replace(path)
        paths.append(path)
    return paths


class LocalBGE:
    def __init__(self, folder, download):
        tokenizer_path, model_path = assets(folder, download)
        self.tokenizer = Tokenizer.from_file(str(tokenizer_path))
        self.tokenizer.enable_padding(pad_id=self.tokenizer.token_to_id("<pad>"), pad_token="<pad>")
        self.tokenizer.enable_truncation(max_length=512)
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        options.inter_op_num_threads = 1
        options.add_session_config_entry("session.intra_op.allow_spinning", "0")
        self.session = ort.InferenceSession(str(model_path), options, providers=["CPUExecutionProvider"])
        self.names = [item.name for item in self.session.get_inputs()]

    def score(self, query, contexts):
        scores, tokens = [], 0
        for start in range(0, len(contexts), 8):
            pairs = [(query, row["text"]) for row in contexts[start:start + 8]]
            batch = self.tokenizer.encode_batch(pairs)
            fields = {"input_ids": "ids", "attention_mask": "attention_mask", "token_type_ids": "type_ids"}
            inputs = {name: np.asarray([getattr(item, fields[name]) for item in batch], dtype=np.int64)
                      for name in self.names}
            logits = self.session.run(None, inputs)[0].reshape(-1)
            if len(logits) != len(pairs) or not np.isfinite(logits).all():
                raise ValueError("Expected one finite logit per passage")
            scores.extend(float(value) for value in logits)
            tokens += sum(sum(item.attention_mask) for item in batch)
        return scores, tokens


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--download", action="store_true", help="Fetch the pinned model only if missing.")
    args = parser.parse_args()
    model = LocalBGE(args.model_dir, args.download)
    for i, line in enumerate(sys.stdin, start=1):
        row = json.loads(line)
        data = row["input"]
        start = time.perf_counter()
        scores, tokens = model.score(data["query"], data["contexts"])
        elapsed = round((time.perf_counter() - start) * 1000, 2)
        print(json.dumps({"digest": row["digest"], "scores": scores, "tokens": tokens,
                          "ms": elapsed}, allow_nan=False,
                         separators=(",", ":")), flush=True)
        print(json.dumps({"case": i, "pairs": len(scores), "tokens": tokens, "ms": elapsed}),
              file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
