from types import SimpleNamespace

import modal
import pytest

from studio import provision
from studio.editor_access import accepts_editor_key, issue_editor_key


def test_pairing_keeps_existing_editor_access():
    master = "existing-workspace-test-key"
    first = issue_editor_key(master)
    second = issue_editor_key(master)
    assert first != second
    assert all(accepts_editor_key(master, value) for value in [master, first, second])
    for value in [first[:-1], first + "0", first.replace("gz1.", "gz2."), "", "неверный"]:
        assert not accepts_editor_key(master, value)
    assert not accepts_editor_key("other-workspace", first)
    assert not accepts_editor_key("", "")
    with pytest.raises(RuntimeError):
        issue_editor_key("")


@pytest.mark.parametrize("state", ["new", "legacy", "ready", "offline"])
def test_discovery_distinguishes_absence_from_an_unavailable_control_plane(monkeypatch, state):
    url = "https://example--gaziyav-web.modal.run"
    def url_lookup():
        if state == "new":
            raise modal.exception.NotFoundError("no app")
        return url

    def lookup_pairing():
        if state == "legacy":
            raise modal.exception.NotFoundError("old app")
        if state == "offline":
            raise RuntimeError("temporarily unavailable")
    def lookup(_name, function):
        if function == "web":
            return SimpleNamespace(get_web_url=url_lookup)
        return SimpleNamespace(hydrate=lookup_pairing, remote=lambda: {"studioKey": "instance-key", "secretName": "gaziyav-editor"})
    monkeypatch.setattr(modal.Function, "from_name", lookup)
    if state == "offline":
        with pytest.raises(RuntimeError, match="temporarily unavailable"):
            provision.discover()
    else:
        result = provision.discover()
        assert result["state"] == state
        if state == "ready":
            assert result == {"state": state, "baseUrl": url, "studioKey": "instance-key", "secretName": "gaziyav-editor"}


def test_first_install_keeps_existing_cloud_secrets(monkeypatch):
    saved = {"studio-secrets": {"HF_TOKEN": "other-project-value"}, "gaziyav-editor": {"STUDIO_KEY": "existing-key"}}
    def create(name, contents, *, allow_existing):
        assert allow_existing
        saved.setdefault(name, contents)
    monkeypatch.setattr(provision, "modal", SimpleNamespace(Secret=SimpleNamespace(objects=SimpleNamespace(create=create))))
    monkeypatch.setattr(provision.sys, "argv", ["setup", "create-secret"])
    provision.main()
    assert saved == {"studio-secrets": {"HF_TOKEN": "other-project-value"}, "gaziyav-editor": {"STUDIO_KEY": "existing-key"}}
