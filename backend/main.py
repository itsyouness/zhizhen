"""FastAPI entry point for 职真 (ZhiZhen) Dual-Portal Enterprise Recruitment Verification Backend."""

from __future__ import annotations

import json
import logging
import mimetypes
import os
from pathlib import Path as FilePath
import re
import secrets
import time
from typing import Optional, Union
import uuid

from fastapi import Body, FastAPI, File, Form, HTTPException, Path, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import ValidationError

from backend.config import CORS_ORIGINS, is_deepseek_configured
from backend.sample_data import get_demo_preset
from backend.schemas import (
    MAX_WORK_SAMPLES,
    MIN_WORK_SAMPLES,
    AttachmentKind,
    AuditResponse,
    CandidateActiveSessionResponse,
    CandidateCompletedSessionResponse,
    CandidateLobbySessionResponse,
    CandidateRecordingUploadResponse,
    CandidateSubmitRequest,
    CandidateSubmitResponse,
    CandidateTelemetryAck,
    CreateSessionRequest,
    CreateSessionResponse,
    DeleteAttachmentResponse,
    DeleteWorkSampleResponse,
    DemoPresetResponse,
    GenerateWorkSamplesRequest,
    GenerateWorkSamplesResponse,
    HealthResponse,
    IntegrityEvent,
    IntegrityTelemetryRequest,
    MicroTask,
    PublishSessionResponse,
    RecordingMetadata,
    SessionRecord,
    SessionSummary,
    SupportedLang,
    TaskEvaluationRequest,
    TaskEvaluationResponse,
    TaskFormat,
    UpdateWorkSampleRequest,
    UpdateWorkSampleResponse,
    WorkSample,
    WorkSampleAttachment,
    WorkSampleLocaleContent,
)
from backend.services.deepseek_service import (
    FALLBACK_CRITERIA_EN,
    FALLBACK_CRITERIA_ZH,
    _get_format_fallback,
    audit_resume,
    default_format_for_slot,
    evaluate_micro_task,
    format_and_score_structured_submission,
    generate_bilingual_work_samples,
    is_coding_jd,
)
from backend.services.pdf_parser import extract_text_from_upload
from backend.session_store import (
    compute_integrity_summary,
    get_candidate_samples,
    get_total_samples,
    sanitize_session_for_candidate,
    session_store,
    utc_now_iso,
    utc_now_ms,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

app = FastAPI(
    title="职真 (ZhiZhen) · 智联招聘双端角色隔离核验引擎",
    version="3.0.0",
    description="智联招聘企业赛道反简历注水审计、2+5分钟顺序微测评与防作弊行为审计后端 API",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS or ["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Frame-At", "X-Audio-Seq"],
)

# Railway mounts an initially empty volume at /app/backend/data, which hides
# the directories created in the image. Recreate them at startup so session,
# recording, and attachment writes never fail with FileNotFoundError.
session_store.file_path.parent.mkdir(parents=True, exist_ok=True)
session_store.recordings_dir.mkdir(parents=True, exist_ok=True)
session_store.attachments_dir.mkdir(parents=True, exist_ok=True)

# Legacy in-memory cache preserved for standalone /api/audit -> /api/evaluate-task callers
AUDIT_SESSIONS: dict[str, AuditResponse] = {}

# Phone-as-camera WebRTC signaling rooms (ephemeral, in-memory only).
# A candidate whose computer has no camera scans a QR code with their phone;
# the phone streams its camera to the assessment page over WebRTC. Only the
# offer/answer/ICE handshake passes through here -- never video. Rooms expire
# after one hour and require the random token embedded in the QR link.
PHONE_CAMERA_ROOMS: dict[str, dict] = {}
PHONE_CAMERA_ROOM_TTL_SEC = 3600


def _prune_phone_camera_rooms() -> None:
    now = time.time()
    expired = [
        room_id
        for room_id, room in PHONE_CAMERA_ROOMS.items()
        if now - room["created_at"] > PHONE_CAMERA_ROOM_TTL_SEC
    ]
    for room_id in expired:
        PHONE_CAMERA_ROOMS.pop(room_id, None)


def _require_phone_camera_room(room_id: str, token: str) -> dict:
    _prune_phone_camera_rooms()
    room = PHONE_CAMERA_ROOMS.get(room_id)
    if room is None or not token or not secrets.compare_digest(room["token"], token):
        raise HTTPException(status_code=404, detail="Phone camera link expired or invalid.")
    return room

LOCKED_STATUSES = ("published", "reading", "answering", "in_progress", "completed")

MAX_RECORDING_BYTES = 50 * 1024 * 1024  # 50 MB
ALLOWED_RECORDING_MIMES: dict[str, str] = {
    "video/webm": ".webm",
    "video/mp4": ".mp4",
}

MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024  # 15 MB per work-sample attachment
MAX_ATTACHMENTS_PER_SAMPLE = 8

# Allowlist: lowercase extension -> (default_mime_type, AttachmentKind)
ALLOWED_ATTACHMENT_EXTS: dict[str, tuple[str, AttachmentKind]] = {
    # Images
    ".png": ("image/png", "image"),
    ".jpg": ("image/jpeg", "image"),
    ".jpeg": ("image/jpeg", "image"),
    ".webp": ("image/webp", "image"),
    ".gif": ("image/gif", "image"),
    ".bmp": ("image/bmp", "image"),
    # PDF
    ".pdf": ("application/pdf", "pdf"),
    # Office & Text Documents
    ".doc": ("application/msword", "document"),
    ".docx": (
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "document",
    ),
    ".ppt": ("application/vnd.ms-powerpoint", "document"),
    ".pptx": (
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "document",
    ),
    ".xls": ("application/vnd.ms-excel", "document"),
    ".xlsx": (
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "document",
    ),
    ".rtf": ("application/rtf", "document"),
    ".odt": ("application/vnd.oasis.opendocument.text", "document"),
    ".ods": ("application/vnd.oasis.opendocument.spreadsheet", "document"),
    ".odp": ("application/vnd.oasis.opendocument.presentation", "document"),
    ".txt": ("text/plain", "document"),
    ".md": ("text/markdown", "document"),
    # Data & Code Files
    ".csv": ("text/csv", "data"),
    ".tsv": ("text/tab-separated-values", "data"),
    ".json": ("application/json", "data"),
    ".xml": ("application/xml", "data"),
    ".yaml": ("text/yaml", "data"),
    ".yml": ("text/yaml", "data"),
    ".sql": ("text/plain", "data"),
    ".py": ("text/plain", "data"),
    ".js": ("text/plain", "data"),
    ".ts": ("text/plain", "data"),
    ".tsx": ("text/plain", "data"),
    ".jsx": ("text/plain", "data"),
    ".html": ("text/plain", "data"),
    ".css": ("text/plain", "data"),
    ".log": ("text/plain", "data"),
    ".ini": ("text/plain", "data"),
    # Archives
    ".zip": ("application/zip", "archive"),
    ".tar": ("application/x-tar", "archive"),
    ".gz": ("application/gzip", "archive"),
}


def _normalize_lang(raw_lang: Optional[str]) -> SupportedLang:
    if raw_lang and raw_lang.strip().lower().startswith("en"):
        return "en"
    return "zh"


def _err(lang: SupportedLang, zh: str, en: str) -> str:
    return en if lang == "en" else zh


# ============================================================================
# Frozen V1 Endpoints (100% Contract-Compatible)
# ============================================================================


@app.get("/api/health", response_model=HealthResponse)
async def health_check() -> HealthResponse:
    return HealthResponse(
        status="ok",
        deepseek_configured=is_deepseek_configured(),
        vpn_required=False,
    )


@app.get("/api/demo-preset", response_model=DemoPresetResponse)
async def demo_preset(
    lang: str = Query(default="zh", description="Language code: zh or en"),
) -> DemoPresetResponse:
    return get_demo_preset(lang=_normalize_lang(lang))


@app.post("/api/audit", response_model=AuditResponse)
async def audit_candidate_resume(
    resume_file: Optional[UploadFile] = File(default=None),
    resume_text: Optional[str] = Form(default=None),
    job_description: str = Form(default=""),
    target_role: str = Form(default=""),
    lang: str = Form(default="zh"),
) -> AuditResponse:
    resolved_lang = _normalize_lang(lang)
    extracted_text = ""

    if resume_file is not None and (resume_file.filename or "").strip():
        extracted_text = await extract_text_from_upload(resume_file, lang=resolved_lang)
    elif resume_text and resume_text.strip():
        extracted_text = resume_text.strip()

    if not extracted_text:
        raise HTTPException(
            status_code=400,
            detail=_err(
                resolved_lang,
                "请上传简历文件（.pdf / .txt）或粘贴简历文本后再发起核验。",
                "Please upload a resume file (.pdf / .txt) or paste resume text before starting verification.",
            ),
        )

    result = await audit_resume(
        resume_text=extracted_text,
        job_description=job_description,
        target_role=target_role,
        lang=resolved_lang,
    )

    AUDIT_SESSIONS[result.session_id] = result
    return result


@app.post("/api/evaluate-task", response_model=TaskEvaluationResponse)
async def evaluate_candidate_task(payload: TaskEvaluationRequest) -> TaskEvaluationResponse:
    prior_session = AUDIT_SESSIONS.get(payload.session_id)
    stored_session = session_store.get_session(payload.session_id)

    baseline_score = (
        payload.audit_authenticity_score
        if payload.audit_authenticity_score is not None
        else (
            prior_session.authenticity_score
            if prior_session
            else (
                stored_session.audit_result.authenticity_score
                if stored_session
                else 55
            )
        )
    )
    prior_claims = payload.claims or (
        prior_session.claims
        if prior_session
        else (stored_session.audit_result.claims if stored_session else None)
    )

    return await evaluate_micro_task(
        req=payload,
        baseline_auth_score=baseline_score,
        prior_claims=prior_claims,
        lang=payload.lang,
    )


# ============================================================================
# Dual-Portal Recruiter Endpoints
# ============================================================================


def _require_session(session_id: str, lang: SupportedLang = "zh") -> SessionRecord:
    session = session_store.get_session(session_id)
    if session is None:
        raise HTTPException(
            status_code=404,
            detail=_err(
                lang,
                f"未找到对应的会话记录（{session_id}）。",
                f"Session not found ({session_id}).",
            ),
        )
    return session


@app.get("/api/sessions", response_model=list[SessionSummary])
async def list_recruiter_sessions() -> list[SessionSummary]:
    return session_store.list_summaries()


@app.post("/api/sessions", response_model=CreateSessionResponse)
async def create_recruiter_session(payload: CreateSessionRequest) -> CreateSessionResponse:
    record = session_store.create_session(payload)
    AUDIT_SESSIONS[record.session_id] = record.audit_result
    return CreateSessionResponse(session_id=record.session_id, session=record)


@app.get("/api/sessions/{session_id}/recruiter", response_model=SessionRecord)
async def get_recruiter_session(session_id: str) -> SessionRecord:
    session = _require_session(session_id)
    if session.integrity_events or session.status in ("reading", "answering", "in_progress", "completed"):
        fresh_summary = compute_integrity_summary(session.integrity_events)
        session = session.model_copy(update={"integrity_summary": fresh_summary})
    return session


@app.post(
    "/api/sessions/{session_id}/work-samples/generate",
    response_model=GenerateWorkSamplesResponse,
)
async def generate_session_work_samples(
    session_id: str,
    payload: Optional[GenerateWorkSamplesRequest] = Body(default=None),
) -> GenerateWorkSamplesResponse:
    session = _require_session(session_id)
    effective_lang = (payload.lang if payload and payload.lang else None) or session.lang

    if session.status in LOCKED_STATUSES:
        raise HTTPException(
            status_code=409,
            detail=_err(
                effective_lang,
                "测评题库已锁定发布，无法重新生成题目。",
                "Work samples are already published and locked; regeneration is disabled.",
            ),
        )

    slot_index = payload.slot_index if payload else None
    slot_indices = payload.slot_indices if payload else None
    task_format = payload.task_format if payload else None
    count = payload.count if payload else None
    preserve_existing = bool(payload.preserve_existing) if payload else False

    if slot_index is None and preserve_existing and not slot_indices:
        existing_slots = {ws.slot_index for ws in session.work_samples}
        open_slots = [s for s in (0, 1, 2) if s not in existing_slots]
        if not open_slots:
            raise HTTPException(
                status_code=400,
                detail=_err(
                    effective_lang,
                    "当前 3 个实战微测评题位均已配置，无法继续追加 AI 题目。请删除某个题位或直接重新生成单个题位。",
                    "All 3 work sample slots are already populated. Remove a slot or regenerate a single slot instead.",
                ),
            )

    updated_samples = await generate_bilingual_work_samples(
        session=session,
        slot_index=slot_index,
        task_format=task_format,
        lang=effective_lang,
        count=count,
        preserve_existing=preserve_existing,
        slot_indices=slot_indices,
        custom_prompt=(payload.custom_prompt if payload else None),
    )

    saved = session_store.save_session(
        session.model_copy(
            update={
                "work_samples": updated_samples,
                "status": "curating_samples",
            }
        )
    )
    return GenerateWorkSamplesResponse(
        session_id=saved.session_id,
        status=saved.status,
        work_samples=saved.work_samples,
    )


@app.put(
    "/api/sessions/{session_id}/work-samples/{slot_index}",
    response_model=UpdateWorkSampleResponse,
)
async def update_session_work_sample(
    session_id: str,
    payload: UpdateWorkSampleRequest,
    slot_index: int = Path(..., ge=0, le=2),
) -> UpdateWorkSampleResponse:
    session = _require_session(session_id)
    if session.status in LOCKED_STATUSES:
        raise HTTPException(
            status_code=409,
            detail=_err(
                session.lang,
                "测评题库已发布锁定，无法继续编辑或更改采纳状态。",
                "Work samples are already published and locked; editing is disabled.",
            ),
        )

    by_slot: dict[int, WorkSample] = {ws.slot_index: ws for ws in session.work_samples}
    existing = by_slot.get(slot_index)

    has_flat_content = any(
        val is not None
        for val in (
            payload.title,
            payload.summary,
            payload.scenario,
            payload.instructions,
            payload.starter_code,
            payload.artifact_context,
            payload.response_placeholder,
        )
    )
    has_content_edit = (
        payload.zh is not None
        or payload.en is not None
        or payload.attachments is not None
        or payload.evaluation_criteria is not None
        or payload.correct_option_ids is not None
        or payload.grading_notes is not None
        or payload.task_format is not None
        or has_flat_content
    )

    if existing is None and not has_content_edit:
        raise HTTPException(
            status_code=400,
            detail=_err(
                session.lang,
                f"第 {slot_index + 1} 个题位尚未生成题目，请先使用 AI 生成或填写自定义题目内容。",
                f"Slot {slot_index + 1} does not exist yet. Generate with AI or provide custom work sample content first.",
            ),
        )

    coding_role = is_coding_jd(session.target_role, session.job_description)
    resolved_format: TaskFormat = (
        payload.task_format
        or (existing.task_format if existing else None)
        or default_format_for_slot(slot_index, coding_role)  # type: ignore[arg-type]
    )

    fb_bundle = _get_format_fallback(resolved_format, coding_role)
    fb_zh = fb_bundle["zh"]
    fb_en = fb_bundle["en"]

    base_zh = (
        existing.zh
        if existing
        else WorkSampleLocaleContent.model_validate(fb_zh)
    )
    base_en = (
        existing.en
        if existing
        else WorkSampleLocaleContent.model_validate(fb_en)
    )

    next_zh = payload.zh or base_zh
    next_en = payload.en or base_en

    if has_flat_content:
        topic_val = (payload.summary if payload.summary is not None else next_zh.topic_tag or next_zh.summary).strip()
        flat_built = WorkSampleLocaleContent(
            topic_tag=topic_val,
            title=(payload.title if payload.title is not None else next_zh.title).strip() or base_zh.title,
            summary=topic_val,
            scenario=(payload.scenario if payload.scenario is not None else next_zh.scenario).strip() or base_zh.scenario,
            instructions=(
                payload.instructions
                if payload.instructions is not None
                else next_zh.instructions
            )
            or base_zh.instructions,
            questions=next_zh.questions,
            starter_code=(
                payload.starter_code
                if payload.starter_code is not None
                else next_zh.starter_code
            ),
            artifact_context=(
                payload.artifact_context
                if payload.artifact_context is not None
                else next_zh.artifact_context
            ),
            response_placeholder=(
                payload.response_placeholder
                if payload.response_placeholder is not None
                else next_zh.response_placeholder
            ),
        )
        if payload.zh is None:
            next_zh = flat_built
        if payload.en is None:
            next_en = flat_built
    elif existing is None:
        if payload.zh is not None and payload.en is None:
            next_en = payload.zh.model_copy()
        elif payload.en is not None and payload.zh is None:
            next_zh = payload.en.model_copy()

    # Keep topic_tag and summary in sync
    if next_zh.topic_tag and not next_zh.summary:
        next_zh = next_zh.model_copy(update={"summary": next_zh.topic_tag})
    elif next_zh.summary and not next_zh.topic_tag:
        next_zh = next_zh.model_copy(update={"topic_tag": next_zh.summary})

    if next_en.topic_tag and not next_en.summary:
        next_en = next_en.model_copy(update={"summary": next_en.topic_tag})
    elif next_en.summary and not next_en.topic_tag:
        next_en = next_en.model_copy(update={"topic_tag": next_en.summary})

    next_criteria = (
        payload.evaluation_criteria
        if payload.evaluation_criteria is not None
        else (
            existing.evaluation_criteria
            if existing
            else (FALLBACK_CRITERIA_EN if session.lang == "en" else FALLBACK_CRITERIA_ZH)
        )
    )
    if not next_criteria:
        next_criteria = FALLBACK_CRITERIA_EN if session.lang == "en" else FALLBACK_CRITERIA_ZH

    next_correct_ids = (
        payload.correct_option_ids
        if payload.correct_option_ids is not None
        else (existing.correct_option_ids if existing else fb_bundle.get("correct_option_ids", {}))
    )
    next_grading_notes = (
        payload.grading_notes
        if payload.grading_notes is not None
        else (existing.grading_notes if existing else fb_bundle.get("grading_notes", ""))
    )

    if payload.source is not None:
        next_source = payload.source
    elif has_content_edit:
        next_source = "custom"
    elif existing is not None:
        next_source = existing.source
    else:
        next_source = "custom"

    next_accepted = (
        payload.accepted
        if payload.accepted is not None
        else (existing.accepted if existing is not None else False)
    )
    next_time_limit = (
        payload.time_limit_sec
        if payload.time_limit_sec is not None
        else (existing.time_limit_sec if existing is not None else 300)
    )
    if payload.attachments is not None:
        if len(payload.attachments) > MAX_ATTACHMENTS_PER_SAMPLE:
            raise HTTPException(
                status_code=400,
                detail=_err(
                    session.lang,
                    f"单个实战微测评题目最多附加 {MAX_ATTACHMENTS_PER_SAMPLE} 个文件。",
                    f"A work sample can have at most {MAX_ATTACHMENTS_PER_SAMPLE} attachments.",
                ),
            )
        next_attachments = _sanitize_work_sample_attachments(
            session.session_id, payload.attachments
        )
    else:
        next_attachments = existing.attachments if existing is not None else []

    updated_sample = WorkSample(
        sample_id=existing.sample_id if existing else f"ws-{slot_index + 1}-{uuid.uuid4().hex[:8]}",
        slot_index=slot_index,  # type: ignore[arg-type]
        task_format=resolved_format,
        source=next_source,
        accepted=next_accepted,
        zh=next_zh,
        en=next_en,
        attachments=next_attachments,
        evaluation_criteria=next_criteria,
        correct_option_ids=next_correct_ids,
        grading_notes=next_grading_notes,
        reading_limit_sec=120,
        time_limit_sec=next_time_limit,
    )

    by_slot[slot_index] = updated_sample
    ordered_samples = [by_slot[idx] for idx in sorted(by_slot.keys())]

    saved = session_store.save_session(
        session.model_copy(
            update={
                "work_samples": ordered_samples,
                "status": "curating_samples",
            }
        )
    )
    return UpdateWorkSampleResponse(
        session_id=saved.session_id,
        status=saved.status,
        work_sample=updated_sample,
        work_samples=saved.work_samples,
    )


@app.delete(
    "/api/sessions/{session_id}/work-samples/{slot_index}",
    response_model=DeleteWorkSampleResponse,
)
async def delete_session_work_sample(
    session_id: str,
    slot_index: int = Path(..., ge=0, le=2),
) -> DeleteWorkSampleResponse:
    session = _require_session(session_id)
    if session.status in LOCKED_STATUSES:
        raise HTTPException(
            status_code=409,
            detail=_err(
                session.lang,
                "测评题库已发布锁定，无法删除题目。",
                "Work samples are already published and locked; deleting slots is disabled.",
            ),
        )

    ordered = sorted(session.work_samples, key=lambda ws: ws.slot_index)
    if len(ordered) <= MIN_WORK_SAMPLES:
        raise HTTPException(
            status_code=400,
            detail=_err(
                session.lang,
                "至少需保留 1 道实战微测评题目，无法删除最后一个题位。",
                "At least 1 work sample must be kept; cannot remove the only remaining slot.",
            ),
        )

    remaining = [ws for ws in ordered if ws.slot_index != slot_index]
    if len(remaining) == len(ordered):
        raise HTTPException(
            status_code=404,
            detail=_err(
                session.lang,
                f"未找到第 {slot_index + 1} 个题位。",
                f"Work sample slot {slot_index + 1} not found.",
            ),
        )

    reindexed = [
        ws.model_copy(update={"slot_index": idx})  # type: ignore[arg-type]
        for idx, ws in enumerate(remaining[:MAX_WORK_SAMPLES])
    ]

    saved = session_store.save_session(
        session.model_copy(
            update={
                "work_samples": reindexed,
                "status": "curating_samples",
            }
        )
    )
    return DeleteWorkSampleResponse(
        session_id=saved.session_id,
        status=saved.status,
        work_samples=saved.work_samples,
    )


@app.post("/api/sessions/{session_id}/publish", response_model=PublishSessionResponse)
async def publish_session_work_samples(session_id: str) -> PublishSessionResponse:
    session = _require_session(session_id)

    if session.status in ("reading", "answering", "in_progress", "completed"):
        raise HTTPException(
            status_code=409,
            detail=_err(
                session.lang,
                "候选人已开始或已完成测评，无法重复发布。",
                "Candidate has already started or completed this assessment.",
            ),
        )

    ordered_all = sorted(session.work_samples, key=lambda ws: ws.slot_index)
    if not ordered_all:
        raise HTTPException(
            status_code=400,
            detail=_err(
                session.lang,
                "发布前至少需配置并采纳 1 道实战微测评题目（最多 3 道）。",
                "At least 1 work sample must be configured and approved before publishing (max 3).",
            ),
        )

    accepted_samples = [ws for ws in ordered_all if ws.accepted][:MAX_WORK_SAMPLES]
    if not (MIN_WORK_SAMPLES <= len(accepted_samples) <= MAX_WORK_SAMPLES):
        raise HTTPException(
            status_code=400,
            detail=_err(
                session.lang,
                "发布前请至少确认采纳 1 道实战微测评题目（1 至 3 道）。",
                "Approve between 1 and 3 work samples before publishing.",
            ),
        )

    published_ordered = [
        ws.model_copy(update={"slot_index": idx})  # type: ignore[arg-type]
        for idx, ws in enumerate(accepted_samples)
    ]
    total_n = len(published_ordered)

    saved = session_store.save_session(
        session.model_copy(
            update={
                "work_samples": published_ordered,
                "published_samples": published_ordered,
                "total_samples": total_n,
                "status": "published",
                "max_selection_trials": total_n,
                "trials_used": 0,
                "active_slot_index": 0,
                "selected_sample_id": None,
                "phase": None,
                "phase_started_at": None,
                "started_at": None,
                "reading_limit_sec": 120,
                "time_limit_sec": 300,
                "candidate_answer": None,
                "structured_answer": None,
                "integrity_events": [],
                "integrity_summary": None,
                "recording": None,
            }
        )
    )
    return PublishSessionResponse(
        session_id=saved.session_id,
        candidate_url=f"/assess/{saved.session_id}",
        status="published",
        total_samples=total_n,
    )



# ============================================================================
# Phone-as-Camera Signaling (QR fallback when no camera is detected)
# ============================================================================


@app.post("/api/sessions/{session_id}/phone-camera/rooms")
async def create_phone_camera_room(session_id: str) -> dict:
    session = _require_session(session_id)
    if session.status not in ("published", "reading", "answering", "in_progress"):
        raise HTTPException(
            status_code=403,
            detail=_err(
                session.lang,
                "该测评尚未开放。",
                "This assessment is not yet open.",
            ),
        )
    _prune_phone_camera_rooms()
    room_id = uuid.uuid4().hex[:16]
    token = secrets.token_urlsafe(24)
    PHONE_CAMERA_ROOMS[room_id] = {
        "session_id": session_id,
        "token": token,
        "created_at": time.time(),
        "offer": None,
        "answer": None,
        "ice_desktop": [],
        "ice_phone": [],
        "mode": "webrtc",
        "frame": None,
        "frame_at": 0.0,
        "audio_chunks": [],  # list[(seq, pcm_bytes)] 16kHz mono int16
        "audio_seq": 0,
    }
    return {"room_id": room_id, "token": token, "expires_in_sec": PHONE_CAMERA_ROOM_TTL_SEC}


@app.get("/api/phone-camera/{room_id}/state")
async def get_phone_camera_state(room_id: str, token: str = Query(default="")) -> dict:
    room = _require_phone_camera_room(room_id, token)
    return {
        "offer": room["offer"],
        "answer": room["answer"],
        "ice_desktop": room["ice_desktop"],
        "ice_phone": room["ice_phone"],
        "mode": room.get("mode", "webrtc"),
    }


@app.post("/api/phone-camera/{room_id}/signal")
async def post_phone_camera_signal(
    room_id: str,
    payload: dict = Body(...),
    token: str = Query(default=""),
) -> dict:
    room = _require_phone_camera_room(room_id, token)
    kind = str(payload.get("kind") or "")
    if kind in ("offer", "answer"):
        sdp = payload.get("sdp")
        if not isinstance(sdp, dict) or len(json.dumps(sdp)) > 100_000:
            raise HTTPException(status_code=400, detail="Invalid session description.")
        room[kind] = sdp
    elif kind == "ice":
        role = str(payload.get("role") or "")
        candidate = payload.get("candidate")
        if role not in ("desktop", "phone") or not isinstance(candidate, dict):
            raise HTTPException(status_code=400, detail="Invalid ICE candidate.")
        bucket = room[f"ice_{role}"]
        if len(bucket) < 100:
            bucket.append(candidate)
    elif kind == "mode":
        mode = str(payload.get("mode") or "")
        if mode not in ("webrtc", "relay"):
            raise HTTPException(status_code=400, detail="Unknown mode.")
        room["mode"] = mode
    else:
        raise HTTPException(status_code=400, detail="Unknown signal kind.")
    return {"ok": True}


# Frame-relay fallback: when WebRTC cannot connect (Wi-Fi client isolation,
# VPN, blocked UDP), the phone posts JPEG frames and the computer polls the
# latest one. Lower frame rate than WebRTC, but works on any network.
@app.post("/api/phone-camera/{room_id}/frame")
async def post_phone_camera_frame(
    room_id: str,
    request: Request,
    token: str = Query(default=""),
) -> dict:
    room = _require_phone_camera_room(room_id, token)
    body = await request.body()
    if not body or len(body) > 600_000:
        raise HTTPException(status_code=400, detail="Invalid frame.")
    room["frame"] = body
    room["frame_at"] = time.time()
    return {"ok": True}


@app.get("/api/phone-camera/{room_id}/frame")
async def get_phone_camera_frame(
    room_id: str,
    token: str = Query(default=""),
) -> Response:
    room = _require_phone_camera_room(room_id, token)
    frame = room.get("frame")
    if not frame or time.time() - room.get("frame_at", 0.0) > 10:
        return Response(status_code=204)
    return Response(
        content=frame,
        media_type="image/jpeg",
        headers={"Cache-Control": "no-store", "X-Frame-At": str(room.get("frame_at", 0.0))},
    )


# Audio relay (same fallback path as frames): the phone posts raw 16kHz mono
# int16 PCM batches; the computer polls new batches and mixes them into the
# recording stream so the saved video has sound even without WebRTC.
@app.post("/api/phone-camera/{room_id}/audio")
async def post_phone_camera_audio(
    room_id: str,
    request: Request,
    token: str = Query(default=""),
) -> dict:
    room = _require_phone_camera_room(room_id, token)
    body = await request.body()
    if not body or len(body) > 256_000:
        raise HTTPException(status_code=400, detail="Invalid audio chunk.")
    room["audio_seq"] = room.get("audio_seq", 0) + 1
    chunks = room.setdefault("audio_chunks", [])
    chunks.append((room["audio_seq"], body))
    del chunks[:-40]
    return {"ok": True, "seq": room["audio_seq"]}


@app.get("/api/phone-camera/{room_id}/audio")
async def get_phone_camera_audio(
    room_id: str,
    token: str = Query(default=""),
    since: int = Query(default=0),
) -> Response:
    room = _require_phone_camera_room(room_id, token)
    fresh = [data for seq, data in room.get("audio_chunks", []) if seq > since]
    if not fresh:
        return Response(status_code=204)
    return Response(
        content=b"".join(fresh),
        media_type="application/octet-stream",
        headers={
            "Cache-Control": "no-store",
            "X-Audio-Seq": str(room.get("audio_seq", 0)),
        },
    )


# ============================================================================
# Sequential Two-Phase Candidate Endpoints & Anti-Cheat Telemetry Boundary
# ============================================================================


@app.get(
    "/api/sessions/{session_id}/candidate",
    response_model=Union[
        CandidateLobbySessionResponse,
        CandidateActiveSessionResponse,
        CandidateCompletedSessionResponse,
    ],
)
async def get_candidate_session(
    session_id: str,
) -> Union[
    CandidateLobbySessionResponse,
    CandidateActiveSessionResponse,
    CandidateCompletedSessionResponse,
]:
    session = _require_session(session_id)

    if session.status in ("audited", "curating_samples"):
        raise HTTPException(
            status_code=403,
            detail=_err(
                session.lang,
                "该岗位实战微测评尚未开放，请联系招聘方获取最新链接。",
                "This role assessment has not been published yet. Please contact the hiring team.",
            ),
        )

    return sanitize_session_for_candidate(session)


@app.post(
    "/api/sessions/{session_id}/candidate/begin",
    response_model=CandidateActiveSessionResponse,
)
async def begin_candidate_assessment(session_id: str) -> CandidateActiveSessionResponse:
    session = _require_session(session_id)

    if session.status == "completed":
        raise HTTPException(
            status_code=409,
            detail=_err(
                session.lang,
                "本次测评已提交完成。",
                "This assessment has already been submitted.",
            ),
        )

    if session.status in ("reading", "answering", "in_progress"):
        sanitized = sanitize_session_for_candidate(session)
        assert isinstance(sanitized, CandidateActiveSessionResponse)
        return sanitized

    if session.status != "published":
        raise HTTPException(
            status_code=403,
            detail=_err(
                session.lang,
                "该测评尚未开放。",
                "This assessment is not yet open.",
            ),
        )

    ordered = get_candidate_samples(session)
    if not ordered:
        raise HTTPException(
            status_code=400,
            detail=_err(session.lang, "测评题目配置异常。", "No work samples configured."),
        )

    first_sample = ordered[0]
    now_ms = utc_now_ms()
    saved = session_store.save_session(
        session.model_copy(
            update={
                "status": "reading",
                "phase": "reading",
                "active_slot_index": 0,
                "trials_used": 1,
                "selected_sample_id": first_sample.sample_id,
                "phase_started_at": now_ms,
                "started_at": utc_now_iso(),
                "integrity_events": [],
                "integrity_summary": compute_integrity_summary([]),
            }
        )
    )
    sanitized = sanitize_session_for_candidate(saved)
    assert isinstance(sanitized, CandidateActiveSessionResponse)
    return sanitized


@app.post(
    "/api/sessions/{session_id}/candidate/start-answering",
    response_model=CandidateActiveSessionResponse,
)
async def start_candidate_answering_phase(session_id: str) -> CandidateActiveSessionResponse:
    session = _require_session(session_id)

    if session.status == "completed":
        raise HTTPException(
            status_code=409,
            detail=_err(
                session.lang,
                "本次测评已提交完成。",
                "This assessment has already been submitted.",
            ),
        )

    if session.status != "reading":
        raise HTTPException(
            status_code=400,
            detail=_err(
                session.lang,
                "仅可在 2 分钟阅读阶段切换进入 5 分钟正式作答阶段。",
                "Answering phase can only be started while in the 2-minute reading phase.",
            ),
        )

    now_ms = utc_now_ms()
    saved = session_store.save_session(
        session.model_copy(
            update={
                "status": "answering",
                "phase": "answering",
                "phase_started_at": now_ms,
            }
        )
    )
    sanitized = sanitize_session_for_candidate(saved)
    assert isinstance(sanitized, CandidateActiveSessionResponse)
    return sanitized


@app.post(
    "/api/sessions/{session_id}/candidate/next-sample",
    response_model=CandidateActiveSessionResponse,
)
async def switch_to_next_candidate_sample(session_id: str) -> CandidateActiveSessionResponse:
    session = _require_session(session_id)

    if session.status == "completed":
        raise HTTPException(
            status_code=409,
            detail=_err(
                session.lang,
                "本次测评已提交完成。",
                "This assessment has already been submitted.",
            ),
        )

    if session.status not in ("reading", "answering", "in_progress"):
        raise HTTPException(
            status_code=400,
            detail=_err(
                session.lang,
                "请先开始进入测评后再进行换题操作。",
                "You must begin the assessment before switching samples.",
            ),
        )

    ordered = get_candidate_samples(session)
    total = get_total_samples(session)
    if session.active_slot_index >= total - 1:
        raise HTTPException(
            status_code=400,
            detail=_err(
                session.lang,
                f"当前已是第 {total} 题（最后一题），无法继续换题。",
                f"Already on Sample {total} of {total} (the final work sample); no switches remaining.",
            ),
        )

    now_ms = utc_now_ms()
    prev_slot = session.active_slot_index
    prev_phase = "answering" if session.status in ("answering", "in_progress") else "reading"
    spent_sec = (
        max(0, (now_ms - session.phase_started_at) // 1000)
        if session.phase_started_at
        else 0
    )

    switch_event = IntegrityEvent(
        event_id=f"ev-{uuid.uuid4().hex[:10]}",
        event_type="sample_switched",
        phase=prev_phase,  # type: ignore[arg-type]
        sample_slot=prev_slot,  # type: ignore[arg-type]
        client_ts_ms=now_ms,
        server_ts_ms=now_ms,
        detail=f"Switched from sample #{prev_slot + 1} during {prev_phase} after {spent_sec}s",
    )

    next_slot = prev_slot + 1
    next_sample = next(
        (ws for ws in ordered if ws.slot_index == next_slot),
        ordered[-1],
    )
    updated_events = [*session.integrity_events, switch_event]

    saved = session_store.save_session(
        session.model_copy(
            update={
                "status": "reading",
                "phase": "reading",
                "active_slot_index": next_slot,
                "trials_used": min(total, session.trials_used + 1),
                "selected_sample_id": next_sample.sample_id,
                "phase_started_at": now_ms,
                "candidate_answer": None,
                "structured_answer": None,
                "integrity_events": updated_events,
                "integrity_summary": compute_integrity_summary(updated_events),
            }
        )
    )
    sanitized = sanitize_session_for_candidate(saved)
    assert isinstance(sanitized, CandidateActiveSessionResponse)
    return sanitized


@app.post(
    "/api/sessions/{session_id}/candidate/telemetry",
    response_model=CandidateTelemetryAck,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {
                    "schema": IntegrityTelemetryRequest.model_json_schema()
                }
            },
        }
    },
)
async def record_candidate_telemetry(
    session_id: str,
    request: Request,
) -> CandidateTelemetryAck:
    """Record candidate anti-cheat telemetry (including screenshot_attempt) across reading & answering phases."""
    session = _require_session(session_id)

    if session.status == "completed":
        raise HTTPException(
            status_code=409,
            detail="Assessment is already completed.",
        )

    if session.status not in ("reading", "answering", "in_progress"):
        raise HTTPException(
            status_code=400,
            detail="Telemetry is only recorded during active reading or answering phases.",
        )

    try:
        raw_bytes = await request.body()
        raw_data = json.loads(raw_bytes.decode("utf-8"))
        payload = IntegrityTelemetryRequest.model_validate(raw_data)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=exc.errors()) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid telemetry JSON payload.") from exc

    now_ms = utc_now_ms()
    sanitized_detail = payload.detail.strip()[:240] if payload.detail else None
    ev = IntegrityEvent(
        event_id=f"ev-{uuid.uuid4().hex[:10]}",
        event_type=payload.event_type,
        phase=payload.phase,
        sample_slot=payload.sample_slot,
        client_ts_ms=payload.client_ts_ms,
        server_ts_ms=now_ms,
        duration_away_ms=payload.duration_away_ms,
        char_count=payload.char_count,
        detail=sanitized_detail,
    )

    updated_events = [*session.integrity_events, ev]
    session_store.save_session(
        session.model_copy(
            update={
                "integrity_events": updated_events,
                "integrity_summary": compute_integrity_summary(updated_events),
            }
        )
    )
    return CandidateTelemetryAck(recorded=True, total_events=len(updated_events))


