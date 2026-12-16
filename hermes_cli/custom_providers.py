"""Named OpenAI-compatible endpoints (``custom_providers`` in config.yaml), managed as a list.

The runtime and the model picker already handle any number of ``custom_providers`` entries
(see ``model_switch.list_authenticated_providers`` section 4). This module is the *write* side
for GUIs: list, add/update and remove entries by name, keeping the API key in ``.env`` (referenced
by ``key_env``) instead of plain text in config.yaml.

Entries that differ in ``key_env`` stay separate picker rows even when they share a base URL, so
two accounts on the same endpoint (e.g. personal and work keys) can coexist. ``name`` is the
identity (the picker slug is ``custom:<name>``); renaming is deliberately not supported because
``model.provider`` and other config may refer to the slug.
"""

from __future__ import annotations

import re
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

ENV_PREFIX = "CUSTOM_PROVIDER_"
ENV_SUFFIX = "_API_KEY"
MAX_NAME_LENGTH = 64
# The picker strips "<name> — <model>" / "<name> - <model>" suffixes when it groups entries, so
# a name containing them would be displayed cut off.
_FORBIDDEN_NAME_PARTS = ("—", " - ")


class CustomProviderError(ValueError):
    """Invalid input (the message is meant for the user)."""


def provider_slug(name: str) -> str:
    from hermes_cli.providers import custom_provider_slug

    return custom_provider_slug(name)


def validate_name(name: Any, *, strict: bool = True) -> str:
    """``strict`` (new names) also rejects reserved words and the picker's display separators;
    existing entries written by older flows ("Ollama — GLM 5.1") stay editable."""
    text = str(name or "").strip()
    if not text:
        raise CustomProviderError("Name is required.")
    if len(text) > MAX_NAME_LENGTH:
        raise CustomProviderError(f"Name is too long (max {MAX_NAME_LENGTH} characters).")
    if strict:
        if any(part in text for part in _FORBIDDEN_NAME_PARTS):
            raise CustomProviderError('Name cannot contain " - " or "—".')
        if text.lower() in {"custom", "local"}:
            raise CustomProviderError(f'"{text}" is reserved; pick a descriptive name.')
    return text


def validate_base_url(url: Any) -> str:
    text = str(url or "").strip()
    parsed = urlparse(text)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise CustomProviderError("Base URL must start with http:// or https://.")
    return text


def _clean_models(models: Any) -> List[str]:
    if models is None:
        return []
    if isinstance(models, str):
        models = re.split(r"[,\n]", models)
    seen: Dict[str, None] = {}
    for item in models:
        text = str(item or "").strip()
        if text:
            seen.setdefault(text, None)
    return list(seen)


def _entries(cfg: Dict[str, Any]) -> List[Dict[str, Any]]:
    entries = cfg.get("custom_providers")
    if not isinstance(entries, list):
        entries = []
        cfg["custom_providers"] = entries
    return entries


def _find(entries: List[Any], name: str) -> Optional[Dict[str, Any]]:
    wanted = name.strip().lower()
    for entry in entries:
        if isinstance(entry, dict) and str(entry.get("name") or "").strip().lower() == wanted:
            return entry
    return None


def _entry_models(entry: Dict[str, Any]) -> List[str]:
    out: List[str] = []
    default = str(entry.get("model") or "").strip()
    if default:
        out.append(default)
    cfg_models = entry.get("models")
    items = cfg_models.keys() if isinstance(cfg_models, dict) else (cfg_models if isinstance(cfg_models, list) else [])
    for item in items:
        text = str(item or "").strip()
        if text and text not in out:
            out.append(text)
    return out


def public_view(entry: Dict[str, Any], env: Dict[str, str]) -> Dict[str, Any]:
    """What a GUI may see of one entry (never the key itself)."""
    from hermes_cli.config import redact_key

    key_env = str(entry.get("key_env") or "").strip()
    inline = str(entry.get("api_key") or "").strip()
    value = inline or (env.get(key_env, "").strip() if key_env else "")
    name = str(entry.get("name") or "").strip()
    return {
        "name": name,
        "slug": provider_slug(name),
        "base_url": str(entry.get("base_url") or entry.get("url") or entry.get("api") or "").strip(),
        "models": _entry_models(entry),
        "has_key": bool(value),
        "key_source": "inline" if inline else ("env" if key_env else "none"),
        "key_env": key_env,
        "redacted_key": redact_key(value) if value else None,
        "api_mode": str(entry.get("api_mode") or "").strip(),
    }


