from __future__ import annotations

from dataclasses import asdict, dataclass

import torch
from torch import nn


@dataclass(frozen=True)
class ModelConfig:
    input_channels: int = 93
    tile_types: int = 34
    opponents: int = 3
    count_classes: int = 5
    action_size: int = 47
    d_model: int = 128
    nhead: int = 8
    num_layers: int = 4
    dim_feedforward: int = 384
    dropout: float = 0.08

    def to_dict(self) -> dict:
        return asdict(self)


class TileBeliefPolicyTransformer(nn.Module):
    """Joint opponent-hand belief and expert-action policy model.

    The network treats each of the 34 tile types as a token. The 93 public
    feature planes become token features, while suit/rank/tile embeddings let
    attention learn relationships such as adjacent sequences and honor groups.

    Outputs:
      belief_logits: [batch, 3 opponents, 34 tiles, 5 count classes]
      policy_logits: [batch, 47 actions]
    """

    def __init__(self, config: ModelConfig):
        super().__init__()
        self.config = config
        d_model = config.d_model

        self.public_projection = nn.Sequential(
            nn.Linear(config.input_channels, d_model),
            nn.LayerNorm(d_model),
            nn.GELU(),
        )
        self.tile_embedding = nn.Embedding(config.tile_types, d_model)
        self.suit_embedding = nn.Embedding(4, d_model)
        self.rank_embedding = nn.Embedding(10, d_model)
        self.cls_token = nn.Parameter(torch.zeros(1, 1, d_model))

        layer = nn.TransformerEncoderLayer(
            d_model=d_model,
            nhead=config.nhead,
            dim_feedforward=config.dim_feedforward,
            dropout=config.dropout,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.encoder = nn.TransformerEncoder(layer, num_layers=config.num_layers)
        self.final_norm = nn.LayerNorm(d_model)

        self.opponent_embedding = nn.Embedding(config.opponents, d_model)
        self.belief_head = nn.Sequential(
            nn.Linear(d_model, d_model),
            nn.GELU(),
            nn.LayerNorm(d_model),
            nn.Linear(d_model, config.count_classes),
        )
        self.policy_head = nn.Sequential(
            nn.Linear(d_model, config.dim_feedforward),
            nn.GELU(),
            nn.Dropout(config.dropout),
            nn.Linear(config.dim_feedforward, config.action_size),
        )

        tile_ids = torch.arange(config.tile_types)
        suits = torch.where(tile_ids < 27, tile_ids // 9, torch.full_like(tile_ids, 3))
        ranks = torch.where(tile_ids < 27, tile_ids % 9 + 1, tile_ids - 27)
        self.register_buffer("tile_ids", tile_ids, persistent=False)
        self.register_buffer("suit_ids", suits, persistent=False)
        self.register_buffer("rank_ids", ranks, persistent=False)
        self._reset_parameters()

    def _reset_parameters(self) -> None:
        nn.init.normal_(self.cls_token, std=0.02)
        nn.init.normal_(self.tile_embedding.weight, std=0.02)
        nn.init.normal_(self.suit_embedding.weight, std=0.02)
        nn.init.normal_(self.rank_embedding.weight, std=0.02)

    def forward(self, public_state: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        if public_state.ndim != 3 or public_state.shape[1:] != (
            self.config.input_channels,
            self.config.tile_types,
        ):
            raise ValueError(
                f"expected [batch, {self.config.input_channels}, {self.config.tile_types}], "
                f"got {tuple(public_state.shape)}"
            )

        tokens = public_state.transpose(1, 2)
        tokens = self.public_projection(tokens)
        tokens = (
            tokens
            + self.tile_embedding(self.tile_ids)[None]
            + self.suit_embedding(self.suit_ids)[None]
            + self.rank_embedding(self.rank_ids)[None]
        )
        cls = self.cls_token.expand(tokens.shape[0], -1, -1)
        encoded = self.final_norm(self.encoder(torch.cat([cls, tokens], dim=1)))
        global_state, tile_states = encoded[:, 0], encoded[:, 1:]

        opponent_states = tile_states[:, None] + self.opponent_embedding.weight[None, :, None]
        belief_logits = self.belief_head(opponent_states)
        policy_logits = self.policy_head(global_state)
        return belief_logits, policy_logits

    @torch.no_grad()
    def predict_counts(self, public_state: torch.Tensor) -> torch.Tensor:
        belief_logits, _ = self(public_state)
        return belief_logits.argmax(dim=-1)
