"""potion-multilingual-128M (model2vec static embeddings) in numpy, no extra dependencies.

``encode(text)`` is exactly what the reference ``model2vec`` library returns for this model
(cosine 0.9999999 on 220 multilingual texts; see tests/plugins/semantic_search):

    NFKC, ASCII punctuation set off with spaces, whitespace collapsed   (the tokenizer's normalizer)
    -> "▁" for spaces, one leading "▁"                                  (Metaspace)
    -> Viterbi over the Unigram scores per word, unknown characters dropped
    -> mean of the token vectors -> L2 normalize

The 512 MB float32 embedding matrix is memory-mapped straight out of ``model.safetensors``: only
the rows a text needs are ever read, so the model costs a few MB of RAM, not half a gigabyte.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import unicodedata
import urllib.request
from pathlib import Path
from typing import Callable, Optional

import numpy as np

logger = logging.getLogger(__name__)

MODEL_ID = "potion-multilingual-128M"
HF_REPO = "minishlab/potion-multilingual-128M"
# A fixed commit: the files cannot change under us (same pin and checksums as the rebox desktop client).
HF_REVISION = "73908c3438cf03b6a01bcb9611d62b23d0726f08"
TOKENIZER_FILE = "tokenizer.json"
WEIGHTS_FILE = "model.safetensors"
SHA256 = {
    TOKENIZER_FILE: "19f1909063da3cfe3bd83a782381f040dccea475f4816de11116444a73e1b6a1",
    WEIGHTS_FILE: "14b5eb39cb4ce5666da8ad1f3dc6be4346e9b2d601c073302fa0a31bf7943397",
}
DOWNLOAD_MB = 530

_PUNCTUATION = re.compile(r"[!\"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~]")
_SPACES = re.compile(r"\s+")
_UNK_PENALTY = 10.0
_WORD_CACHE_LIMIT = 100_000


def normalize(text: str) -> str:
    """What the model's tokenizer does to a text before Unigram."""
    text = unicodedata.normalize("NFKC", text)
    text = _PUNCTUATION.sub(lambda m: f" {m.group(0)} ", text)
    return _SPACES.sub(" ", text).strip()


def default_model_dir() -> Path:
    """Shared by all profiles: it is a download cache, not profile state."""
    from hermes_constants import get_default_hermes_root

    return get_default_hermes_root() / "models" / MODEL_ID


def configured_model_dir() -> Path:
    """``semantic_search.model_dir`` from config.yaml, else the default location."""
    try:
        from hermes_cli.config import load_config

        configured = (load_config().get("semantic_search") or {}).get("model_dir")
        if isinstance(configured, str) and configured.strip():
            return Path(configured).expanduser()
    except Exception:  # noqa: BLE001 — a broken config must not break the tool's availability check
        logger.debug("could not read semantic_search.model_dir", exc_info=True)
    return default_model_dir()


def is_installed(directory: Optional[Path] = None) -> bool:
    directory = directory or configured_model_dir()
    return (directory / TOKENIZER_FILE).is_file() and (directory / WEIGHTS_FILE).is_file()


class PotionModel:
    """Tokenizer + embedding matrix of a model2vec Unigram model (loaded once, kept memory-mapped)."""

    def __init__(self, vocab: dict[str, int], scores: np.ndarray, unk_id: int, embeddings: np.ndarray):
        self.vocab = vocab
        self.scores = scores
        self.unk_id = unk_id
        self.unk_score = float(scores.min()) - _UNK_PENALTY
        self.embeddings = embeddings
        self.dim = int(embeddings.shape[1])
        self._max_len_by_first: dict[str, int] = {}
        for token in vocab:
            first = token[:1]
            if first and len(token) > self._max_len_by_first.get(first, 0):
                self._max_len_by_first[first] = len(token)
        self._word_cache: dict[str, list[int]] = {}

    # -- loading ---------------------------------------------------------------------------------

    @classmethod
    def load(cls, directory: Path) -> "PotionModel":
        tokenizer = json.loads((directory / TOKENIZER_FILE).read_text(encoding="utf-8"))
        model = tokenizer["model"]
        if model.get("type") != "Unigram":
            raise ValueError(f"unsupported tokenizer type {model.get('type')!r} (expected Unigram)")
        pairs = model["vocab"]
        vocab = {str(token): i for i, (token, _score) in enumerate(pairs)}
        scores = np.array([score for _token, score in pairs], dtype=np.float64)
        return cls(vocab, scores, int(model.get("unk_id", 0)), _map_embeddings(directory / WEIGHTS_FILE, len(pairs)))

    # -- tokenizing ------------------------------------------------------------------------------

    def tokenize(self, text: str) -> list[int]:
        """Token ids exactly as the reference tokenizer produces them (unknown characters dropped)."""
        normalized = normalize(text)
        if not normalized:
            return []
        ids: list[int] = []
        for word in re.split(r"(?=▁)", "▁" + normalized.replace(" ", "▁")):
            if not word:
                continue
            word_ids = self._word_cache.get(word)
            if word_ids is None:
                word_ids = self._viterbi(word)
                if len(self._word_cache) >= _WORD_CACHE_LIMIT:
                    self._word_cache.clear()
                self._word_cache[word] = word_ids
            ids.extend(i for i in word_ids if i != self.unk_id)
        return ids

    def _viterbi(self, word: str) -> list[int]:
        """Best segmentation of one word by total Unigram score; an uncovered character becomes <unk>."""
        n = len(word)
        best = [float("-inf")] * (n + 1)
        back: list[Optional[tuple[int, int]]] = [None] * (n + 1)
        best[0] = 0.0
        vocab, scores = self.vocab, self.scores
        for i in range(n):
            if best[i] == float("-inf"):
                continue
            longest = min(self._max_len_by_first.get(word[i], 0), n - i)
            for length in range(1, longest + 1):
                token_id = vocab.get(word[i : i + length])
                if token_id is None:
                    continue
                total = best[i] + scores[token_id]
                if total > best[i + length]:
                    best[i + length] = total
                    back[i + length] = (i, token_id)
            total = best[i] + self.unk_score
            if total > best[i + 1]:
                best[i + 1] = total
                back[i + 1] = (i, self.unk_id)
        ids: list[int] = []
        at = n
        while at > 0:
            start, token_id = back[at]  # type: ignore[misc]
            ids.append(token_id)
            at = start
        ids.reverse()
        return ids

    # -- embedding -------------------------------------------------------------------------------

    def encode(self, text: str) -> np.ndarray:
        """Unit-length float32 vector; zeros when no token is known."""
        ids = self.tokenize(text)
        if not ids:
            return np.zeros(self.dim, dtype=np.float32)
        vector = self.embeddings[ids].mean(axis=0, dtype=np.float32)
        norm = float(np.linalg.norm(vector))
        return vector / norm if norm > 0 else vector


