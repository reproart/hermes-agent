"""plugins/debug_requests: recording is opt-in, in memory, and bounded."""

from plugins import debug_requests as store


class Ctx:
    def __init__(self):
        self.hooks = []

    def register_hook(self, name, callback):
        self.hooks.append((name, callback))


def test_the_hook_is_registered_only_when_the_setting_is_on(monkeypatch):
    monkeypatch.setattr(store, "debug_enabled", lambda: False)
    ctx = Ctx()
    store.register(ctx)
    assert ctx.hooks == [] and store.is_active() is False  # no per-request cost while off

    monkeypatch.setattr(store, "debug_enabled", lambda: True)
    store.register(ctx)
    assert [name for name, _ in ctx.hooks] == ["pre_api_request"] and store.is_active() is True
    monkeypatch.setattr(store, "_active", False)


def test_setting_is_read_from_config_and_defaults_off(monkeypatch):
    assert store.debug_enabled() is False
    from hermes_cli.config import load_config, save_config

    cfg = load_config()
    cfg["local_api"] = {"debug_endpoint": True}
    save_config(cfg)
    assert store.debug_enabled() is True


def test_record_keeps_the_newest_few_newest_first_and_never_raises():
    store.clear()
    for n in range(store.MAX_KEPT + 3):
        store.record(session_id=f"s{n}", request={"body": {"messages": []}})
    kept = store.latest(100)
    assert len(kept) == store.MAX_KEPT
    assert kept[0]["session_id"] == f"s{store.MAX_KEPT + 2}" and kept[-1]["session_id"] == "s3"
    assert [e["session_id"] for e in store.latest(2)] == ["s12", "s11"]

    store.record(**{"request": object()})  # odd input must not break the agent loop
    assert store.clear() == store.MAX_KEPT
    assert store.latest() == []
