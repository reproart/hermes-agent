import hashlib
import io
import unicodedata

import numpy as np
import pytest

from plugins.semantic_search import model as model_mod
from plugins.semantic_search.model import PotionModel, normalize


def test_normalize_composes_decomposed_text_and_spaces_punctuation():
    decomposed = unicodedata.normalize("NFD", "йёж café")
    assert normalize(decomposed) == unicodedata.normalize("NFKC", decomposed)
    assert normalize("  a,b!  c\t\nd ") == "a , b ! c d"


def test_viterbi_prefers_best_total_score_over_longest_match(tiny_model):
    ids = tiny_model.tokenize("abc")
    assert [t for t, i in tiny_model.vocab.items() if i in ids] == ["▁a", "bc"] or ids == [
        tiny_model.vocab["▁a"], tiny_model.vocab["bc"],
    ]
    assert tiny_model.vocab["▁abc"] not in ids


def test_unknown_characters_are_dropped_not_embedded(tiny_model):
    assert tiny_model.tokenize("soup 🙂 ☃") == tiny_model.tokenize("soup")
    assert not np.any(tiny_model.encode("☃☃"))  # nothing known -> zero vector


def test_encode_is_unit_length_and_topic_aware(tiny_model):
    soup, borscht, engine = (tiny_model.encode(w) for w in ("soup", "borscht", "engine"))
    assert np.linalg.norm(soup) == pytest.approx(1.0, abs=1e-5)
    assert float(soup @ borscht) > float(soup @ engine) + 0.3


def test_word_cache_does_not_change_results(tiny_model):
    first = tiny_model.tokenize("cook soup cook")
    assert tiny_model.tokenize("cook soup cook") == first
    assert tiny_model._word_cache


def test_load_rejects_row_count_mismatch(tiny_model_dir):
    import json

    tok = tiny_model_dir / "tokenizer.json"
    data = json.loads(tok.read_text(encoding="utf-8"))
    data["model"]["vocab"].append(["extra", -1.0])
    tok.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(ValueError, match="rows"):
        PotionModel.load(tiny_model_dir)


def test_is_installed_requires_both_files(tmp_path):
    assert not model_mod.is_installed(tmp_path)
    (tmp_path / model_mod.TOKENIZER_FILE).write_text("{}")
    assert not model_mod.is_installed(tmp_path)
    (tmp_path / model_mod.WEIGHTS_FILE).write_bytes(b"")
    assert model_mod.is_installed(tmp_path)


class _FakeResponse(io.BytesIO):
    def __init__(self, payload: bytes):
        super().__init__(payload)
        self.headers = {"Content-Length": str(len(payload))}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_install_verifies_checksum_and_discards_bad_downloads(tmp_path, monkeypatch):
    payloads = {"tokenizer.json": b"tok", "model.safetensors": b"weights"}
    monkeypatch.setattr(
        model_mod, "SHA256", {name: hashlib.sha256(data).hexdigest() for name, data in payloads.items()}
    )

    def good(url):
        return _FakeResponse(payloads[url.rsplit("/", 1)[1]])

    seen = []
    target = model_mod.install(tmp_path / "m", progress=lambda n, d, t: seen.append(n), opener=good)
    assert (target / "model.safetensors").read_bytes() == b"weights"
    assert set(seen) == set(payloads)
    assert not list(target.glob("*.part"))

    def tampered(url):
        return _FakeResponse(b"evil")

    with pytest.raises(ValueError, match="checksum"):
        model_mod.install(tmp_path / "bad", opener=tampered)
    assert not list((tmp_path / "bad").iterdir())  # nothing half-installed


def test_install_skips_files_that_already_match(tmp_path, monkeypatch):
    payloads = {"tokenizer.json": b"tok", "model.safetensors": b"weights"}
    monkeypatch.setattr(
        model_mod, "SHA256", {name: hashlib.sha256(data).hexdigest() for name, data in payloads.items()}
    )
    for name, data in payloads.items():
        (tmp_path / name).write_bytes(data)

    def never(url):  # pragma: no cover - must not be called
        raise AssertionError("downloaded an intact file again")

    model_mod.install(tmp_path, opener=never)
