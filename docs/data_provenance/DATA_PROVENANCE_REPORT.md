# Data Provenance Report

All initial datasets in OrthoIntelligence AI are synthetic demonstration datasets generated deterministically in-repo so no private patient radiographs or unlicensed medical images are stored in source control.

| Dataset ID | Module | Source / Owner | Licence | Split Strategy | Known Limitations |
|------------|--------|----------------|---------|----------------|-------------------|
| `SYNTH-KNEE-RAD-v1` | Reconstruction | Wikimedia Commons (Mikael Häggström, M.D., AP & Lateral normal knee X-rays) + OrthoIntelligence Lab | CC0 1.0 Public Domain | Patient-level 70/15/15 | De-identified reference radiographs; no paired CT ground truth |
| `KNEE-ANAT-REF-v1` | Anatomy | OrthoIntelligence Synthetic Lab | Research Internal | Patient-level 70/15/15 | Derived from parametric template |
| `VERIFIED-IMPLANT-CAT-v2` | Implant | Reference Catalogue Archive | Documented Spec Ref | Catalogue Versioned | Must verify against current manufacturer IFU |
| `SYNTH-GAIT-POSE-v1` | Movement | OrthoIntelligence Camera Lab | Research Internal | Subject-level 70/15/15 | Controlled side-view flexion only |
| `SYNTH-RECOVERY-COHORT-v1` | Recovery | OrthoIntelligence Sandbox | Synthetic Demo Only | Subject-level 70/15/15 | Synthetic curves; not clinical patient outcomes |
