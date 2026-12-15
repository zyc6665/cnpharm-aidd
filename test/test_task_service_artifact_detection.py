"""Task service standard Artifact detection tests."""

from __future__ import annotations

from types import SimpleNamespace

from app.services.tool_contracts import tool_emits_standard_artifacts


def test_tool_config_emits_known_standard_artifact_outputs() -> None:
    config = {"artifacts": {"outputs": [{"name": "pocket", "type": "binding_pocket@1"}]}}

    tool = SimpleNamespace(slug="example", current_version=SimpleNamespace(config=config))
    assert tool_emits_standard_artifacts(tool) is True


def test_tool_config_ignores_unknown_versioned_artifact_refs() -> None:
    config = {
        "artifacts": {"outputs": [{"name": "custom", "type": "unknown_output@1"}]},
        "agent_capability": {"outputs": [{"semantic_type": "unknown_output@1"}]},
    }

    tool = SimpleNamespace(slug="example", current_version=SimpleNamespace(config=config))
    assert tool_emits_standard_artifacts(tool) is False
