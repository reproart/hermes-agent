"""A tiny hand-made model2vec model: real file formats, no download."""

from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np
import pytest

DIM = 16
TOPICS = {
    "food": ["borscht", "soup", "beet", "cook", "recipe", "pancake"],
    "car": ["oil", "engine", "tires", "car", "change", "filter"],
    "space": ["galaxy", "telescope", "orbit", "star"],
}


def write_safetensors(path: Path, matrix: np.ndarray) -> None:
    data = matrix.astype("<f4").tobytes()
    header = json.dumps(
        {"embeddings": {"dtype": "F32", "shape": list(matrix.shape), "data_offsets": [0, len(data)]}}
    ).encode()
    header += b" " * (-len(header) % 8)
    path.write_bytes(struct.pack("<Q", len(header)) + header + data)


def build_tiny_model(directory: Path) -> None:
    """Words of one topic share a direction, so 'soup' is close to 'borscht' and far from 'engine'."""
    rng = np.random.default_rng(7)
    directions = {t: rng.normal(size=DIM) for t in TOPICS}
    tokens: list[tuple[str, float]] = [("<unk>", 0.0)]
    rows: list[np.ndarray] = [np.zeros(DIM)]
    for topic, words in TOPICS.items():
        for word in words:
            tokens.append((f"▁{word}", -3.0))
            rows.append(directions[topic] + 0.15 * rng.normal(size=DIM))
    # Viterbi fixture: greedy longest match would take "▁abc"; the best-scoring path is "▁a" + "bc".
    for token, score in (("▁abc", -5.0), ("▁a", -1.0), ("bc", -1.0)):
        tokens.append((token, score))
        rows.append(rng.normal(size=DIM))
    # single letters so plain words that are not in the vocabulary still tokenize partially
    for letter in "abcdefghijklmnopqrstuvwxyz":
        tokens.append((letter, -8.0))
        rows.append(0.01 * rng.normal(size=DIM))
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "tokenizer.json").write_text(
        json.dumps({"model": {"type": "Unigram", "unk_id": 0, "vocab": [[t, s] for t, s in tokens]}}),
        encoding="utf-8",
    )
    write_safetensors(directory / "model.safetensors", np.stack(rows))


@pytest.fixture
def tiny_model_dir(tmp_path: Path) -> Path:
    directory = tmp_path / "model"
    build_tiny_model(directory)
    return directory


@pytest.fixture
def tiny_model(tiny_model_dir):
    from plugins.semantic_search.model import PotionModel

    return PotionModel.load(tiny_model_dir)


@pytest.fixture
def installed_tiny_model(tiny_model_dir, monkeypatch):
    """The plugin sees the tiny model as the installed one."""
    from plugins.semantic_search import model

    monkeypatch.setattr(model, "configured_model_dir", lambda: tiny_model_dir)
    model.unload_model()
    yield tiny_model_dir
    model.unload_model()
