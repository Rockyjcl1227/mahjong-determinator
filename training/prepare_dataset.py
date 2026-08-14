from __future__ import annotations

import argparse
import json
import shutil
import time
import zipfile
from pathlib import Path

import numpy as np
from scipy.io import loadmat


PUBLIC_BITS = 93 * 34
ACTION_BITS = 47
ORACLE_BLOCK_STARTS = (0, 6, 12)


def oracle_to_counts(oracle: np.ndarray) -> np.ndarray:
    """Convert cumulative oracle planes to exact tile counts [N, 3, 34]."""
    blocks = [oracle[:, start : start + 4].sum(axis=1, dtype=np.uint8) for start in ORACLE_BLOCK_STARTS]
    return np.stack(blocks, axis=1).astype(np.uint8, copy=False)


def preprocess_mat(mat_path: Path, output_dir: Path, shard_name: str) -> dict:
    output_dir.mkdir(parents=True, exist_ok=True)
    started = time.time()
    data = loadmat(mat_path, variable_names=["X", "O", "A", "M", "V"])
    public = np.asarray(data["X"], dtype=np.uint8)
    oracle = np.asarray(data["O"], dtype=np.uint8)
    actions = np.asarray(data["A"]).reshape(-1).astype(np.uint8, copy=False)
    masks = np.asarray(data["M"], dtype=np.uint8)
    valid_rows = np.asarray(data["V"]).reshape(-1).astype(bool, copy=False) & (actions < ACTION_BITS)
    dropped_rows = int((~valid_rows).sum())
    public = public[valid_rows]
    oracle = oracle[valid_rows]
    actions = actions[valid_rows]
    masks = masks[valid_rows]

    if public.shape[1:] != (93, 34):
        raise ValueError(f"unexpected X shape {public.shape}")
    if oracle.shape[1:] != (18, 34):
        raise ValueError(f"unexpected O shape {oracle.shape}")
    if masks.shape[1:] != (47,):
        raise ValueError(f"unexpected M shape {masks.shape}")

    count = public.shape[0]
    public_packed = np.packbits(public.reshape(count, PUBLIC_BITS), axis=1, bitorder="little")
    mask_packed = np.packbits(masks, axis=1, bitorder="little")
    hands = oracle_to_counts(oracle)

    prefix = output_dir / shard_name
    np.save(prefix.with_suffix(".public.npy"), public_packed, allow_pickle=False)
    np.save(prefix.with_suffix(".hands.npy"), hands, allow_pickle=False)
    np.save(prefix.with_suffix(".actions.npy"), actions, allow_pickle=False)
    np.save(prefix.with_suffix(".masks.npy"), mask_packed, allow_pickle=False)

    selected_valid = masks[np.arange(count), actions]
    if not np.all(selected_valid):
        raise ValueError(f"{int((~selected_valid).sum())} expert actions are missing from legal masks")
    if hands.max() > 4:
        raise ValueError("oracle conversion produced an impossible tile count")

    stats = {
        "name": shard_name,
        "samples": int(count),
        "dropped_terminal_rows": dropped_rows,
        "public_bits": PUBLIC_BITS,
        "action_bits": ACTION_BITS,
        "action_classes": 47,
        "opponents": 3,
        "tile_types": 34,
        "count_class_histogram": np.bincount(hands.reshape(-1), minlength=5).tolist(),
        "action_histogram": np.bincount(actions, minlength=47).tolist(),
        "mean_hidden_tiles": hands.sum(axis=2).mean(axis=0).tolist(),
        "seconds": round(time.time() - started, 3),
        "source": mat_path.name,
    }
    prefix.with_suffix(".json").write_text(json.dumps(stats, indent=2), encoding="utf-8")
    return stats


def extract_member(archive: Path, member: str, temp_dir: Path) -> Path:
    temp_dir.mkdir(parents=True, exist_ok=True)
    target = temp_dir / Path(member).name
    if target.exists() and target.stat().st_size > 0:
        return target
    with zipfile.ZipFile(archive) as source, source.open(member) as src, target.open("wb") as dst:
        shutil.copyfileobj(src, dst, length=8 * 1024 * 1024)
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description="Pack pymahjong .mat shards for memory-efficient training")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--mat", type=Path)
    source.add_argument("--archive", type=Path)
    parser.add_argument("--batch", type=int, default=0, help="archive batch index")
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--keep-extracted", action="store_true")
    args = parser.parse_args()

    shard_name = f"tenhou-6dan-batch-{args.batch:02d}"
    extracted = False
    if args.archive:
        member = f"mahjong-offline-data-batch-{args.batch}.mat"
        mat_path = extract_member(args.archive, member, args.output_dir / ".extracting")
        extracted = True
    else:
        mat_path = args.mat

    stats = preprocess_mat(mat_path, args.output_dir, shard_name)
    print(json.dumps(stats, ensure_ascii=False, indent=2))
    if extracted and not args.keep_extracted:
        mat_path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
