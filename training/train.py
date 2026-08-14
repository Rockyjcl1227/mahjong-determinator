from __future__ import annotations

import argparse
import json
import math
import os
import random
import time
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np
import torch
from torch import nn

from training.data import PackedShard, discover_shards
from training.model import ModelConfig, TileBeliefPolicyTransformer


@dataclass
class TrainConfig:
    batch_size: int = 256
    epochs: int = 20
    learning_rate: float = 3e-4
    weight_decay: float = 1e-4
    warmup_steps: int = 500
    max_steps: int = 0
    validate_every: int = 500
    checkpoint_every: int = 500
    validation_samples: int = 8192
    belief_weight: float = 1.0
    policy_weight: float = 0.45
    count_constraint_weight: float = 0.08
    presence_weight: float = 0.35
    seed: int = 20260814
    gradient_clip: float = 1.0


def choose_device(requested: str) -> torch.device:
    if requested != "auto":
        return torch.device(requested)
    if torch.cuda.is_available():
        return torch.device("cuda")
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def seed_everything(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def class_weights(shards: list[PackedShard], device: torch.device) -> torch.Tensor:
    histogram = np.zeros(5, dtype=np.float64)
    for shard in shards:
        histogram += np.asarray(shard.metadata["count_class_histogram"], dtype=np.float64)
    frequency = histogram / histogram.sum()
    weights = 1.0 / np.sqrt(np.maximum(frequency, 1e-12))
    weights /= weights.mean()
    return torch.tensor(weights, dtype=torch.float32, device=device)


def masked_policy_logits(logits: torch.Tensor, legal_mask: torch.Tensor) -> torch.Tensor:
    return logits.masked_fill(~legal_mask, torch.finfo(logits.dtype).min)


def constrained_decode(probabilities: torch.Tensor, totals: torch.Tensor) -> torch.Tensor:
    """Decode legal-sized hands from count probabilities.

    Public game state reveals each opponent's concealed hand size. During
    evaluation `totals` supplies that public constraint. Selecting the highest
    cumulative P(count >= k) copy scores produces an integer hand with exactly
    the requested number of tiles and never more than four copies of a type.
    """
    cumulative = 1.0 - probabilities.cumsum(dim=-1)[..., :4]
    decoded = torch.zeros(probabilities.shape[:-1], dtype=torch.long, device=probabilities.device)
    flat_scores = cumulative.reshape(-1, 34 * 4)
    flat_decoded = decoded.reshape(-1, 34)
    flat_totals = totals.reshape(-1).long().clamp(0, 136)
    for row in range(flat_scores.shape[0]):
        count = int(flat_totals[row].item())
        if count == 0:
            continue
        selected = flat_scores[row].topk(count).indices
        tile_ids = selected // 4
        flat_decoded[row].scatter_add_(0, tile_ids, torch.ones_like(tile_ids))
    return decoded


def losses_and_metrics(
    belief_logits: torch.Tensor,
    policy_logits: torch.Tensor,
    hands: torch.Tensor,
    actions: torch.Tensor,
    legal_mask: torch.Tensor,
    count_weights: torch.Tensor,
    config: TrainConfig,
    include_constrained_metrics: bool = False,
) -> tuple[torch.Tensor, dict[str, torch.Tensor]]:
    belief_loss = nn.functional.cross_entropy(
        belief_logits.reshape(-1, 5), hands.reshape(-1), weight=count_weights
    )
    legal_logits = masked_policy_logits(policy_logits, legal_mask)
    policy_loss = nn.functional.cross_entropy(legal_logits, actions)

    probabilities = belief_logits.softmax(dim=-1)
    true_presence = hands > 0
    presence_probability = 1.0 - probabilities[..., 0]
    positive_weight = (~true_presence).sum().float() / true_presence.sum().clamp_min(1)
    presence_loss = nn.functional.binary_cross_entropy(
        presence_probability.clamp(1e-5, 1 - 1e-5),
        true_presence.float(),
        weight=torch.where(true_presence, positive_weight, torch.ones_like(presence_probability)),
    )
    count_values = torch.arange(5, device=belief_logits.device, dtype=probabilities.dtype)
    expected_counts = (probabilities * count_values).sum(dim=-1)
    predicted_totals = expected_counts.sum(dim=-1)
    true_totals = hands.sum(dim=-1).to(predicted_totals.dtype)
    constraint_loss = nn.functional.smooth_l1_loss(predicted_totals, true_totals)

    total = (
        config.belief_weight * belief_loss
        + config.policy_weight * policy_loss
        + config.count_constraint_weight * constraint_loss
        + config.presence_weight * presence_loss
    )
    predicted = belief_logits.argmax(dim=-1)
    overlap = torch.minimum(predicted, hands).sum(dim=-1).float()
    denominator = true_totals.clamp_min(1)
    exact_hands = (predicted == hands).all(dim=-1).float()
    presence_prediction = presence_probability >= 0.5
    true_positive = (presence_prediction & true_presence).sum().float()
    precision = true_positive / presence_prediction.sum().clamp_min(1)
    recall = true_positive / true_presence.sum().clamp_min(1)
    metrics = {
        "loss": total.detach(),
        "belief_loss": belief_loss.detach(),
        "policy_loss": policy_loss.detach(),
        "constraint_loss": constraint_loss.detach(),
        "presence_loss": presence_loss.detach(),
        "count_accuracy": (predicted == hands).float().mean(),
        "count_mae": (predicted.float() - hands.float()).abs().mean(),
        "hand_overlap": (overlap / denominator).mean(),
        "exact_hand_rate": exact_hands.mean(),
        "hidden_total_mae": (predicted.sum(dim=-1).float() - true_totals).abs().mean(),
        "action_accuracy": (legal_logits.argmax(dim=-1) == actions).float().mean(),
        "presence_precision": precision,
        "presence_recall": recall,
        "presence_f1": 2 * precision * recall / (precision + recall).clamp_min(1e-8),
    }
    if include_constrained_metrics:
        constrained = constrained_decode(probabilities.detach(), hands.sum(dim=-1))
        constrained_overlap = torch.minimum(constrained, hands).sum(dim=-1).float()
        metrics["constrained_hand_overlap"] = (constrained_overlap / denominator).mean()
    return total, metrics


def aggregate(rows: list[dict[str, torch.Tensor]]) -> dict[str, float]:
    return {key: float(torch.stack([row[key].float().cpu() for row in rows]).mean()) for key in rows[0]}


@torch.inference_mode()
def validate(
    model: TileBeliefPolicyTransformer,
    shard: PackedShard,
    indices: np.ndarray,
    device: torch.device,
    count_weights: torch.Tensor,
    config: TrainConfig,
) -> dict[str, float]:
    model.eval()
    rows = []
    batch_size = min(config.batch_size, 512)
    for start in range(0, len(indices), batch_size):
        batch_indices = indices[start : start + batch_size]
        public, hands, actions, masks = shard.batch(batch_indices, device)
        belief_logits, policy_logits = model(public)
        _, metrics = losses_and_metrics(
            belief_logits,
            policy_logits,
            hands,
            actions,
            masks,
            count_weights,
            config,
            include_constrained_metrics=True,
        )
        rows.append(metrics)
    model.train()
    return aggregate(rows)


def atomic_checkpoint(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    torch.save(payload, temporary)
    os.replace(temporary, path)


def append_jsonl(path: Path, row: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(row, ensure_ascii=False) + "\n")


def learning_rate(step: int, config: TrainConfig) -> float:
    if step < config.warmup_steps:
        return config.learning_rate * (step + 1) / max(1, config.warmup_steps)
    return config.learning_rate


def main() -> None:
    parser = argparse.ArgumentParser(description="Train the AKAGI belief + policy transformer")
    parser.add_argument("--data-dir", type=Path, required=True)
    parser.add_argument("--run-dir", type=Path, required=True)
    parser.add_argument("--device", default="auto")
    parser.add_argument("--batch-size", type=int, default=256)
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--max-steps", type=int, default=0)
    parser.add_argument("--additional-steps", type=int, default=0)
    parser.add_argument("--validate-every", type=int, default=500)
    parser.add_argument("--checkpoint-every", type=int, default=500)
    parser.add_argument("--validation-samples", type=int, default=8192)
    parser.add_argument("--d-model", type=int, default=128)
    parser.add_argument("--layers", type=int, default=4)
    parser.add_argument("--heads", type=int, default=8)
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()

    train_config = TrainConfig(
        batch_size=args.batch_size,
        epochs=args.epochs,
        max_steps=args.max_steps,
        validate_every=args.validate_every,
        checkpoint_every=args.checkpoint_every,
        validation_samples=args.validation_samples,
    )
    model_config = ModelConfig(d_model=args.d_model, num_layers=args.layers, nhead=args.heads)
    seed_everything(train_config.seed)
    device = choose_device(args.device)
    shards = discover_shards(args.data_dir)
    weights = class_weights(shards, device)
    model = TileBeliefPolicyTransformer(model_config).to(device)
    optimizer = torch.optim.AdamW(
        model.parameters(), lr=train_config.learning_rate, weight_decay=train_config.weight_decay
    )

    args.run_dir.mkdir(parents=True, exist_ok=True)
    latest_path = args.run_dir / "latest.pt"
    best_path = args.run_dir / "best.pt"
    metrics_path = args.run_dir / "metrics.jsonl"
    step = 0
    start_epoch = 0
    best_validation = math.inf
    seen_samples = 0

    if args.resume and latest_path.exists():
        checkpoint = torch.load(latest_path, map_location=device, weights_only=False)
        model.load_state_dict(checkpoint["model"])
        optimizer.load_state_dict(checkpoint["optimizer"])
        step = int(checkpoint["step"])
        start_epoch = int(checkpoint["epoch"])
        best_validation = float(checkpoint.get("best_validation", math.inf))
        seen_samples = int(checkpoint.get("seen_samples", 0))
        print(f"resumed step={step} epoch={start_epoch} seen={seen_samples}", flush=True)

    target_step = step + args.additional_steps if args.additional_steps else train_config.max_steps
    validation_rng = np.random.default_rng(train_config.seed + 1)
    validation_shard = shards[-1]
    validation_count = min(train_config.validation_samples, len(validation_shard) // 10)
    validation_indices = validation_rng.choice(len(validation_shard), size=validation_count, replace=False)
    validation_membership = np.zeros(len(validation_shard), dtype=bool)
    validation_membership[validation_indices] = True
    validation_training_indices = np.flatnonzero(~validation_membership)

    print(json.dumps({
        "device": str(device),
        "parameters": sum(parameter.numel() for parameter in model.parameters()),
        "shards": [shard.name for shard in shards],
        "samples": sum(len(shard) for shard in shards),
        "validation_samples": validation_count,
        "target_step": target_step,
        "class_weights": weights.detach().cpu().tolist(),
        "model": model_config.to_dict(),
        "training": asdict(train_config),
    }, ensure_ascii=False), flush=True)

    started = time.time()
    model.train()
    stop_training = False
    for epoch in range(start_epoch, train_config.epochs):
        for shard_index, shard in enumerate(shards):
            rng = np.random.default_rng(train_config.seed + epoch * 1009 + shard_index)
            if shard is validation_shard:
                order = rng.permutation(validation_training_indices)
            else:
                order = rng.permutation(len(shard))
            for offset in range(0, len(order), train_config.batch_size):
                batch_indices = order[offset : offset + train_config.batch_size]
                if len(batch_indices) < 2:
                    continue
                lr = learning_rate(step, train_config)
                for group in optimizer.param_groups:
                    group["lr"] = lr

                public, hands, actions, masks = shard.batch(batch_indices, device)
                optimizer.zero_grad(set_to_none=True)
                belief_logits, policy_logits = model(public)
                loss, metrics = losses_and_metrics(
                    belief_logits, policy_logits, hands, actions, masks, weights, train_config
                )
                loss.backward()
                nn.utils.clip_grad_norm_(model.parameters(), train_config.gradient_clip)
                optimizer.step()
                step += 1
                seen_samples += len(batch_indices)

                if step == 1 or step % 50 == 0:
                    row = {key: float(value.cpu()) for key, value in metrics.items()}
                    row.update({
                        "type": "train",
                        "step": step,
                        "epoch": epoch,
                        "samples": seen_samples,
                        "lr": lr,
                        "samples_per_second": round(seen_samples / max(time.time() - started, 1e-6), 2),
                    })
                    append_jsonl(metrics_path, row)
                    print(json.dumps(row, ensure_ascii=False), flush=True)

                validation = None
                if step % train_config.validate_every == 0:
                    validation = validate(
                        model, validation_shard, validation_indices, device, weights, train_config
                    )
                    row = {
                        "type": "validation",
                        "step": step,
                        "epoch": epoch,
                        "samples": seen_samples,
                        **validation,
                    }
                    append_jsonl(metrics_path, row)
                    print(json.dumps(row, ensure_ascii=False), flush=True)

                should_save = step % train_config.checkpoint_every == 0 or validation is not None
                if should_save:
                    payload = {
                        "model": model.state_dict(),
                        "optimizer": optimizer.state_dict(),
                        "model_config": model_config.to_dict(),
                        "train_config": asdict(train_config),
                        "step": step,
                        "epoch": epoch,
                        "seen_samples": seen_samples,
                        "best_validation": best_validation,
                    }
                    atomic_checkpoint(latest_path, payload)
                    if validation is not None and validation["loss"] < best_validation:
                        best_validation = validation["loss"]
                        payload["best_validation"] = best_validation
                        atomic_checkpoint(best_path, payload)

                if target_step and step >= target_step:
                    stop_training = True
                    break
            if stop_training:
                break
        if stop_training:
            break

    final_validation = validate(model, validation_shard, validation_indices, device, weights, train_config)
    payload = {
        "model": model.state_dict(),
        "optimizer": optimizer.state_dict(),
        "model_config": model_config.to_dict(),
        "train_config": asdict(train_config),
        "step": step,
        "epoch": epoch if "epoch" in locals() else 0,
        "seen_samples": seen_samples,
        "best_validation": min(best_validation, final_validation["loss"]),
        "final_validation": final_validation,
    }
    atomic_checkpoint(latest_path, payload)
    if final_validation["loss"] <= best_validation:
        atomic_checkpoint(best_path, payload)
    summary = {
        "type": "complete",
        "step": step,
        "samples": seen_samples,
        "seconds": round(time.time() - started, 3),
        "device": str(device),
        **final_validation,
    }
    append_jsonl(metrics_path, summary)
    (args.run_dir / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