@app.post(
    "/api/sessions/{session_id}/candidate/submit",
    response_model=CandidateSubmitResponse,
)
async def submit_candidate_assessment(
    session_id: str,
    payload: CandidateSubmitRequest,
) -> CandidateSubmitResponse:
    session = _require_session(session_id, lang=payload.lang)

    if session.status == "completed":
        raise HTTPException(
            status_code=409,
            detail=_err(
                payload.lang,
                "测评答卷已提交，请勿重复提交。",
                "Assessment has already been submitted. Duplicate submissions are rejected.",
            ),
        )

    if session.status not in ("answering", "reading", "in_progress"):
        raise HTTPException(
            status_code=400,
            detail=_err(
                payload.lang,
                "请先进入正式测评后再提交。",
                "Please begin the assessment before submitting.",
            ),
        )

    ordered = get_candidate_samples(session)
    locked_sample = next(
        (ws for ws in ordered if ws.slot_index == session.active_slot_index),
        None,
    ) or next(
        (ws for ws in ordered if ws.sample_id == session.selected_sample_id),
        None,
    )
    if locked_sample is None:
        raise HTTPException(
            status_code=400,
            detail=_err(
                payload.lang,
                "未找到当前激活的测评题目。",
                "Active work sample record not found.",
            ),
        )

    eval_lang: SupportedLang = payload.lang or session.lang or "zh"
    locale_view = locked_sample.en if eval_lang == "en" else locked_sample.zh

    formatted_transcript, det_score, is_empty = format_and_score_structured_submission(
        sample=locked_sample,
        raw_text_answer=payload.candidate_answer,
        structured_answer=payload.structured_answer,
        lang=eval_lang,
    )

    rubric_items = list(locked_sample.evaluation_criteria) or ["Role competency verification"]
    if locked_sample.grading_notes:
        rubric_items.append(locked_sample.grading_notes)

    eval_scenario = locale_view.scenario
    if locked_sample.task_format == "job_simulation" and locale_view.artifact_context.strip():
        context_header = (
            "[Reference Material / Inbox / Data]"
            if eval_lang == "en"
            else "【参考材料 / 邮件 / 数据片段】"
        )
        eval_scenario = f"{eval_scenario}\n\n{context_header}\n{locale_view.artifact_context.strip()}"

    bridged_task = MicroTask(
        task_id=locked_sample.sample_id,
        title=locale_view.title,
        scenario=eval_scenario,
        instructions=locale_view.instructions or ["Complete the work sample"],
        starter_content=locale_view.starter_code if locked_sample.task_format == "code_edit" else "",
        time_limit_seconds=locked_sample.time_limit_sec,
        evaluation_rubric=rubric_items,
    )

    eval_request = TaskEvaluationRequest(
        session_id=session.session_id,
        candidate_name=session.candidate_name,
        target_role=session.target_role,
        micro_task=bridged_task,
        candidate_submission="" if is_empty else formatted_transcript,
        time_spent_seconds=min(locked_sample.time_limit_sec, max(0, payload.elapsed_sec)),
        audit_authenticity_score=session.audit_result.authenticity_score,
        claims=session.audit_result.claims,
        lang=eval_lang,
    )

    evaluation_result = await evaluate_micro_task(
        req=eval_request,
        baseline_auth_score=session.audit_result.authenticity_score,
        prior_claims=session.audit_result.claims,
        lang=eval_lang,
        deterministic_score_anchor=det_score,
    )

    final_integrity = compute_integrity_summary(session.integrity_events)

    session_store.save_session(
        session.model_copy(
            update={
                "status": "completed",
                "phase": None,
                "selected_sample_id": locked_sample.sample_id,
                "candidate_answer": formatted_transcript,
                "structured_answer": payload.structured_answer,
                "elapsed_sec": min(locked_sample.time_limit_sec, max(0, payload.elapsed_sec)),
                "telemetry": payload.telemetry,
                "integrity_summary": final_integrity,
                "submitted_at": utc_now_iso(),
                "evaluation_result": evaluation_result,
            }
        )
    )

    return CandidateSubmitResponse(submitted=True)


