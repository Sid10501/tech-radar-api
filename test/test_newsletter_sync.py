import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("sync", Path(__file__).resolve().parents[1] / "integrations/newsletters/sync.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


def test_empty_and_invalid_check():
    assert sync.request_body({"mailbox": "personal", "submitted": 0})[0] == "/check"
    for n in [-1, True, 10001]:
        with pytest.raises(ValueError):
            sync.request_body({"mailbox": "professional", "submitted": n})


def test_private_batch():
    row = dict(sender="dan@tldrnewsletter.com", subject="Title", summary="", mailbox="personal",
               headline="Headline", insight="Observation", nextStep="Run a test",
               receivedAt="2026-12-26T00:00:00Z", gmailId="abc123456789")
    assert sync.request_body({"issues": [row]})[0] == ""
    for change in [dict(sender="dan+test@tldrnewsletter.com"), dict(raw="body"), dict(summary="abc"),
                   dict(ignored=True), dict(headline="http://test.org"), dict(mailbox="extra")]:
        with pytest.raises(ValueError):
            sync.request_body({"issues": [{**row, **change}]})