def list_entries(cfg: Dict[str, Any], env: Dict[str, str]) -> List[Dict[str, Any]]:
    entries = cfg.get("custom_providers")
    if not isinstance(entries, list):
        return []
    return [public_view(e, env) for e in entries if isinstance(e, dict) and str(e.get("name") or "").strip()]


def _generated_env_name(name: str, taken: set) -> str:
    slug = re.sub(r"[^A-Z0-9]+", "_", name.upper()).strip("_")
    if not slug:
        raise CustomProviderError("Name must contain letters or digits.")
    base = f"{ENV_PREFIX}{slug}"
    candidate = f"{base}{ENV_SUFFIX}"
    n = 2
    while candidate in taken:
        candidate = f"{base}_{n}{ENV_SUFFIX}"
        n += 1
    return candidate


def upsert_entry(
    cfg: Dict[str, Any],
    *,
    name: Any,
    base_url: Any,
    api_key: Optional[str] = None,
    models: Any = None,
    create: bool = False,
) -> Dict[str, Optional[str]]:
    """Add or update the entry called *name* in *cfg* (mutated in place).

    ``api_key``: ``None`` keeps the current key, a non-empty string stores a new one in ``.env``
    (an inline ``api_key`` left by older flows is moved there). ``models``: ``None`` keeps the
    configured models, a list/text replaces them. With ``create=True`` an existing name is an
    error (so the GUI's "Add" can never silently overwrite a provider).

    Returns ``{"slug", "env_key", "env_value"}``; when ``env_key`` is set the caller must write
    ``env_value`` to ``.env`` under that name.
    """
    entries = _entries(cfg)
    name = validate_name(name, strict=False)
    entry = _find(entries, name)
    if entry is None:
        name = validate_name(name)
    base_url = validate_base_url(base_url)
    if entry is not None and create:
        raise CustomProviderError(f'A provider named "{entry.get("name")}" already exists.')
    if entry is None:
        entry = {"name": name}
        entries.append(entry)

    entry["base_url"] = base_url
    for legacy in ("url", "api"):
        entry.pop(legacy, None)

    result: Dict[str, Optional[str]] = {"slug": provider_slug(name), "env_key": None, "env_value": None}
    key = (api_key or "").strip() if api_key is not None else None
    if key:
        key_env = str(entry.get("key_env") or "").strip()
        if not key_env:
            taken = {str(e.get("key_env") or "").strip() for e in entries if isinstance(e, dict) and e is not entry}
            key_env = _generated_env_name(name, taken)
        entry["key_env"] = key_env
        entry.pop("api_key", None)
        result["env_key"], result["env_value"] = key_env, key

    if models is not None:
        wanted = _clean_models(models)
        old = entry.get("models") if isinstance(entry.get("models"), dict) else {}
        entry["models"] = {m: (old.get(m) if isinstance(old.get(m), dict) else {}) for m in wanted}
        if wanted:
            entry["model"] = wanted[0] if str(entry.get("model") or "") not in wanted else entry["model"]
        else:
            entry.pop("model", None)
            entry.pop("models", None)
    return result


def remove_entry(cfg: Dict[str, Any], name: Any) -> Optional[str]:
    """Remove the entry called *name*; returns the ``.env`` variable the caller should delete
    (only a key this module generated and no other entry still uses), or None.

    Raises ``KeyError`` if there is no such entry.
    """
    entries = _entries(cfg)
    entry = _find(entries, str(name))
    if entry is None:
        raise KeyError(str(name))
    entries.remove(entry)
    key_env = str(entry.get("key_env") or "").strip()
    if (
        key_env.startswith(ENV_PREFIX)
        and key_env.endswith(ENV_SUFFIX)
        and not any(isinstance(e, dict) and str(e.get("key_env") or "").strip() == key_env for e in entries)
    ):
        return key_env
    return None
