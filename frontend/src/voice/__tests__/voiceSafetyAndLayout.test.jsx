import React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ACTION_SPECS, generateHelpCatalog, generateLLMTools } from "../actions";
import {
  formatNumericReadback,
  hasSafetyNegation,
  resolveProcessingBadge,
  validatePlan,
} from "../providers";
import { interpretNaturalUtterance } from "../OrthoVoice";
import ImplantSizing from "../../pages/ImplantSizing";
import ReportModal from "../../components/ReportModal";
import { api } from "../../services/api";

const BASE_UI_STATE = {
  currentPage: "xray3d",
  openDockTab: "measurements",
  openReviewTab: "suggestions",
  selectedLandmarkCode: "MFC",
  reviewFirstActive: false,
  aiRevealed: true,
  userRole: "doctor",
  isSynthetic: true,
  calibrationPointCount: 0,
  calibrationConfirmed: false,
  activeOverlays: [],
  resultVersion: 2,
};

describe("Phase 8 Voice Safety Tiers, Review-First Gating & Privacy", () => {
  it("generates Help Catalog and LLM Tools from the exact same single registry", () => {
    const help = generateHelpCatalog();
    const tools = generateLLMTools();
    const flatHelpIds = Object.values(help).flatMap((arr) => arr.map((x) => x.id));
    expect(tools.length).toBe(ACTION_SPECS.length);
    expect(flatHelpIds.length).toBe(ACTION_SPECS.length);
    expect(new Set(tools.map((t) => t.id))).toEqual(new Set(ACTION_SPECS.map((s) => s.id)));
  });

  it("blocks AI baseline, suggestions, and top implant match when Review-First is active and unrevealed", () => {
    const res = validatePlan(
      [{ action: "read_ai_insights", params: { target: "suggestions" } }],
      { ...BASE_UI_STATE, reviewFirstActive: true, aiRevealed: false },
      "read suggestions"
    );
    expect(res.valid).toBe(false);
    expect(res.status).toBe("blocked_review_first");
  });

  it("catches safety negations before mutating T1 or sign-off T2 actions", () => {
    expect(hasSafetyNegation("do not mark case reviewed")).toBe(true);
    const res = validatePlan(
      [{ action: "mark_case_reviewed", params: {} }],
      BASE_UI_STATE,
      "do not mark case reviewed"
    );
    expect(res.valid).toBe(false);
    expect(res.status).toBe("negation_clarification");
  });

  it("never allows chaining a T2 action or self-confirming by the planner", () => {
    const chained = validatePlan(
      [
        { action: "set_camera_preset", params: { preset: "ap" } },
        { action: "reveal_ai", params: {}, confirmed: true },
      ],
      BASE_UI_STATE,
      "show ap view and reveal ai"
    );
    expect(chained.valid).toBe(false);
    expect(chained.status).toBe("rejected_chaining");

    const singleT2 = validatePlan(
      [{ action: "mark_case_reviewed", params: {}, confirmed: true }],
      BASE_UI_STATE,
      "mark case reviewed"
    );
    expect(singleT2.valid).toBe(true);
    expect(singleT2.status).toBe("confirmation_required");
    expect(singleT2.tier).toBe("T2");
  });

  it("blocks cloud voice processing on non-synthetic clinical data", () => {
    const realData = resolveProcessingBadge("browser_local", "gemini", false);
    expect(realData.cloudBlocked).toBe(true);
    expect(realData.mode).toBe("on-device");

    const synthData = resolveProcessingBadge("browser_local", "gemini", true);
    expect(synthData.cloudBlocked).toBe(false);
    expect(synthData.mode).toBe("cloud");
  });

  it("parses pointerless landmark nudges, dock tabs, calibration crosshair & numeric zoom", () => {
    expect(interpretNaturalUtterance("enter focus mode").steps[0]).toEqual({
      name: "toggle_focus_mode",
      params: { enabled: true },
    });
    expect(interpretNaturalUtterance("show landmarks tab").steps[0]).toEqual({
      name: "switch_dock_tab",
      params: { tab: "landmarks" },
    });
    expect(interpretNaturalUtterance("nudge MFC Z minus 0.5 mm").steps[0]).toEqual({
      name: "nudge_landmark",
      params: { code: "MFC", axis: "z", delta_mm: -0.5 },
    });
    expect(interpretNaturalUtterance("move crosshair left 15 pixels").steps[0]).toEqual({
      name: "move_calibration_crosshair",
      params: { direction: "left", pixels: 15 },
    });
    expect(interpretNaturalUtterance("set AP zoom 1.5").steps[0]).toEqual({
      name: "control_radiograph",
      params: { view: "AP", zoom_level: 1.5 },
    });
    expect(formatNumericReadback("nudge_landmark", { code: "MFC", axis: "z", delta_mm: -0.5 })).toEqual({
      label: "Landmark MFC Z",
      valueText: "-0.5 mm",
    });
  });

  it("renders matching Result version in ImplantSizing and ReportModal for cross-page consistency", async () => {
    const spyMatch = vi.spyOn(api, "matchImplants").mockResolvedValue({
      subject_id: 1,
      subject_code: "Subject #0142",
      knee_side: "Left Knee",
      subject_status: "Ready for review",
      is_locked: false,
      result_version: 3,
      reconstruction_updated_at: "2026-12-18T10:30:00Z",
      anatomy: { femur_depth: 68.2, femur_width: 74.8, tibia_width: 73.5 },
      candidates: [],
    });
    vi.spyOn(api, "getImplantCatalogue").mockResolvedValue({ manufacturers: [], component_types: [] });
    vi.spyOn(api, "getImplantHistory").mockResolvedValue([]);

    render(<ImplantSizing subjectId={1} onRefreshSubjects={() => {}} />);
    const verEl = await screen.findByTestId("implants-result-version");
    expect(verEl.textContent).toBe("Result v3");

    render(
      <ReportModal
        report={{
          subject: { subject_code: "Subject #0142", knee_side: "Left Knee", status: "Ready for review" },
          generated_at: "2026-12-18T10:35:00Z",
          study_details: {},
          reconstruction: {
            model_id: "OI-RECON-001",
            model_version: "1.0.0-ssm-reg",
            result_version: 3,
            measurements: [],
          },
          top_implant_candidates: [],
        }}
        onClose={() => {}}
      />
    );
    expect(screen.getAllByText(/Result v3/i).length).toBeGreaterThanOrEqual(2);
    spyMatch.mockRestore();
  });
});
