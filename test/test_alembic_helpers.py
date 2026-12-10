"""Tests for the migration-chain helpers used by the Alembic round-trip tests."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import pytest

from alembic_helpers import (
    REPO_ROOT,
    VERSIONS_DIR,
    migration_heads,
    read_migration,
    single_head,
)

BACKEND_ROOT = REPO_ROOT / "backend"
ALEMBIC_TIMEOUT_SECONDS = 180


def _write_migration(directory: Path, name: str, revision: str | None, down: str | None) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    down_expr = "None" if down is None else f'"{down}"'
    (directory / name).write_text(
        f'revision = "{revision}"\ndown_revision = {down_expr}\n',
        encoding="utf-8",
    )


def test_migration_heads_follows_a_linear_chain(tmp_path: Path) -> None:
    _write_migration(tmp_path, "0001_init.py", "0001", None)
    _write_migration(tmp_path, "0002_next.py", "0002", "0001")
    _write_migration(tmp_path, "0003_merge.py", "0003", "0002")

    assert migration_heads(tmp_path) == ("0003",)
    assert single_head(tmp_path) == "0003"


def test_migration_heads_handles_merge_revisions(tmp_path: Path) -> None:
    _write_migration(tmp_path, "0001_a.py", "0001", None)
    _write_migration(tmp_path, "0002_b.py", "0002", "0001")
    _write_migration(tmp_path, "0003_c.py", "0003", "0001")
    (tmp_path / "0004_merge.py").write_text(
        'revision = "0004"\ndown_revision = ("0002", "0003")\n',
        encoding="utf-8",
    )

    assert migration_heads(tmp_path) == ("0004",)


def test_single_head_reports_every_head_when_the_chain_branches(tmp_path: Path) -> None:
    _write_migration(tmp_path, "0001_a.py", "0001", None)
    _write_migration(tmp_path, "0002_b.py", "0002", "0001")
    _write_migration(tmp_path, "0003_c.py", "0003", "0001")

    with pytest.raises(AssertionError) as excinfo:
        single_head(tmp_path)
    message = str(excinfo.value)
    assert "0002" in message and "0003" in message


def test_migration_heads_rejects_unknown_parent(tmp_path: Path) -> None:
    _write_migration(tmp_path, "0001_a.py", "0001", None)
    _write_migration(tmp_path, "0002_b.py", "0002", "missing_revision")

    with pytest.raises(AssertionError) as excinfo:
        migration_heads(tmp_path)
    assert "missing_revision" in str(excinfo.value)


def test_read_migration_accepts_annotated_assignments(tmp_path: Path) -> None:
    path = tmp_path / "0001_init.py"
    path.write_text(
        'revision: str = "0001"\ndown_revision: str | None = None\n',
        encoding="utf-8",
    )

    assert read_migration(path) == ("0001", ())


def test_repository_versions_directory_has_one_head(tmp_path: Path) -> None:
    heads = migration_heads()
    assert heads == (single_head(),), f"unexpected alembic heads: {heads}"
    assert VERSIONS_DIR.is_dir()

    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite+aiosqlite:///{(tmp_path / 'heads.db').as_posix()}"
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "-c", "../alembic.ini", "heads"],
        cwd=BACKEND_ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
        timeout=ALEMBIC_TIMEOUT_SECONDS,
    )
    assert result.returncode == 0, result.stderr or result.stdout
    cli_heads = tuple(
        sorted(line.split()[0] for line in result.stdout.splitlines() if line.strip())
    )
    assert cli_heads == heads
