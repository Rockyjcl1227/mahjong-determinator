from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path


def dataset_signature(data_dir: Path) -> list[dict]:
    signature = []
    for path in sorted(data_dir.glob("tenhou-6dan-batch-*.json")):
        metadata = json.loads(path.read_text(encoding="utf-8"))
        signature.append({
            "name": metadata["name"],
            "samples": metadata["samples"],
            "mtime_ns": path.stat().st_mtime_ns,
        })
    return signature


def run_training(data_dir: Path, run_dir: Path, steps: int, extra_args: list[str]) -> None:
    command = [
        sys.executable,
        "-m",
        "training.train",
        "--data-dir",
        str(data_dir),
        "--run-dir",
        str(run_dir),
        "--resume",
        "--additional-steps",
        str(steps),
        *extra_args,
    ]
    subprocess.run(command, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Resume training whenever packed data changes")
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--run-dir", type=Path, required=True)
    parser.add_argument("--steps-per-cycle", type=int, default=2000)
    parser.add_argument("--poll-seconds", type=int, default=3600)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--force", action="store_true")
    args, extra_args = parser.parse_known_args()

    state_path = args.run_dir / "continual-state.json"
    args.run_dir.mkdir(parents=True, exist_ok=True)
    previous = {}
    if state_path.exists():
        previous = json.loads(state_path.read_text(encoding="utf-8"))

    while True:
        signature = dataset_signature(args.data_dir)
        if not signature:
            raise FileNotFoundError(f"no packed shards found in {args.data_dir}")
        changed = signature != previous.get("dataset")
        if changed or args.force:
            run_training(args.data_dir, args.run_dir, args.steps_per_cycle, extra_args)
            previous = {
                "dataset": signature,
                "last_cycle_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            }
            state_path.write_text(json.dumps(previous, ensure_ascii=False, indent=2), encoding="utf-8")
            args.force = False
        if args.once:
            break
        time.sleep(args.poll_seconds)


if __name__ == "__main__":
    main()
