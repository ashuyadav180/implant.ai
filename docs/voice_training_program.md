# OrthoVoice Professional Training & Evaluation Program

## Status

OrthoVoice is a viewer-control assistant for the **3D Knee Anatomy & Planning Viewer only**. It is not a diagnostic, measurement, implant-selection, or surgical-planning model. The current project data are synthetic demonstration assets; they do not justify training or clinical-performance claims.

## Dataset admission requirements

No raw recording is committed to Git. Store de-identified source audio locally under `data/raw/voice/`, which is ignored by version control. Each audio item must have a JSONL manifest record using [`data/voice_training/manifest.template.jsonl`](../data/voice_training/manifest.template.jsonl).

Required controls:

- Recorded, documented consent that permits this specific research use.
- De-identification before annotation; no patient name, MRN, DOB, or free-text clinical details.
- Pseudonymous speaker and recording IDs only.
- Speaker-disjoint train, validation, and test splits.
- Independent clinician annotation for every T1/T2 command, including action, parameters, and safety tier.
- Coverage targets recorded per split: accent/dialect, microphone, background noise, speaking rate, and intended/unintended commands.
- Human review of all potential PHI flags. Automated matching is only a warning, never proof of de-identification.

Validate a candidate manifest before model work:

```powershell
python scripts/validate_voice_training_dataset.py data/raw/voice/manifest.jsonl
```

The validator rejects split leakage, incomplete consent metadata, non-de-identified records, malformed checksums, off-page commands, and unreviewed T1/T2 examples.

## Evaluation gate

Keep the current deterministic command corpus (`data/voice_eval_utterances.json`) as a regression set. Never add its utterances to a held-out clinical test split. Before promoting any ASR/NLU model, report separately for T0, T1, and T2:

- transcript word error rate and medical-term error rate;
- exact action accuracy;
- exact parameter accuracy (units, signs, and numeric values);
- false execution rate for background/non-command audio;
- false acceptance rate for negated T1/T2 commands;
- confirmation-gate recall for T1/T2 commands;
- p50/p90 end-of-speech-to-action latency.

Promotion requires clinician approval and a documented change-control review. A model must not be promoted merely because it improves average accuracy while degrading any high-risk safety metric.

## Deployment constraints

The application retains deterministic parameter validation, confirmation for high-risk actions, and no-audio-storage defaults. Hosted foundation models (Gemini/OpenAI) cannot be retrained by this repository; vendor fine-tuning, if considered, requires separate privacy review, data-processing approval, and evidence that cloud use is permitted for the subject data.
