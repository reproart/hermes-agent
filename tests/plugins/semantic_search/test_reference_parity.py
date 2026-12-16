"""Exactness against the reference Python implementation (model2vec). Needs the real model."""

import json
from pathlib import Path

import numpy as np
import pytest

from plugins.semantic_search import model as model_mod

FIXTURE = Path(__file__).parent / "fixtures" / "reference-vectors.json"


@pytest.fixture(scope="module")
def real_model():
    directory = model_mod.default_model_dir()
    import os

    override = os.environ.get("SEMANTIC_SEARCH_TEST_MODEL_DIR")
    if override:
        directory = Path(override)
    if not model_mod.is_installed(directory):
        pytest.skip("potion-multilingual-128M is not installed (hermes semantic install)")
    return model_mod.PotionModel.load(directory)


def test_vectors_match_the_reference_implementation(real_model):
    for case in json.loads(FIXTURE.read_text(encoding="utf-8")):
        ours = real_model.encode(case["text"])
        ref = np.array(case["vector"], dtype=np.float32)
        ref /= np.linalg.norm(ref)
        assert float(ours @ ref) > 0.9999, case["text"]
