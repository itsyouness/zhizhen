"""Locked Pydantic v2 API schemas for 职真 (ZhiZhen) Dual-Portal Architecture."""

from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator


SupportedLang = Literal["zh", "en"]
SessionStatus = Literal[
    "audited",
    "curating_samples",
    "published",
    "reading",
    "answering",
    "in_progress",  # legacy alias kept for backwards compatibility
    "completed",
]
TaskFormat = Literal["multi_select", "structured_qa", "code_edit", "job_simulation"]
AttachmentKind = Literal["image", "pdf", "document", "data", "archive", "other"]
SelectionMode = Literal["single", "multiple"]
AssessmentPhase = Literal["reading", "answering"]
IntegrityRiskLevel = Literal["clean", "suspicious", "high_risk"]
TelemetryEventType = Literal[
    "tab_hidden",
    "tab_returned",
    "window_blur",
    "copy_attempt",
    "paste_attempt",
    "cut_attempt",
    "context_menu",
    "devtools_shortcut",
    "abnormal_text_burst",
    "screenshot_attempt",
    "window_shrunk_splitscreen",
    "screen_share_attempt",
    "fullscreen_exited",
    "camera_disconnected",
    "sample_switched",
]

# Telemetry events surfaced back to the job seeker as their own visible alert log
CANDIDATE_VISIBLE_EVENT_TYPES: frozenset[str] = frozenset(
    {
        "tab_hidden",
        "window_blur",
        "copy_attempt",
        "paste_attempt",
        "cut_attempt",
        "context_menu",
        "devtools_shortcut",
        "abnormal_text_burst",
        "screenshot_attempt",
        "window_shrunk_splitscreen",
        "screen_share_attempt",
        "fullscreen_exited",
        "camera_disconnected",
    }
)

MIN_WORK_SAMPLES = 1
MAX_WORK_SAMPLES = 3


def _coerce_str_list(value: Any) -> list[str]:
    if isinstance(value, list):
        cleaned = [str(item).strip() for item in value if str(item).strip()]
        return cleaned
    if isinstance(value, str):
        lines = [line.strip() for line in value.splitlines() if line.strip()]
        return lines
    return []


# ============================================================================
# Frozen V1 Schemas (DO NOT BREAK FIELD NAMES OR TYPES)
# ============================================================================


class HealthResponse(BaseModel):
    status: str = "ok"
    deepseek_configured: bool
    vpn_required: bool = False


class DemoPresetResponse(BaseModel):
    candidate_name: str
    target_role: str
    job_description: str
    resume_text: str


class ClaimItem(BaseModel):
    id: str
    category: Literal["experience", "skills", "metrics", "education"]
    claim_summary: str
    verbatim_quote: str
    status: Literal["verified", "needs_probing", "high_risk"]
    reasoning: str
    interview_question: str


class MicroTask(BaseModel):
    task_id: str
    title: str
    scenario: str
    instructions: list[str]
    starter_content: str
    time_limit_seconds: int = Field(default=300, ge=60, le=1800)
    evaluation_rubric: list[str]


class AuditResponse(BaseModel):
    session_id: str
    candidate_name: str
    target_role: str
    authenticity_score: int = Field(ge=0, le=100)
    executive_summary: str
    claims: list[ClaimItem]
    micro_task: MicroTask
    extracted_resume_text: str = ""


class TaskEvaluationRequest(BaseModel):
    session_id: str
    candidate_name: str = "候选人"
    target_role: str = ""
    micro_task: MicroTask
    candidate_submission: str
    time_spent_seconds: int = Field(default=0, ge=0)
    audit_authenticity_score: Optional[int] = Field(default=None, ge=0, le=100)
    claims: Optional[list[ClaimItem]] = None
    lang: SupportedLang = "zh"


class RubricScoreItem(BaseModel):
    criterion: str
    score: int = Field(ge=0, le=100)
    comment: str


class TaskEvaluationResponse(BaseModel):
    session_id: str
    task_id: str
    task_score: int = Field(ge=0, le=100)
    combined_trust_score: int = Field(ge=0, le=100)
    recommendation: Literal["strong_hire", "proceed_with_caution", "reject"]
    recommendation_label: str
    strengths: list[str]
    gaps_and_red_flags: list[str]
    rubric_breakdown: list[RubricScoreItem]
    hiring_manager_verdict: str
    follow_up_questions: list[str]


