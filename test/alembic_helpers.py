"""Helpers for asserting against the Alembic migration chain.

Tests that run ``alembic upgrade head`` want to know "which revision is the
head right now". Hard-coding that string means every new migration forces an
edit in five unrelated test modules, and a test that agrees with a stale value
stays green while the chain is actually broken. Parse the versions directory
instead so the assertion follows the chain.
"""

from __future__ import annotations

import ast
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
VERSIONS_DIR = REPO_ROOT / "backend" / "alembic" / "versions"


def _literal(node: ast.AST) -> object:
    """Return the literal value of ``node``, or ``None`` when it is not literal."""
    try:
        return ast.literal_eval(node)
    except (ValueError, SyntaxError, TypeError):
        return None


def _flatten_down_revision(value: object) -> tuple[str, ...]:
    if value is None:
        return ()
    if isinstance(value, str):
        return (value,)
    if isinstance(value, (tuple, list)):
        return tuple(str(item) for item in value if item)
    return ()


def read_migration(path: Path) -> tuple[str | None, tuple[str, ...]]:
    """Parse ``revision`` and ``down_revision`` from a migration module.

    Only the two module-level assignments are read; the module is never executed,
    so importing this helper cannot run migration code.
    """
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    revision: str | None = None
    down_revision: tuple[str, ...] = ()
    for node in tree.body:
        if isinstance(node, ast.Assign):
            targets = [target.id for target in node.targets if isinstance(target, ast.Name)]
            value = node.value
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            targets = [node.target.id]
            value = node.value
        else:
            continue
        if value is None:
            continue
        if "revision" in targets:
            literal = _literal(value)
            revision = str(literal) if literal is not None else None
        elif "down_revision" in targets:
            down_revision = _flatten_down_revision(_literal(value))
    return revision, down_revision


def migration_heads(versions_dir: Path | None = None) -> tuple[str, ...]:
    """Return every head revision (revisions that no migration descends from)."""
    directory = Path(versions_dir) if versions_dir is not None else VERSIONS_DIR
    revisions: set[str] = set()
    parents: set[str] = set()
    for path in sorted(directory.glob("*.py")):
        if path.name.startswith("__"):
            continue
        revision, down_revision = read_migration(path)
        if not revision:
            raise AssertionError(f"{path.name} does not declare a module-level `revision`")
        revisions.add(revision)
        parents.update(down_revision)
    unknown = sorted(parents - revisions)
    if unknown:
        raise AssertionError(
            "migration(s) declare down_revision values that no migration defines: "
            + ", ".join(unknown)
        )
    return tuple(sorted(revisions - parents))


def single_head(versions_dir: Path | None = None) -> str:
    """Return the one head revision, failing loudly when the chain branches."""
    heads = migration_heads(versions_dir)
    if len(heads) != 1:
        joined = ", ".join(heads) if heads else "<none>"
        raise AssertionError(
            f"expected exactly one alembic head, found {len(heads)}: {joined}"
        )
    return heads[0]