# ============================================================================
# Candidate Camera Recording Upload & Recruiter-Only Playback Endpoints
# ============================================================================


def _normalize_video_mime(raw: Optional[str]) -> str:
    if not raw:
        return ""
    return raw.split(";", 1)[0].strip().lower()


def _safe_recording_stem(session_id: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "_", session_id.strip())
    return cleaned or "recording"


@app.post(
    "/api/sessions/{session_id}/candidate/recording",
    response_model=CandidateRecordingUploadResponse,
)
async def upload_candidate_recording(
    session_id: str,
    recording_file: UploadFile = File(...),
    duration_sec: int = Form(default=0),
    mime_type: Optional[str] = Form(default=None),
    lang: str = Form(default="zh"),
) -> CandidateRecordingUploadResponse:
    """Save candidate webcam recording locally for recruiter-only playback."""
    resolved_lang = _normalize_lang(lang)
    session = _require_session(session_id, lang=resolved_lang)

    if (
        session.status == "completed"
        and session.recording is not None
        and session.recording.available
    ):
        raise HTTPException(
            status_code=409,
            detail=_err(
                resolved_lang,
                "本次测评录像已上传，无法重复提交。",
                "A recording has already been uploaded for this completed assessment.",
            ),
        )

    if session.status in ("audited", "curating_samples", "published"):
        raise HTTPException(
            status_code=400,
            detail=_err(
                resolved_lang,
                "测评尚未开始，无法上传录像。",
                "Assessment has not started yet; recording upload rejected.",
            ),
        )

    form_mime = _normalize_video_mime(mime_type)
    file_mime = _normalize_video_mime(recording_file.content_type)

    if form_mime and form_mime not in ALLOWED_RECORDING_MIMES:
        raise HTTPException(
            status_code=400,
            detail=_err(
                resolved_lang,
                "不支持的录像格式，仅支持 video/webm 或 video/mp4 视频。",
                "Unsupported video MIME type. Only video/webm and video/mp4 recordings are accepted.",
            ),
        )

    if (
        file_mime
        and file_mime != "application/octet-stream"
        and file_mime not in ALLOWED_RECORDING_MIMES
    ):
        raise HTTPException(
            status_code=400,
            detail=_err(
                resolved_lang,
                "不支持的录像格式，仅支持 video/webm 或 video/mp4 视频。",
                "Unsupported video MIME type. Only video/webm and video/mp4 recordings are accepted.",
            ),
        )

    resolved_mime = form_mime or (
        file_mime if file_mime in ALLOWED_RECORDING_MIMES else ""
    )
    if resolved_mime not in ALLOWED_RECORDING_MIMES:
        raise HTTPException(
            status_code=400,
            detail=_err(
                resolved_lang,
                "无法识别录像格式，仅支持 video/webm 或 video/mp4 视频。",
                "Invalid video MIME type. Only video/webm and video/mp4 recordings are accepted.",
            ),
        )

    ext = ALLOWED_RECORDING_MIMES[resolved_mime]
    chunks: list[bytes] = []
    total_bytes = 0
    chunk_size = 1024 * 1024  # 1 MB

    while True:
        chunk = await recording_file.read(chunk_size)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > MAX_RECORDING_BYTES:
            raise HTTPException(
                status_code=400,
                detail=_err(
                    resolved_lang,
                    "录像文件大小超过 50 MB 上限，无法保存。",
                    "Recording file exceeds the maximum allowed size of 50 MB.",
                ),
            )
        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(
            status_code=400,
            detail=_err(
                resolved_lang,
                "录像文件为空，请检查摄像头权限后重试。",
                "Recording file is empty.",
            ),
        )

    recordings_dir = session_store.recordings_dir
    recordings_dir.mkdir(parents=True, exist_ok=True)
    safe_stem = _safe_recording_stem(session.session_id)
    filename = f"{safe_stem}{ext}"
    target_path = recordings_dir / filename
    tmp_path = recordings_dir / f"{filename}.{uuid.uuid4().hex[:8]}.tmp"

    with tmp_path.open("wb") as f:
        for part in chunks:
            f.write(part)
    os.replace(tmp_path, target_path)

    # Clean up any prior recording file if extension changed
    if (
        session.recording
        and session.recording.filename
        and session.recording.filename != filename
    ):
        old_path = recordings_dir / session.recording.filename
        if old_path.exists() and old_path.is_file():
            try:
                old_path.unlink()
            except OSError:
                pass

    metadata = RecordingMetadata(
        available=True,
        filename=filename,
        mime_type=resolved_mime,
        size_bytes=total_bytes,
        duration_sec=max(0, int(duration_sec)),
        uploaded_at=utc_now_iso(),
    )
    session_store.save_session(session.model_copy(update={"recording": metadata}))
    return CandidateRecordingUploadResponse(uploaded=True)


