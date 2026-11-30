"""Workflow run retry state helpers."""

from __future__ import annotations

from app.common.exceptions import NotFoundException, ValidationException
from app.models.workflows import WorkflowRun
from app.services.workflow_dependencies import workflow_downstream_dependencies
from app.services.workflow_node_states import initial_node_states
from app.services.workflow_validation import nodes_by_id


def prepare_workflow_node_retry(run: WorkflowRun, *, node_id: str) -> None:
    if run.status == "canceled":
        raise ValidationException("Cannot retry a canceled workflow run")

    definition = dict(run.definition or {})
    indexed_nodes = nodes_by_id(definition)
    if node_id not in indexed_nodes:
        raise NotFoundException("Workflow node not found")

    node_states = dict(run.node_states or {})
    current_state = dict(node_states.get(node_id) or {})
    if current_state.get("status") != "failure":
        raise ValidationException("Only failed workflow nodes can be retried")

    initial_states = initial_node_states(definition, list(run.execution_order or []))
    retry_state = dict(initial_states.get(node_id) or {"status": "pending"})
    # A retry is a new (run, node, attempt) key.  Without the increment the
    # scheduler's idempotency lookup finds the failed attempt's row (or the
    # database unique index rejects the new one), so the node never actually
    # runs again.
    retry_state["workflow_node_attempt"] = _next_attempt(current_state)
    # Runs created before version snapshots were written into the definition
    # still carry the version on the first attempt's node state.  Resetting to
    # the initial state must not drop it, or the retry would silently resolve
    # the tool's live version instead of the one the run was planned with.
    for key in ("tool_id", "tool_slug", "tool_version_id", "tool_version"):
        value = current_state.get(key)
        if value:
            retry_state[key] = value
    node_states[node_id] = retry_state

    # Descendants skipped only because this node failed can run again once the
    # retry succeeds.  Leave nodes skipped by an inactive condition branch
    # alone—their reason is different and they remain unreachable.
    retry_reason = f"Upstream node {node_id} failed"
    for descendant_id in _downstream_node_ids(definition, node_id):
        descendant_state = node_states.get(descendant_id) or {}
        if (
            descendant_state.get("status") == "skipped"
            and descendant_state.get("skip_reason") == retry_reason
        ):
            node_states[descendant_id] = dict(
                initial_states.get(descendant_id) or {"status": "pending"}
            )

    artifact_lineage = dict(run.artifact_lineage or {})
    artifact_lineage.pop(node_id, None)

    run.status = "pending"
    run.error_message = None
    run.finished_at = None
    run.node_states = node_states
    run.artifact_lineage = artifact_lineage


def _next_attempt(current_state: dict) -> int:
    try:
        return max(1, int(current_state.get("workflow_node_attempt") or 1)) + 1
    except (TypeError, ValueError):
        return 2


def _downstream_node_ids(definition: dict, node_id: str) -> list[str]:
    """Return every node that depends on ``node_id``, directly or transitively.

    Uses the same dependency graph as scheduling and failure propagation
    (including semantic/artifact inputs and condition branch edges): a target
    connected only by a branch edge must be restored by a retry too.
    """
    dependencies = workflow_downstream_dependencies(definition)
    downstream: list[str] = []
    seen = {node_id}
    changed = True
    while changed:
        changed = False
        for candidate_id, dependency_ids in sorted(dependencies.items()):
            if candidate_id in seen or not (dependency_ids & seen):
                continue
            seen.add(candidate_id)
            downstream.append(candidate_id)
            changed = True
    return downstream
