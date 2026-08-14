from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch

from training.data import discover_shards
from training.model import ModelConfig, TileBeliefPolicyTransformer
from training.train import TrainConfig, choose_device, class_weights, validate


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate an AKAGI checkpoint")
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--device", default="auto")
    parser.add_argument("--samples", type=int, default=16384)
    args = parser.parse_args()

    device = choose_device(args.device)
    checkpoint = torch.load(args.checkpoint, map_location=device, weights_only=False)
    model_config = ModelConfig(**checkpoint["model_config"])
    train_config = TrainConfig(**checkpoint["train_config"])
    model = TileBeliefPolicyTransformer(model_config).to(device)
    model.load_state_dict(checkpoint["model"])
    shards = discover_shards(args.data_dir)
    shard = shards[-1]
    count = min(args.samples, len(shard))
    indices = np.random.default_rng(20260815).choice(len(shard), size=count, replace=False)
    metrics = validate(model, shard, indices, device, class_weights(shards, device), train_config)
    print(json.dumps({
        "checkpoint": str(args.checkpoint),
        "step": checkpoint["step"],
        "samples": count,
        "device": str(device),
        **metrics,
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
