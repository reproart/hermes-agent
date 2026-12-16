"""Named OpenAI-compatible providers: the list/add/remove layer used by the desktop Settings."""

import pytest

from hermes_cli import custom_providers as cp


def test_add_stores_key_in_env_not_in_config():
    cfg = {}
    result = cp.upsert_entry(cfg, name="Work OpenAI", base_url="https://api.openai.com/v1", api_key="sk-work", create=True)

    entry = cfg["custom_providers"][0]
    assert entry["name"] == "Work OpenAI" and entry["base_url"] == "https://api.openai.com/v1"
    assert "api_key" not in entry
    assert entry["key_env"] == result["env_key"] == "CUSTOM_PROVIDER_WORK_OPENAI_API_KEY"
    assert result["env_value"] == "sk-work"
    assert result["slug"] == "custom:work-openai"


def test_two_providers_may_share_a_base_url_with_separate_keys():
    cfg = {}
    a = cp.upsert_entry(cfg, name="Personal", base_url="https://api.openai.com/v1", api_key="k1", create=True)
    b = cp.upsert_entry(cfg, name="Work", base_url="https://api.openai.com/v1", api_key="k2", create=True)

    assert a["env_key"] != b["env_key"]
    assert [e["name"] for e in cfg["custom_providers"]] == ["Personal", "Work"]


def test_generated_env_names_never_collide():
    cfg = {}
    first = cp.upsert_entry(cfg, name="my ai", base_url="https://a.example/v1", api_key="k", create=True)
    second = cp.upsert_entry(cfg, name="My-AI", base_url="https://b.example/v1", api_key="k", create=True)
    assert first["env_key"] != second["env_key"]


def test_create_refuses_to_overwrite_but_update_keeps_the_key():
    cfg = {}
    cp.upsert_entry(cfg, name="Work", base_url="https://a.example/v1", api_key="k", create=True)
    with pytest.raises(cp.CustomProviderError, match="already exists"):
        cp.upsert_entry(cfg, name="work", base_url="https://b.example/v1", create=True)

    result = cp.upsert_entry(cfg, name="work", base_url="https://b.example/v1")  # api_key=None keeps it
    assert result["env_key"] is None
    assert cfg["custom_providers"][0]["base_url"] == "https://b.example/v1"
    assert cfg["custom_providers"][0]["key_env"] == "CUSTOM_PROVIDER_WORK_API_KEY"
    assert len(cfg["custom_providers"]) == 1


def test_an_inline_key_from_older_flows_moves_to_env_on_update():
    cfg = {"custom_providers": [{"name": "Old", "base_url": "http://localhost:1/v1", "api_key": "plain"}]}
    result = cp.upsert_entry(cfg, name="Old", base_url="http://localhost:1/v1", api_key="new")
    assert "api_key" not in cfg["custom_providers"][0]
    assert result["env_value"] == "new"


def test_models_are_replaced_deduplicated_and_keep_their_settings():
    cfg = {"custom_providers": [{"name": "X", "base_url": "http://h/v1", "model": "a", "models": {"a": {"context_length": 9}}}]}
    cp.upsert_entry(cfg, name="X", base_url="http://h/v1", models="a, b\nb")
    entry = cfg["custom_providers"][0]
    assert entry["models"] == {"a": {"context_length": 9}, "b": {}}
    assert entry["model"] == "a"

    cp.upsert_entry(cfg, name="X", base_url="http://h/v1", models=[])
    assert "models" not in cfg["custom_providers"][0] and "model" not in cfg["custom_providers"][0]


@pytest.mark.parametrize(
    "name,url",
    [("", "http://h/v1"), ("ok", "ftp://h"), ("ok", "not a url"), ("Name - x", "http://h/v1"), ("A — B", "http://h/v1"), ("custom", "http://h/v1")],
)
def test_invalid_input_is_rejected(name, url):
    with pytest.raises(cp.CustomProviderError):
        cp.upsert_entry({}, name=name, base_url=url, create=True)


