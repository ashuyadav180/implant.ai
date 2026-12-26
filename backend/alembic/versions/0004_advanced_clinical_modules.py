"""advanced_clinical_modules

Revision ID: 0004
Revises: 0003
Create Date: 2026-12-24 11:45:00
"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa


revision: str = "0004"
down_revision: Union[str, None] = "0003"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "osteoarthritis_assessments",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("study_id", sa.Integer(), sa.ForeignKey("imaging_studies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("subject_id", sa.Integer(), sa.ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kl_grade_estimate", sa.Integer(), nullable=True, server_default="2"),
        sa.Column("medial_jsw_mm", sa.Float(), nullable=True, server_default="3.4"),
        sa.Column("lateral_jsw_mm", sa.Float(), nullable=True, server_default="4.6"),
        sa.Column("oarsi_subscores", sa.JSON(), nullable=True),
        sa.Column("alignment_16_params", sa.JSON(), nullable=True),
        sa.Column("view_classification", sa.JSON(), nullable=True),
        sa.Column("confidence", sa.Float(), nullable=True, server_default="0.72"),
        sa.Column("clinician_confirmed", sa.Boolean(), nullable=True, server_default="0"),
        sa.Column("confirmed_by", sa.String(length=255), nullable=True),
        sa.Column("model_version", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "surgeon_preferences",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("surgeon_name", sa.String(length=128), nullable=False),
        sa.Column("profile_name", sa.String(length=128), nullable=False),
        sa.Column("alignment_philosophy", sa.String(length=64), nullable=True),
        sa.Column("default_femoral_cut_mm", sa.Float(), nullable=True),
        sa.Column("default_tibial_cut_mm", sa.Float(), nullable=True),
        sa.Column("default_tibial_slope_deg", sa.Float(), nullable=True),
        sa.Column("default_femoral_rotation_deg", sa.Float(), nullable=True),
        sa.Column("target_gap_mm", sa.Float(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "surgical_plans",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("subject_id", sa.Integer(), sa.ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("reconstruction_id", sa.Integer(), sa.ForeignKey("reconstructions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("plan_label", sa.String(length=128), nullable=True),
        sa.Column("alignment_philosophy", sa.String(length=64), nullable=True),
        sa.Column("plan_version", sa.Integer(), nullable=True, server_default="1"),
        sa.Column("parameters", sa.JSON(), nullable=True),
        sa.Column("gap_simulation", sa.JSON(), nullable=True),
        sa.Column("predicted_postop_hka_deg", sa.Float(), nullable=True),
        sa.Column("reviewer_status", sa.String(length=64), nullable=True),
        sa.Column("approved_by", sa.String(length=255), nullable=True),
        sa.Column("reviewer_notes", sa.Text(), nullable=True),
        sa.Column("model_version", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "followup_visits",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("subject_id", sa.Integer(), sa.ForeignKey("research_subjects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("visit_label", sa.String(length=64), nullable=False),
        sa.Column("postop_week", sa.Integer(), nullable=True),
        sa.Column("alpha_deg", sa.Float(), nullable=True),
        sa.Column("beta_deg", sa.Float(), nullable=True),
        sa.Column("gamma_deg", sa.Float(), nullable=True),
        sa.Column("delta_deg", sa.Float(), nullable=True),
        sa.Column("migration_mm", sa.Float(), nullable=True),
        sa.Column("poly_jsw_mm", sa.Float(), nullable=True),
        sa.Column("rom_deg", sa.Float(), nullable=True),
        sa.Column("koos_score", sa.Float(), nullable=True),
        sa.Column("oks_score", sa.Float(), nullable=True),
        sa.Column("clinician_notes", sa.Text(), nullable=True),
        sa.Column("recorded_by", sa.String(length=255), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_table(
        "registration_simulations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("reconstruction_id", sa.Integer(), sa.ForeignKey("reconstructions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("method", sa.String(length=128), nullable=True),
        sa.Column("noise_mm", sa.Float(), nullable=True),
        sa.Column("fre_rmse_mm", sa.Float(), nullable=True),
        sa.Column("max_residual_mm", sa.Float(), nullable=True),
        sa.Column("transform_matrix", sa.JSON(), nullable=True),
        sa.Column("landmark_residuals", sa.JSON(), nullable=True),
        sa.Column("model_version", sa.String(length=64), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("registration_simulations")
    op.drop_table("followup_visits")
    op.drop_table("surgical_plans")
    op.drop_table("surgeon_preferences")
    op.drop_table("osteoarthritis_assessments")
