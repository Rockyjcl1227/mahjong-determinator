import sys
import unittest
from pathlib import Path

import numpy as np
import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from training.model import ModelConfig, TileBeliefPolicyTransformer
from training.collect_mleague import decode_tenhou_editor_url, links_from_html
from training.prepare_dataset import oracle_to_counts


class TrainingPipelineTests(unittest.TestCase):
    def test_oracle_channels_become_exact_counts(self):
        oracle = np.zeros((2, 18, 34), dtype=bool)
        oracle[0, 0:3, 4] = True
        oracle[0, 6:8, 13] = True
        oracle[0, 12, 27] = True
        counts = oracle_to_counts(oracle)
        self.assertEqual(counts.shape, (2, 3, 34))
        self.assertEqual(int(counts[0, 0, 4]), 3)
        self.assertEqual(int(counts[0, 1, 13]), 2)
        self.assertEqual(int(counts[0, 2, 27]), 1)

    def test_model_shapes_and_gradients(self):
        config = ModelConfig(d_model=32, nhead=4, num_layers=2, dim_feedforward=64, dropout=0.0)
        model = TileBeliefPolicyTransformer(config)
        public = torch.randint(0, 2, (3, 93, 34), dtype=torch.float32)
        belief, policy = model(public)
        self.assertEqual(tuple(belief.shape), (3, 3, 34, 5))
        self.assertEqual(tuple(policy.shape), (3, 47))
        (belief.mean() + policy.mean()).backward()
        self.assertTrue(any(parameter.grad is not None for parameter in model.parameters()))

    def test_mleague_tenhou_fragment_decoder(self):
        payload = {"title": ["M.LEAGUE", "东1局"], "name": ["A", "B", "C", "D"], "log": [[[0]]]}
        from urllib.parse import quote
        url = "https://tenhou.net/5/#json=" + quote(__import__("json").dumps(payload))
        self.assertEqual(decode_tenhou_editor_url(url), payload)
        self.assertEqual(links_from_html(f'<a href="{url}">牌谱</a>'), [url])


if __name__ == "__main__":
    unittest.main()