def test_existing_entries_with_picker_separators_stay_editable():
    cfg = {"custom_providers": [{"name": "Ollama — GLM 5.1", "base_url": "http://h/v1"}]}
    cp.upsert_entry(cfg, name="Ollama — GLM 5.1", base_url="http://h2/v1")
    assert cfg["custom_providers"][0]["base_url"] == "http://h2/v1"


def test_list_never_exposes_the_key_and_reports_where_it_lives():
    cfg = {"custom_providers": [
        {"name": "A", "base_url": "http://a/v1", "key_env": "CUSTOM_PROVIDER_A_API_KEY"},
        {"name": "B", "base_url": "http://b/v1", "api_key": "inline-secret-value"},
        {"name": "C", "base_url": "http://c/v1"},
    ]}
    rows = cp.list_entries(cfg, {"CUSTOM_PROVIDER_A_API_KEY": "sk-real-secret-value"})
    by_name = {r["name"]: r for r in rows}

    assert by_name["A"]["has_key"] and by_name["A"]["key_source"] == "env"
    assert by_name["B"]["has_key"] and by_name["B"]["key_source"] == "inline"
    assert not by_name["C"]["has_key"] and by_name["C"]["key_source"] == "none"
    assert "secret" not in repr(rows)


def test_remove_returns_only_a_generated_unshared_env_var():
    cfg = {}
    cp.upsert_entry(cfg, name="One", base_url="http://a/v1", api_key="k", create=True)
    cfg["custom_providers"].append({"name": "Hand", "base_url": "http://h/v1", "key_env": "MY_OWN_KEY"})

    assert cp.remove_entry(cfg, "one") == "CUSTOM_PROVIDER_ONE_API_KEY"
    assert cp.remove_entry(cfg, "Hand") is None  # the user's own variable is never deleted
    with pytest.raises(KeyError):
        cp.remove_entry(cfg, "Hand")


def test_a_shared_generated_key_is_kept_while_another_entry_uses_it():
    cfg = {"custom_providers": [
        {"name": "A", "base_url": "http://a/v1", "key_env": "CUSTOM_PROVIDER_A_API_KEY"},
        {"name": "B", "base_url": "http://b/v1", "key_env": "CUSTOM_PROVIDER_A_API_KEY"},
    ]}
    assert cp.remove_entry(cfg, "A") is None
    assert cp.remove_entry(cfg, "B") == "CUSTOM_PROVIDER_A_API_KEY"


# -- the picker --------------------------------------------------------------------------------

def test_picker_lists_a_second_account_on_a_builtin_endpoint_but_hides_a_shadow(monkeypatch):
    """A custom entry on the same URL as a configured built-in is a duplicate row (hidden) unless
    it carries its own credential, like a second OpenAI account."""
    import agent.models_dev as models_dev
    import hermes_cli.models as models
    from hermes_cli.model_switch import list_authenticated_providers

    monkeypatch.setattr(models_dev, "fetch_models_dev", lambda: {})
    monkeypatch.setattr(models, "fetch_api_models", lambda *a, **k: None)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-main")
    monkeypatch.setenv("CUSTOM_PROVIDER_WORK_API_KEY", "sk-work")

    rows = list_authenticated_providers(
        current_provider="x",
        user_providers={},
        custom_providers=[
            {"name": "Work", "base_url": "https://api.openai.com/v1", "key_env": "CUSTOM_PROVIDER_WORK_API_KEY", "model": "m1"},
            {"name": "Shadow", "base_url": "https://api.openai.com/v1", "model": "m2"},
            {"name": "Reuses", "base_url": "https://api.openai.com/v1", "key_env": "OPENAI_API_KEY", "model": "m3"},
        ],
        max_models=5,
    )
    custom = {r["slug"] for r in rows if r.get("is_user_defined")}
    assert custom == {"custom:work"}
