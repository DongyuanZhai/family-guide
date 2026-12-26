"""Run an optional local generation check on exported synthetic prompts using MLX."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import sys
import time

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"

from mlx_lm import load, stream_generate
from mlx_lm.sample_utils import make_sampler

MODEL = "mlx-community/Qwen3-0.6B-4bit"
REVISION = "73e3e38d981303bc594367cd910ea6eb48349da8"
SHA256 = {
    "model.safetensors": "392e8d466d56100ada00eb82031fb854297fc9e389b7d303eba3af114e87bce2",
    "tokenizer.json": "aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4",
}
MAX_TOKENS = 384


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", required=True, type=Path)
    args = parser.parse_args()
    for name, expected in SHA256.items():
        with (args.model_dir / name).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise ValueError(f"Expected {MODEL} at {REVISION}. Check {name}.")
    model, tokenizer = load(str(args.model_dir.resolve()), tokenizer_config={"trust_remote_code": False})
    sampler = make_sampler(temp=0.0)
    for line in sys.stdin:
        task = json.loads(line)
        start = time.perf_counter()
        prompt = tokenizer.apply_chat_template(task["messages"], tokenize=True,
                                               add_generation_prompt=True, enable_thinking=False)
        if len(prompt) + MAX_TOKENS > 40960:
            raise ValueError("Prompt exceeds the model context window")
        chunks = []
        first = None
        for event in stream_generate(model, tokenizer, prompt=prompt, sampler=sampler, max_tokens=MAX_TOKENS):
            if first is None and event.text:
                first = round((time.perf_counter() - start) * 1000, 2)
            chunks.append(event.text)
        answer = "".join(chunks)
        if not answer.strip():
            raise ValueError("No visible output for " + task["key"])
        stats = {"input": event.prompt_tokens, "output": event.generation_tokens,
                 "firstMs": first, "totalMs": round((time.perf_counter() - start) * 1000, 2),
                 "limited": event.finish_reason == "length"}
        result = {"key": task["key"], "digest": task["digest"], "model": MODEL + "@" + REVISION,
                  "answer": answer, "stats": stats}
        print(json.dumps(result, ensure_ascii=False, allow_nan=False), flush=True)
        print(task["key"], json.dumps(stats), file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