@app.get("/api/sessions/{session_id}/recruiter/recording")
async def get_recruiter_recording(session_id: str) -> FileResponse:
    """Recruiter-only endpoint streaming the candidate's saved webcam recording with Range support."""
    session = _require_session(session_id)
    rec = session.recording
    if rec is None or not rec.available or not rec.filename:
        raise HTTPException(
            status_code=404,
            detail=_err(
                session.lang,
                "该候选人暂无已归档的摄像头录像。",
                "No camera recording is available for this session.",
            ),
        )

    recordings_dir = session_store.recordings_dir.resolve()
    file_path = (recordings_dir / rec.filename).resolve()
    if recordings_dir not in file_path.parents or not file_path.exists() or not file_path.is_file():
        raise HTTPException(
            status_code=404,
            detail=_err(
                session.lang,
                "录像文件不存在或已被移除。",
                "Recording file not found on disk.",
            ),
        )

    return FileResponse(
        path=str(file_path),
        media_type=rec.mime_type or "video/webm",
        filename=rec.filename,
        content_disposition_type="inline",
    )


# ============================================================================
# Work Sample Attachment Upload & Dual-Portal Serving Endpoints
# ============================================================================


def _safe_attachment_id(raw_id: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]", "", raw_id.strip())
    return cleaned


