# X-Ray & 3D Knee Page Layout, Workflow & Voice-First Specification

**Product Status:** Research prototype for clinician review only — NOT a medical device. All models are fitted or initialized on synthetic demonstration data.

---

## 1. Target Responsive Layout Architecture

| Breakpoint | Shell & Columns | Viewport & Dock Behavior |
|---|---|---|
| **≥ 1440px** (`1920×1080`, `1536×864`) | Collapsible left icon/rail sidebar (`64px` collapsed / `252px` expanded); 3-column workspace: Radiographs (**30%**) · 3D Knee Viewer (**45%**, `min-height: 60vh`) · Clinician Review Panel (**25%**, collapsible & sticky) | Full-width Bottom Dock below columns (`Measurements` \| `Landmarks` \| `Details`); Sticky bottom review action bar inside workspace; 3D canvas + radiographs visible above the fold at `1920×1080` without scrolling |
| **1025px – 1365px** (`1366×768` fallback stack) | Compact/collapsed sidebar; Graceful vertical stack: Radiographs → 3D Viewer (`min-height: 55vh`) → Clinician Review Panel → Bottom Dock | Sticky bottom action bar accessible throughout |
| **≤ 1024px** (Tablet `1024×768`) | Single-column tabbed workspace (`1. Radiographs` \| `2. 3D & Dock` \| `3. Clinician Review`) | Focus Mode available to maximize Radiographs + 3D side-by-side |

---

## 2. Chrome, Header, Workflow Stepper & Action Bar

1. **Sticky Header (`MainLayout.jsx`):**
   - Page title (`X-Ray & 3D Knee`), Subject selector dropdown, compact Research Prototype disclaimer chip, **ONE** lifecycle status chip (`Processing | Ready for review | Reviewed | Flagged` — removes duplicate `Ready for review / Processing: Complete`), unambiguous Voice status pill (`Voice: Off | Listening | Muted | Processing | Speaking | Error`), and Export Summary trigger.
   - Collapsible icon-only sidebar toggle on `X-Ray & 3D Knee`.
2. **Slim Clickable Workflow Stepper (`XRay3DKnee.jsx`):**
   - `1. Review images` → `2. Review landmarks` → `3. Check measurements` → `4. Mark reviewed`
   - Clicking any step highlights/scrolls to its corresponding section or switches the bottom dock tab; completion state gates `Mark reviewed & check implants`.
3. **Sticky Bottom Action Bar (Inside Workspace):**
   - Review/Amendment note input (required when flagging or amending locked cases), `Flag` button, and `Mark reviewed & check implants` button (disabled with explanatory tooltip until steps 1–3 are satisfied).

---

## 3. Consolidated Component Inventory & Responsibilities

| Component | Responsibility |
|---|---|
| `frontend/src/components/viewer/ViewerToolbar.jsx` | Compact overlay toolbar anchored inside the 3D canvas: Views segmented control (`AP \| Lat \| 3/4`), Layers popover (`Femur`, `Tibia`, `Patella`, `Fibula`, `Wireframe`, `Axes`, `X-Ray Planes`, `Section`, opacity sliders, shading, light/dark), Planning popover (`Landmarks`, `Labels`, `Uncertainty`, `Cut Planes`, `Clear Overlays`), Camera menu (`Default Cam`, `Save Cam`, `Restore Cam`, `Reset`), Export menu (`PNG`, `.STL`, `.OBJ`, `Meta JSON`, `QC Report`), Focus Mode toggle, Full Screen icon button. Every button exposes `aria-pressed`, icon, tooltip, keyboard focus ring, and stable `data-action-id`. |
| `frontend/src/components/KneeThreeViewer.jsx` & `ViewerOverlays.jsx` | `min-height: 60vh` Three.js WebGL canvas, dynamic multi-plane intersections, 2D calibration crosshair support, Standard RAS gizmo, single short `"Illustrative estimate"` footer line (FPS & triangle count moved strictly to Details tab). |
| `frontend/src/components/viewer/RadiographPanel.jsx` | `AP \| Lat \| Side-by-side` (default) compact frame, single compact toolbar + `More` menu (`Contrast+`, `Invert`, `Orig vs Adj`, `2D Landmarks`, `Seg Boxes`, `Sync Zoom`, `DICOM Meta`, `W/L`), per-image zoom controls, consolidated `"Quality passed with warnings"` expandable strip linked to uncertainty effect, and Calibration strip (`source`, `mm/px`, magnification notice, `Calibrate 2-pt`). |
| `frontend/src/components/viewer/ReliabilitySummaryCard.jsx` | Replaces repeated amber/red banners with **ONE** card: rating (`Low \| Moderate \| High (provisional rule: <id>) \| Not rated (thresholds not configured)`), ranked causes with observed values, and what each affects. |
| `frontend/src/components/viewer/MeasurementTools.jsx` | Grouped **Linear (mm)** and **Angular (degrees)** measurement cards (`1 decimal` precision, source chip `Mesh estimate \| Clinician-edited \| Verified`, info icon tooltip, click to toggle 2D/3D overlay), single section-level unconfigured notice (`"Uncertainty and reference ranges are not configured."`), `Result v<n> · <timestamp>` header synced with Implant Sizing & Export Summary. |
| `frontend/src/components/viewer/LandmarkTable.jsx` (in Dock) | Full-width table (zero horizontal scroll): `Landmark`, `AI Baseline X/Y/Z` (`Hidden (Review first)` until confirmed reveal), inline editable `Active X/Y/Z`, `Delta from AI (mm)`, `Confidence`, `Status (Unreviewed \| Reviewed \| Edited)`, row keyboard nav (`ArrowUp`/`ArrowDown`), plus side inspector with `±0.5 mm` nudge buttons, `Reset to AI baseline`, notes, code legend, `"X of 10 reviewed"` counter, Undo/Redo, and styled `OI-GEO-001` code chips. |
| `frontend/src/components/viewer/SuggestionsPanel.jsx` | Content-fit sticky Clinician Review Panel (`Suggestions \| Details \| Decision log`), explicit confirmation gate on `"I have reviewed the landmarks — reveal AI"`, J/K/A/D keyboard help popover, and `Details` showing model facts, FPS/triangles, and version `"What changed"` notes. |
| `frontend/src/voice/actions.ts` & `providers.ts` | Unified Voice-First Registry (single source of truth generating Help & LLM tools), T0/T1/T2 safety validator, review-first gating, number/negation readback, swappable ASR/LLM/TTS adapters (`BrowserLocalASR`, `faster-whisper` WS, `Moonshine/Parakeet` interface; Deterministic fast-path + `llama.cpp/Ollama` + optional synthetic-only Anthropic), and no-audio-stored audit logging. |
| `evaluation/voice_eval.py` & `data/voice_eval_utterances.json` | 200+ utterance evaluation suite & metric scripts (intent accuracy, numeric accuracy, domain WER, false activation, unconfirmed T2 count = 0 target, latency). |

---

## 4. Workflow & Safety State Machine

```text
Workflow Stepper: [1 Review Images] -> [2 Review Landmarks] -> [3 Check Measurements] -> [4 Mark Reviewed]
Case Status:      Processing -> Ready for review <-> Reviewed / Flagged
Review-First:     AI Masked (Hidden) --[Explicit Confirm]--> AI Revealed (Logged)
Voice Risk Tiers: T0 (Immediate View/Read) | T1 (Execute + Readback + 10s Undo) | T2 (Readback + Separate "Confirm")
```