# ============================================================================
# Adaptive <=5-Minute Work Sample Formats & Anti-Cheat Telemetry Schemas
# ============================================================================


class WorkSampleOption(BaseModel):
    id: str
    label: str


class WorkSampleQuestion(BaseModel):
    id: str
    prompt: str
    selection_mode: Optional[SelectionMode] = None
    options: list[WorkSampleOption] = Field(default_factory=list)
    placeholder: Optional[str] = None
    include_rationale: bool = False


class WorkSampleLocaleContent(BaseModel):
    topic_tag: str = ""
    title: str
    summary: str = ""
    scenario: str
    instructions: list[str] = Field(default_factory=list)
    questions: list[WorkSampleQuestion] = Field(default_factory=list)
    starter_code: str = ""
    # job_simulation: optional compact inbox message / KPI mini-table / draft snippet to react to
    artifact_context: str = ""
    # job_simulation: placeholder hint for the single focused written deliverable
    response_placeholder: str = ""

    @field_validator("instructions", mode="before")
    @classmethod
    def validate_instructions(cls, value: Any) -> list[str]:
        return _coerce_str_list(value)

    @field_validator("artifact_context", "response_placeholder", mode="before")
    @classmethod
    def validate_optional_text(cls, value: Any) -> str:
        return "" if value is None else str(value)


class WorkSampleAttachment(BaseModel):
    attachment_id: str
    filename: str
    stored_filename: str = ""
    mime_type: str = "application/octet-stream"
    size_bytes: int = Field(default=0, ge=0)
    kind: AttachmentKind = "other"
    uploaded_at: str = ""


class WorkSample(BaseModel):
    sample_id: str
    slot_index: Literal[0, 1, 2]
    task_format: TaskFormat = "structured_qa"
    source: Literal["ai", "custom"] = "ai"
    accepted: bool = False
    zh: WorkSampleLocaleContent
    en: WorkSampleLocaleContent
    attachments: list[WorkSampleAttachment] = Field(default_factory=list)
    evaluation_criteria: list[str] = Field(default_factory=list)
    correct_option_ids: dict[str, list[str]] = Field(default_factory=dict)
    grading_notes: str = ""
    reading_limit_sec: int = 120
    time_limit_sec: int = Field(default=300, ge=60, le=1800)

    @field_validator("evaluation_criteria", mode="before")
    @classmethod
    def validate_criteria(cls, value: Any) -> list[str]:
        return _coerce_str_list(value)


class CandidateWorkSample(BaseModel):
    """Sanitized work sample for Candidate Portal — strips evaluation_criteria, correct_option_ids, grading_notes."""

    sample_id: str
    slot_index: Literal[0, 1, 2]
    task_format: TaskFormat = "structured_qa"
    zh: WorkSampleLocaleContent
    en: WorkSampleLocaleContent
    attachments: list[WorkSampleAttachment] = Field(default_factory=list)
    reading_limit_sec: int = 120
    time_limit_sec: int = 300


class IntegrityTelemetryRequest(BaseModel):
    event_type: TelemetryEventType
    phase: AssessmentPhase
    sample_slot: Literal[0, 1, 2]
    client_ts_ms: int = Field(ge=0)
    duration_away_ms: Optional[int] = Field(default=None, ge=0)
    char_count: Optional[int] = Field(default=None, ge=0)
    detail: Optional[str] = None


class IntegrityEvent(BaseModel):
    event_id: str
    event_type: TelemetryEventType
    phase: AssessmentPhase
    sample_slot: Literal[0, 1, 2]
    client_ts_ms: int
    server_ts_ms: int
    duration_away_ms: Optional[int] = None
    char_count: Optional[int] = None
    detail: Optional[str] = None


class PhaseEventCounts(BaseModel):
    tab_switch_count: int = 0
    window_blur_count: int = 0
    total_away_sec: float = 0.0
    copy_attempt_count: int = 0
    paste_attempt_count: int = 0
    cut_attempt_count: int = 0
    context_menu_count: int = 0
    devtools_shortcut_count: int = 0
    abnormal_text_burst_count: int = 0
    screenshot_attempt_count: int = 0
    split_screen_count: int = 0
    screen_share_attempt_count: int = 0
    fullscreen_exit_count: int = 0
    camera_disconnect_count: int = 0
    samples_switched_count: int = 0