def _session_attachments_dir(session_id: str) -> FilePath:
    safe_session = _safe_recording_stem(session_id)
    return session_store.attachments_dir / safe_session


def _find_attachment_file(session_id: str, attachment_id: str) -> Optional[FilePath]:
    safe_id = _safe_attachment_id(attachment_id)
    if not safe_id:
        return None
    sess_dir = _session_attachments_dir(session_id)
    if not sess_dir.exists() or not sess_dir.is_dir():
        return None
    resolved_root = sess_dir.resolve()
    for candidate in sess_dir.iterdir():
        if candidate.is_file() and candidate.stem == safe_id:
            resolved_cand = candidate.resolve()
            if resolved_root in resolved_cand.parents:
                return resolved_cand
    return None


def _sanitize_work_sample_attachments(
    session_id: str,
    attachments: list[WorkSampleAttachment],
) -> list[WorkSampleAttachment]:
    """Keep only valid, unique attachments belonging to this session on disk."""
    seen: set[str] = set()
    cleaned: list[WorkSampleAttachment] = []
    for att in attachments[:MAX_ATTACHMENTS_PER_SAMPLE]:
        safe_id = _safe_attachment_id(att.attachment_id)
        if not safe_id or safe_id in seen:
            continue
        disk_path = _find_attachment_file(session_id, safe_id)
        if disk_path is None:
            continue
        ext = disk_path.suffix.lower()
        default_mime, kind = ALLOWED_ATTACHMENT_EXTS.get(
            ext, ("application/octet-stream", "other")
        )
        safe_name = FilePath(att.filename or disk_path.name).name[:180] or disk_path.name
        cleaned.append(
            WorkSampleAttachment(
                attachment_id=safe_id,
                filename=safe_name,
                stored_filename=disk_path.name,
                mime_type=att.mime_type or default_mime,
                size_bytes=disk_path.stat().st_size,
                kind=kind,
                uploaded_at=att.uploaded_at or utc_now_iso(),
            )
        )
        seen.add(safe_id)
    return cleaned


