"""Validate a de-identified OrthoVoice training/evaluation manifest.

This tool deliberately does not train a model. It prevents an unreviewed or
leaky dataset from being presented as a clinical voice model training set.
Audio must remain outside version control under data/raw/voice/.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ALLOWED_SPLITS = {"train", "validation", "test"}
ALLOWED_TIERS = {"T0", "T1", "T2"}
REQUIRED_FIELDS = {
    "id", "recording_id", "speaker_id", "split", "transcript", "language",
    "viewer_page", "expected_action", "expected_params", "risk_tier",
    "deidentified", "consent_version", "human_reviewed", "audio_sha256",
}
PHI_PATTERNS = (
    re.compile(r"\b\d{3}[- ]?\d{2}[- ]?\d{4}\b"),  # US SSN-shaped string
    re.compile(r"\b(?:mrn|medical record|patient id)\s*[:#]?\s*\w+", re.I),
    re.compile(r"\b(?:date of birth|dob)\b", re.I),
    re.compile(r"\b[A-Z][a-z]+\s+[A-Z][a-z]+\b"),  # flag for human review, not proof
)


def load_rows(path: Path) -> list[dict]:
    rows = []
    for line_number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Line {line_number}: invalid JSON ({exc.msg}).") from exc
        if not isinstance(row, dict):
            raise ValueError(f"Line {line_number}: each JSONL row must be an object.")
        row["_line"] = line_number
        rows.append(row)
    return rows


def validate(rows: list[dict]) -> tuple[list[str], dict]:
    errors: list[str] = []
    ids, recordings = set(), set()
    speaker_splits: dict[str, set[str]] = defaultdict(set)
    counts = Counter()

    for row in rows:
        line = row["_line"]
        missing = sorted(REQUIRED_FIELDS - set(row))
        if missing:
            errors.append(f"Line {line}: missing required fields: {', '.join(missing)}.")
            continue
        if row["id"] in ids:
            errors.append(f"Line {line}: duplicate id '{row['id']}'.")
        ids.add(row["id"])
        if row["recording_id"] in recordings:
            errors.append(f"Line {line}: recording_id is duplicated across rows.")
        recordings.add(row["recording_id"])
        if row["split"] not in ALLOWED_SPLITS:
            errors.append(f"Line {line}: split must be one of {sorted(ALLOWED_SPLITS)}.")
        if row["risk_tier"] not in ALLOWED_TIERS:
            errors.append(f"Line {line}: risk_tier must be one of {sorted(ALLOWED_TIERS)}.")
        if row["viewer_page"] != "xray3d":
            errors.append(f"Line {line}: voice assistant is scoped to viewer_page='xray3d'.")
        if not isinstance(row["expected_params"], dict):
            errors.append(f"Line {line}: expected_params must be an object.")
        if not row["deidentified"]:
            errors.append(f"Line {line}: deidentified must be true.")
        if not str(row["consent_version"]).strip():
            errors.append(f"Line {line}: consent_version is required.")
        if row["risk_tier"] in {"T1", "T2"} and not row["human_reviewed"]:
            errors.append(f"Line {line}: T1/T2 command requires clinician human_reviewed=true.")
        digest = str(row["audio_sha256"])
        if not re.fullmatch(r"[a-fA-F0-9]{64}", digest):
            errors.append(f"Line {line}: audio_sha256 must be a SHA-256 hex digest.")
        transcript = str(row["transcript"]).strip()
        if not transcript:
            errors.append(f"Line {line}: transcript cannot be empty.")
        for pattern in PHI_PATTERNS:
            if pattern.search(transcript):
                errors.append(f"Line {line}: transcript has potential PHI; redact and obtain human privacy review.")
                break
        speaker_splits[str(row["speaker_id"])].add(str(row["split"]))
        counts[f"split:{row['split']}"] += 1
        counts[f"tier:{row['risk_tier']}"] += 1
        counts[f"action:{row['expected_action']}"] += 1

    for speaker, splits in speaker_splits.items():
        if len(splits) > 1:
            errors.append(f"Speaker '{speaker}' appears in multiple splits ({', '.join(sorted(splits))}); this leaks speaker identity.")

    summary = {
        "rows": len(rows),
        "splits": {key.removeprefix("split:"): value for key, value in counts.items() if key.startswith("split:")},
        "tiers": {key.removeprefix("tier:"): value for key, value in counts.items() if key.startswith("tier:")},
        "unique_actions": len([key for key in counts if key.startswith("action:")]),
        "valid": not errors,
    }
    return errors, summary


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="JSONL manifest; audio itself is never read or uploaded.")
    args = parser.parse_args()
    try:
        rows = load_rows(args.manifest)
        errors, summary = validate(rows)
    except (OSError, ValueError) as exc:
        print(f"Dataset validation failed: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(summary, indent=2))
    if errors:
        print("\nErrors:", file=sys.stderr)
        print("\n".join(f"- {item}" for item in errors), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