class IntegritySummary(BaseModel):
    integrity_risk: IntegrityRiskLevel = "clean"
    tab_switch_count: int = 0
    window_blur_count: int = 0
    total_away_sec: float = 0.0
    copy_attempt_count: int = 0
    paste_attempt_count: int = 0
    cut_attempt_count: int = 0
    context_menu_count: int = 0
    devtools_shortcut_count: int = 0
    abnormal_text_burst_count: int = 0
    screenshot_attempt_count: int = 0
    split_screen_count: int = 0
    screen_share_attempt_count: int = 0
    fullscreen_exit_count: int = 0
    camera_disconnect_count: int = 0
    samples_switched_count: int = 0
    reading_phase_events: PhaseEventCounts = Field(default_factory=PhaseEventCounts)
    answering_phase_events: PhaseEventCounts = Field(default_factory=PhaseEventCounts)
    events: list[IntegrityEvent] = Field(default_factory=list)


class RecordingMetadata(BaseModel):
    available: bool = False
    filename: str = ""
    mime_type: str = ""
    size_bytes: int = 0
    duration_sec: int = 0
    uploaded_at: str = ""


class CandidateTelemetry(BaseModel):
    tab_switch_count: int = Field(default=0, ge=0)
    paste_count: int = Field(default=0, ge=0)
    pasted_char_total: int = Field(default=0, ge=0)


class SessionRecord(BaseModel):
    session_id: str
    candidate_name: str
    target_role: str
    job_description: str = ""
    resume_text: str = ""
    lang: SupportedLang = "zh"
    status: SessionStatus = "audited"
    overall_risk_score: int = Field(default=45, ge=0, le=100)
    audit_result: AuditResponse
    work_samples: list[WorkSample] = Field(default_factory=list)
    # Ordered snapshot (length N, 1 <= N <= 3) locked at publish time and served to the candidate
    published_samples: list[WorkSample] = Field(default_factory=list)
    total_samples: int = Field(default=3, ge=1, le=3)
    max_selection_trials: int = 3
    trials_used: int = 0
    active_slot_index: int = 0
    selected_sample_id: Optional[str] = None
    phase: Optional[AssessmentPhase] = None
    phase_started_at: Optional[int] = None  # UTC epoch milliseconds
    started_at: Optional[str] = None
    submitted_at: Optional[str] = None
    reading_limit_sec: int = 120
    time_limit_sec: int = 300
    candidate_answer: Optional[str] = None
    structured_answer: Optional[dict[str, Any]] = None
    elapsed_sec: Optional[int] = None
    telemetry: Optional[CandidateTelemetry] = None
    integrity_events: list[IntegrityEvent] = Field(default_factory=list)
    integrity_summary: Optional[IntegritySummary] = None
    recording: Optional[RecordingMetadata] = None
    evaluation_result: Optional[TaskEvaluationResponse] = None
    created_at: str
    updated_at: str


class SessionSummary(BaseModel):
    session_id: str
    candidate_name: str
    target_role: str
    status: SessionStatus
    overall_risk_score: int = Field(ge=0, le=100)
    authenticity_score: int = Field(ge=0, le=100)
    combined_trust_score: Optional[int] = Field(default=None, ge=0, le=100)
    recommendation: Optional[Literal["strong_hire", "proceed_with_caution", "reject"]] = None
    integrity_risk: Optional[IntegrityRiskLevel] = None
    created_at: str
    updated_at: str


class CreateSessionRequest(BaseModel):
    candidate_name: str = ""
    target_role: str = ""
    job_description: str = ""
    resume_text: str = ""
    audit_result: AuditResponse
    lang: SupportedLang = "zh"


class CreateSessionResponse(BaseModel):
    session_id: str
    session: SessionRecord


class GenerateWorkSamplesRequest(BaseModel):
    slot_index: Optional[Literal[0, 1, 2]] = None
    slot_indices: Optional[list[Literal[0, 1, 2]]] = None
    task_format: Optional[TaskFormat] = None
    lang: Optional[SupportedLang] = None
    # Number of AI work samples to (re)generate at once when slot_index is omitted (1-3, default 3)
    count: Optional[int] = Field(default=None, ge=1, le=3)
    # When True, keep existing work samples (e.g. recruiter-authored custom tasks) and AI-generate into empty slots
    preserve_existing: bool = False
    # Optional recruiter instruction: describe the work sample to generate
    # (topic, scenario, skills, difficulty). AI follows it as primary direction.
    custom_prompt: Optional[str] = Field(default=None, max_length=2000)