@app.post(
    "/api/sessions/{session_id}/work-samples/attachments",
    response_model=WorkSampleAttachment,
)
async def upload_work_sample_attachment(
    session_id: str,
    file: UploadFile = File(...),
    lang: str = Form(default="zh"),
) -> WorkSampleAttachment:
    """Upload an image, PDF, document, data/code file, or archive for a recruiter work sample."""
    resolved_lang = _normalize_lang(lang)
    session = _require_session(session_id, lang=resolved_lang)
    if session.status in LOCKED_STATUSES:
        raise HTTPException(
            status_code=409,
            detail=_err(
                resolved_lang,
                "测评题库已锁定发布，无法继续上传附件。",
                "Work samples are already published and locked; uploading attachments is disabled.",
            ),
        )

    original_name = FilePath(file.filename or "attachment").name.strip()
    if not original_name:
        original_name = "attachment"
    ext = FilePath(original_name).suffix.lower()
    if ext not in ALLOWED_ATTACHMENT_EXTS:
        raise HTTPException(
            status_code=400,
            detail=_err(
                resolved_lang,
                f"不支持的文件类型（{ext or '未知'}）。支持图片（PNG/JPG/WEBP/GIF）、PDF、Office 文档、CSV/JSON/代码及 ZIP 压缩包。",
                f"Unsupported file type ({ext or 'unknown'}). Allowed: images (PNG/JPG/WEBP/GIF), PDF, Office docs, TXT/MD/CSV/JSON/code, and ZIP archives.",
            ),
        )

    default_mime, kind = ALLOWED_ATTACHMENT_EXTS[ext]
    chunks: list[bytes] = []
    total_bytes = 0
    chunk_size = 512 * 1024
    while True:
        chunk = await file.read(chunk_size)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > MAX_ATTACHMENT_BYTES:
            raise HTTPException(
                status_code=400,
                detail=_err(
                    resolved_lang,
                    "单个附件大小不能超过 15 MB。",
                    "Attachment size exceeds the 15 MB limit.",
                ),
            )
        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(
            status_code=400,
            detail=_err(
                resolved_lang,
                "上传的文件为空，请选择有效的附件文件。",
                "Uploaded file is empty.",
            ),
        )

    attachment_id = f"att-{uuid.uuid4().hex[:12]}"
    stored_filename = f"{attachment_id}{ext}"
    sess_dir = _session_attachments_dir(session.session_id)
    sess_dir.mkdir(parents=True, exist_ok=True)
    target_path = sess_dir / stored_filename
    tmp_path = sess_dir / f"{stored_filename}.{uuid.uuid4().hex[:6]}.tmp"

    with tmp_path.open("wb") as f:
        for part in chunks:
            f.write(part)
    os.replace(tmp_path, target_path)

    guessed_mime = mimetypes.guess_type(original_name)[0] or default_mime
    return WorkSampleAttachment(
        attachment_id=attachment_id,
        filename=original_name[:180],
        stored_filename=stored_filename,
        mime_type=default_mime if kind in ("image", "pdf") else guessed_mime,
        size_bytes=total_bytes,
        kind=kind,
        uploaded_at=utc_now_iso(),
    )


