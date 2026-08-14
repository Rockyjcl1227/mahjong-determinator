from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch


PUBLIC_CHANNELS = 93
TILE_TYPES = 34
PUBLIC_BITS = PUBLIC_CHANNELS * TILE_TYPES
ACTION_SIZE = 47


@dataclass
class PackedShard:
    name: str
    public: np.ndarray
    hands: np.ndarray
    actions: np.ndarray
    masks: np.ndarray
    metadata: dict

    @classmethod
    def load(cls, metadata_path: Path) -> "PackedShard":
        prefix = metadata_path.with_suffix("")
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        arrays = {
            "public": np.load(prefix.with_suffix(".public.npy"), mmap_mode="r"),
            "hands": np.load(prefix.with_suffix(".hands.npy"), mmap_mode="r"),
            "actions": np.load(prefix.with_suffix(".actions.npy"), mmap_mode="r"),
            "masks": np.load(prefix.with_suffix(".masks.npy"), mmap_mode="r"),
        }
        count = metadata["samples"]
        if any(len(array) != count for array in arrays.values()):
            raise ValueError(f"shard {metadata_path} contains arrays with inconsistent lengths")
        return cls(metadata["name"], metadata=metadata, **arrays)

    def __len__(self) -> int:
        return int(self.metadata["samples"])

    def batch(self, indices: np.ndarray, device: torch.device) -> tuple[torch.Tensor, ...]:
        packed_public = np.asarray(self.public[indices])
        public = np.unpackbits(packed_public, axis=1, count=PUBLIC_BITS, bitorder="little")
        public = public.reshape(-1, PUBLIC_CHANNELS, TILE_TYPES).astype(np.float32, copy=False)

        packed_masks = np.asarray(self.masks[indices])
        masks = np.unpackbits(packed_masks, axis=1, count=ACTION_SIZE, bitorder="little").astype(bool, copy=False)

        return (
            torch.from_numpy(public).to(device=device, non_blocking=False),
            torch.from_numpy(np.asarray(self.hands[indices], dtype=np.int64)).to(device=device),
            torch.from_numpy(np.asarray(self.actions[indices], dtype=np.int64)).to(device=device),
            torch.from_numpy(masks).to(device=device),
        )


def discover_shards(data_dir: Path) -> list[PackedShard]:
    metadata_paths = sorted(path for path in data_dir.glob("*.json") if path.name.startswith("tenhou-6dan-batch-"))
    if not metadata_paths:
        raise FileNotFoundError(f"no packed shard metadata found in {data_dir}")
    return [PackedShard.load(path) for path in metadata_paths]
