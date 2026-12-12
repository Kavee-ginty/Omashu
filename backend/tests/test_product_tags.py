import json
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError, URLError

import pytest

from omashu.db import Error
from omashu.product_tags import DEFAULT_MODEL, suggest_product_tags
from test_intake_and_orders import _make_client


def completion(tags):
    return BytesIO(json.dumps({"choices": [{
        "finish_reason": "stop", "message": {"content": json.dumps({"tags": tags})},
    }]}).encode())


def test_sends_only_name_to_provider_and_deduplicates_valid_tags(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-secret")
    monkeypatch.setenv("OPENROUTER_TAGGING_MODEL", "test-model:free")
    with patch("omashu.product_tags.urlopen", return_value=completion(["christmas", "holidays", "christmas"])) as send:
        assert suggest_product_tags('Christmas LED lights') == {
            "tags": ["christmas", "holidays"], "source": "llm",
        }
    request = send.call_args.args[0]
    body = json.loads(request.data)
    assert json.loads(body["messages"][1]["content"]) == {"productName": "Christmas LED lights"}
    assert body["model"] == "test-model:free"
    assert request.full_url == "https://openrouter.ai/api/v1/chat/completions"
    assert body["reasoning"] == {"enabled": True}
    assert body["provider"] == {
        "sort": "latency", "require_parameters": True,
        "max_price": {"prompt": 0, "completion": 0, "request": 0},
    }
    assert "models" not in body
    assert body["response_format"] == {"type": "json_object"}
    assert send.call_args.kwargs["timeout"] == 20


def test_no_credentials_does_not_call_provider(monkeypatch):
    monkeypatch.delenv("OPENROUTER_API_KEY", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "must-not-use-an-openai-key")
    with patch("omashu.product_tags.urlopen") as send, pytest.raises(Error) as error:
        suggest_product_tags("New Year party hats")
    assert error.value.status == 503
    send.assert_not_called()


def test_reads_final_tags_when_response_includes_separate_reasoning(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-secret")
    result = {"choices": [
        {"finish_reason": "stop", "message": {
            "reasoning": "Product context considered.", "content": '{"tags":["christmas"]}',
        }},
    ]}
    with patch("omashu.product_tags.urlopen", return_value=BytesIO(json.dumps(result).encode())):
        assert suggest_product_tags("Reindeer tree ornaments") == {"tags": ["christmas"], "source": "llm"}


@pytest.mark.parametrize("tags", [[], ["new_year"], ["eleven_eleven"]])
def test_accepts_empty_or_supported_event_tags(monkeypatch, tags):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-secret")
    with patch("omashu.product_tags.urlopen", return_value=completion(tags)):
        assert suggest_product_tags("Sample product")["tags"] == tags


@pytest.mark.parametrize("result", [
    {"choices": []},
    {"choices": [{"finish_reason": "length", "message": {"content": '{"tags":[]}'}}]},
    {"choices": [{"finish_reason": "stop", "message": {"refusal": "Cannot classify", "content": '{"tags":[]}'}}]},
    {"choices": [{"finish_reason": "stop", "message": {"content": "not json"}}]},
    None,
])
def test_incomplete_refused_or_malformed_output_is_unavailable(monkeypatch, result):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-secret")
    with patch("omashu.product_tags.urlopen", return_value=BytesIO(json.dumps(result).encode())), pytest.raises(Error) as error:
        suggest_product_tags("Product name")
    assert error.value.status == 503


@pytest.mark.parametrize("tags", [["invented_event"], "christmas", [None], ["christmas"] * 6])
def test_rejects_invalid_tags(monkeypatch, tags):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-secret")
    with patch("omashu.product_tags.urlopen", return_value=completion(tags)), pytest.raises(Error):
        suggest_product_tags("Product name")


@pytest.mark.parametrize("failure", [TimeoutError(), URLError("offline"), HTTPError(
    "https://openrouter.ai/api/v1/chat/completions", 429, "provider-secret", {}, None,
)])
def test_provider_failure_is_sanitized(monkeypatch, failure):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-secret")
    with patch("omashu.product_tags.urlopen", side_effect=failure), pytest.raises(Error) as error:
        suggest_product_tags("Product name")
    assert error.value.status == 503
    assert "test-secret" not in str(error.value)
    assert "provider-secret" not in str(error.value)


@pytest.mark.parametrize("model", ["openai/gpt-6-luna", "", "openrouter/auto"])
def test_paid_or_automatic_models_are_rejected_without_a_request(monkeypatch, model):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-secret")
    monkeypatch.setenv("OPENROUTER_TAGGING_MODEL", model)
    with patch("omashu.product_tags.urlopen") as send, pytest.raises(Error):
        suggest_product_tags("Christmas lights")
    send.assert_not_called()


def test_default_model_is_pinned_to_free_variant(monkeypatch):
    monkeypatch.setenv("OPENROUTER_API_KEY", "test-secret")
    monkeypatch.delenv("OPENROUTER_TAGGING_MODEL", raising=False)
    with patch("omashu.product_tags.urlopen", return_value=completion([])) as send:
        suggest_product_tags("Fabric")
    assert json.loads(send.call_args.args[0].data)["model"] == DEFAULT_MODEL
    assert DEFAULT_MODEL == "liquid/lfm-3-1.7b:free"


def test_endpoint_requires_supervisor_and_does_not_mutate_warehouse():
    client, db, _, _, headers, worker_headers = _make_client()
    path = "/api/products/event-tags"
    with patch("omashu.main.suggest_product_tags", return_value={"tags": ["new_year"], "source": "llm"}) as suggest:
        assert client.post(path, json={"name": "New Year party hats"}).status_code == 401
        assert client.post(path, json={"name": "New Year party hats"}, headers=worker_headers).status_code == 403
        assert client.post(path, json={"name": " "}, headers=headers).status_code == 400
        assert client.post(path, json={"name": "x" * 151}, headers=headers).status_code == 400
        response = client.post(path, json={"name": "  New Year party hats  "}, headers=headers)
    assert response.status_code == 200
    assert response.json() == {"tags": ["new_year"], "source": "llm"}
    suggest.assert_called_once_with("New Year party hats")
    assert db.inventory == []
    assert db.skus == []
    assert db.stock_movements == []


def test_endpoint_returns_inline_compatible_service_error():
    client, _, _, _, headers, _ = _make_client()
    with patch("omashu.main.suggest_product_tags", side_effect=Error(503, "TAGGING_UNAVAILABLE", "Scanning can continue.")):
        response = client.post("/api/products/event-tags", json={"name": "Product"}, headers=headers)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "TAGGING_UNAVAILABLE"