@app.delete(
    "/api/sessions/{session_id}/work-samples/attachments/{attachment_id}",
    response_model=DeleteAttachmentResponse,
)
async def delete_work_sample_attachment(
    session_id: str,
    attachment_id: str,
) -> DeleteAttachmentResponse:
    """Remove an uploaded attachment before publish and detach it from any draft work sample."""
    session = _require_session(session_id)
    if session.status in LOCKED_STATUSES:
        raise HTTPException(
            status_code=409,
            detail=_err(
                session.lang,
                "测评题库已锁定发布，无法删除附件。",
                "Work samples are already published and locked; deleting attachments is disabled.",
            ),
        )

    safe_id = _safe_attachment_id(attachment_id)
    disk_path = _find_attachment_file(session.session_id, safe_id)
    if disk_path is not None and disk_path.exists():
        try:
            disk_path.unlink()
        except OSError:
            pass

    changed = False
    updated_samples: list[WorkSample] = []
    for ws in session.work_samples:
        kept = [att for att in ws.attachments if att.attachment_id != safe_id]
        if len(kept) != len(ws.attachments):
            changed = True
            updated_samples.append(ws.model_copy(update={"attachments": kept}))
        else:
            updated_samples.append(ws)
    if changed:
        session_store.save_session(
            session.model_copy(update={"work_samples": updated_samples})
        )

    return DeleteAttachmentResponse(deleted=True, attachment_id=safe_id)