def _map_embeddings(path: Path, vocab_size: int) -> np.ndarray:
    """Memory-map the float32 ``embeddings`` tensor of a safetensors file (no safetensors package needed)."""
    with path.open("rb") as handle:
        header_len = int.from_bytes(handle.read(8), "little")
        header = json.loads(handle.read(header_len))
    tensor = header.get("embeddings") or header.get("embedding") or header.get("weight")
    if tensor is None:
        raise ValueError(f"no embeddings tensor in {path.name} (has: {', '.join(k for k in header if k != '__metadata__')})")
    if tensor["dtype"] != "F32" or len(tensor["shape"]) != 2:
        raise ValueError(f"unexpected tensor {tensor['dtype']} {tensor['shape']} in {path.name}")
    rows, dim = tensor["shape"]
    if rows != vocab_size:
        raise ValueError(f"{path.name} has {rows} rows but the vocabulary has {vocab_size} tokens")
    offset = 8 + header_len + tensor["data_offsets"][0]
    return np.memmap(path, dtype="<f4", mode="r", offset=offset, shape=(rows, dim))


# -- the process-wide model --------------------------------------------------------------------

_model: Optional[PotionModel] = None
_model_dir: Optional[Path] = None


def get_model() -> PotionModel:
    """The loaded model (loaded on first use; the directory is re-read from config each call)."""
    global _model, _model_dir
    directory = configured_model_dir()
    if _model is None or _model_dir != directory:
        if not is_installed(directory):
            raise FileNotFoundError(
                f"The {MODEL_ID} model is not installed in {directory}. Run `hermes semantic install`."
            )
        _model = PotionModel.load(directory)
        _model_dir = directory
        logger.info("semantic-search: loaded %s from %s (dim=%d, vocab=%d)", MODEL_ID, directory, _model.dim, len(_model.vocab))
    return _model


def unload_model() -> None:
    global _model, _model_dir
    _model, _model_dir = None, None


# -- install ---------------------------------------------------------------------------------

def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def install(
    directory: Optional[Path] = None,
    progress: Optional[Callable[[str, int, int], None]] = None,
    *,
    opener: Callable = urllib.request.urlopen,
) -> Path:
    """Download tokenizer.json and model.safetensors (pinned commit, SHA-256 checked) into *directory*.

    Files are written as ``*.part`` and renamed only after the checksum matches, so a failed or
    interrupted download never leaves a half model that looks installed.
    """
    directory = directory or default_model_dir()
    directory.mkdir(parents=True, exist_ok=True)
    for name in (TOKENIZER_FILE, WEIGHTS_FILE):
        target = directory / name
        if target.is_file() and _sha256(target) == SHA256[name]:
            continue
        url = f"https://huggingface.co/{HF_REPO}/resolve/{HF_REVISION}/{name}"
        part = target.with_suffix(target.suffix + ".part")
        try:
            with opener(url) as response, part.open("wb") as out:
                total = int(response.headers.get("Content-Length") or 0)
                done = 0
                while True:
                    chunk = response.read(1 << 20)
                    if not chunk:
                        break
                    out.write(chunk)
                    done += len(chunk)
                    if progress:
                        progress(name, done, total)
            actual = _sha256(part)
            if actual != SHA256[name]:
                raise ValueError(f"{name}: checksum mismatch (expected {SHA256[name]}, got {actual}); the download was discarded")
            os.replace(part, target)
        finally:
            part.unlink(missing_ok=True)
    unload_model()
    return directory