class GenerateWorkSamplesResponse(BaseModel):
    session_id: str
    status: SessionStatus
    work_samples: list[WorkSample]


class UpdateWorkSampleRequest(BaseModel):
    accepted: Optional[bool] = None
    source: Optional[Literal["ai", "custom"]] = None
    task_format: Optional[TaskFormat] = None
    zh: Optional[WorkSampleLocaleContent] = None
    en: Optional[WorkSampleLocaleContent] = None
    attachments: Optional[list[WorkSampleAttachment]] = None
    evaluation_criteria: Optional[list[str]] = None
    correct_option_ids: Optional[dict[str, list[str]]] = None
    grading_notes: Optional[str] = None
    time_limit_sec: Optional[int] = Field(default=None, ge=60, le=1800)
    title: Optional[str] = None
    summary: Optional[str] = None
    scenario: Optional[str] = None
    instructions: Optional[list[str]] = None
    starter_code: Optional[str] = None
    artifact_context: Optional[str] = None
    response_placeholder: Optional[str] = None

    @field_validator("evaluation_criteria", mode="before")
    @classmethod
    def validate_optional_criteria(cls, value: Any) -> Optional[list[str]]:
        if value is None:
            return None
        return _coerce_str_list(value)

    @field_validator("instructions", mode="before")
    @classmethod
    def validate_optional_instructions(cls, value: Any) -> Optional[list[str]]:
        if value is None:
            return None
        return _coerce_str_list(value)


class UpdateWorkSampleResponse(BaseModel):
    session_id: str
    status: SessionStatus
    work_sample: WorkSample
    work_samples: list[WorkSample]


class DeleteWorkSampleResponse(BaseModel):
    session_id: str
    status: SessionStatus
    work_samples: list[WorkSample]


class PublishSessionResponse(BaseModel):
    session_id: str
    candidate_url: str
    status: Literal["published"] = "published"
    total_samples: int = 3


class CandidateLobbySessionResponse(BaseModel):
    """Returned when status === 'published' — ZERO work sample content leaked."""

    session_id: str
    status: Literal["published"] = "published"
    candidate_name: str
    target_role: str
    total_samples: int = 3
    reading_limit_sec: int = 120
    answer_limit_sec: int = 300


class CandidateAlert(BaseModel):
    """Sanitized, candidate-visible record of the job seeker's own logged proctoring events (no risk scoring)."""

    event_type: TelemetryEventType
    phase: AssessmentPhase
    sample_slot: Literal[0, 1, 2] = 0
    timestamp_ms: int
    duration_away_sec: Optional[float] = None


class CandidateActiveSessionResponse(BaseModel):
    """Returned when status === 'reading' or 'answering' — ONLY the currently active work sample."""

    session_id: str
    status: Literal["reading", "answering"]
    candidate_name: str
    target_role: str
    active_slot_index: Literal[0, 1, 2]
    total_samples: int = 3
    trials_used: int
    switches_remaining: int
    phase: AssessmentPhase
    phase_started_at: int
    phase_remaining_sec: int
    reading_limit_sec: int = 120
    answer_limit_sec: int = 300
    work_sample: CandidateWorkSample
    candidate_alerts: list[CandidateAlert] = Field(default_factory=list)


class CandidateCompletedSessionResponse(BaseModel):
    """Strict locked receipt response when status === 'completed'."""

    session_id: str
    status: Literal["completed"] = "completed"
    target_role: str


class CandidateTelemetryAck(BaseModel):
    recorded: Literal[True] = True
    total_events: int


class CandidateSubmitRequest(BaseModel):
    task_format: Optional[TaskFormat] = None
    candidate_answer: str = ""
    structured_answer: Optional[dict[str, Any]] = None
    elapsed_sec: int = Field(default=0, ge=0)
    lang: SupportedLang = "zh"
    telemetry: Optional[CandidateTelemetry] = None


class CandidateSubmitResponse(BaseModel):
    submitted: Literal[True] = True


class CandidateRecordingUploadResponse(BaseModel):
    uploaded: Literal[True] = True


class DeleteAttachmentResponse(BaseModel):
    deleted: Literal[True] = True
    attachment_id: str