def _serve_attachment_response(
    disk_path: FilePath,
    filename: str,
    mime_type: str,
    kind: AttachmentKind,
    download: bool = False,
) -> FileResponse:
    disposition = "attachment" if (download or kind not in ("image", "pdf")) else "inline"
    return FileResponse(
        path=str(disk_path),
        media_type=mime_type or "application/octet-stream",
        filename=filename or disk_path.name,
        content_disposition_type=disposition,
    )


@app.get("/api/sessions/{session_id}/recruiter/attachments/{attachment_id}")
async def get_recruiter_attachment(
    session_id: str,
    attachment_id: str,
    download: bool = Query(default=False),
) -> FileResponse:
    """Recruiter-only endpoint to preview or download any attachment belonging to this session."""
    session = _require_session(session_id)
    safe_id = _safe_attachment_id(attachment_id)
    disk_path = _find_attachment_file(session.session_id, safe_id)
    if disk_path is None:
        raise HTTPException(
            status_code=404,
            detail=_err(
                session.lang,
                "未找到该附件文件。",
                "Attachment not found.",
            ),
        )

    matched_meta: Optional[WorkSampleAttachment] = None
    for ws in (*session.work_samples, *session.published_samples):
        for att in ws.attachments:
            if att.attachment_id == safe_id:
                matched_meta = att
                break
        if matched_meta:
            break

    ext = disk_path.suffix.lower()
    default_mime, default_kind = ALLOWED_ATTACHMENT_EXTS.get(
        ext, ("application/octet-stream", "other")
    )
    return _serve_attachment_response(
        disk_path=disk_path,
        filename=matched_meta.filename if matched_meta else disk_path.name,
        mime_type=matched_meta.mime_type if matched_meta else default_mime,
        kind=matched_meta.kind if matched_meta else default_kind,
        download=download,
    )


@app.get("/api/sessions/{session_id}/candidate/attachments/{attachment_id}")
async def get_candidate_attachment(
    session_id: str,
    attachment_id: str,
    download: bool = Query(default=False),
) -> FileResponse:
    """Strict candidate-portal endpoint: serves ONLY attachments on the currently active work sample."""
    session = _require_session(session_id)
    if session.status not in ("reading", "answering", "in_progress"):
        raise HTTPException(
            status_code=403,
            detail=_err(
                session.lang,
                "仅在进行中的测评阶段允许访问当前题目的参考附件。",
                "Reference attachments are only accessible while the assessment is active.",
            ),
        )

    sorted_samples = get_candidate_samples(session)
    total = get_total_samples(session)
    slot_idx = max(0, min(total - 1, session.active_slot_index))
    active_sample = next(
        (ws for ws in sorted_samples if ws.slot_index == slot_idx),
        sorted_samples[0],
    )

    safe_id = _safe_attachment_id(attachment_id)
    matched_meta = next(
        (att for att in active_sample.attachments if att.attachment_id == safe_id),
        None,
    )
    if matched_meta is None:
        raise HTTPException(
            status_code=404,
            detail=_err(
                session.lang,
                "当前题目不包含该附件。",
                "Attachment is not part of the active work sample.",
            ),
        )

    disk_path = _find_attachment_file(session.session_id, safe_id)
    if disk_path is None:
        raise HTTPException(
            status_code=404,
            detail=_err(
                session.lang,
                "附件文件不存在或已被移除。",
                "Attachment file not found on disk.",
            ),
        )

    return _serve_attachment_response(
        disk_path=disk_path,
        filename=matched_meta.filename,
        mime_type=matched_meta.mime_type,
        kind=matched_meta.kind,
        download=download,
    )
