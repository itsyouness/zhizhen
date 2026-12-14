"""DeepSeek AI verification, adaptive <=5-min bilingual work-sample generation, and task evaluation service."""

from __future__ import annotations

import asyncio
import difflib
import json
import logging
import os
import re
import uuid
from typing import Any, Literal, Optional

from fastapi import HTTPException
from openai import APIConnectionError, APIStatusError, APITimeoutError, AsyncOpenAI, RateLimitError

from backend.config import (
    DEEPSEEK_API_KEY,
    DEEPSEEK_BASE_URL,
    DEEPSEEK_MODEL,
    DEEPSEEK_TIMEOUT_SECONDS,
)
from backend.schemas import (
    AuditResponse,
    ClaimItem,
    MicroTask,
    RubricScoreItem,
    SelectionMode,
    SessionRecord,
    SupportedLang,
    TaskEvaluationRequest,
    TaskEvaluationResponse,
    TaskFormat,
    WorkSample,
    WorkSampleLocaleContent,
    WorkSampleOption,
    WorkSampleQuestion,
)

logger = logging.getLogger("zhizhen.deepseek")

VALID_CATEGORIES = {"experience", "skills", "metrics", "education"}
VALID_STATUSES = {"verified", "needs_probing", "high_risk"}
VALID_RECOMMENDATIONS = {"strong_hire", "proceed_with_caution", "reject"}
VALID_TASK_FORMATS: set[str] = {"job_simulation", "multi_select", "structured_qa", "code_edit"}

RECOMMENDATION_LABELS_ZH: dict[str, str] = {
    "strong_hire": "建议推进录用",
    "proceed_with_caution": "谨慎复核面试",
    "reject": "存在高风险，建议淘汰",
}

RECOMMENDATION_LABELS_EN: dict[str, str] = {
    "strong_hire": "Strong Hire",
    "proceed_with_caution": "Proceed with Caution",
    "reject": "High Risk · Do Not Advance",
}

RECOMMENDATION_LABELS = RECOMMENDATION_LABELS_ZH

CODING_KEYWORDS = (
    "python",
    "java",
    "golang",
    "go ",
    "javascript",
    "typescript",
    "react",
    "vue",
    "node",
    "c++",
    "c#",
    "rust",
    "sql",
    "mysql",
    "postgres",
    "redis",
    "kafka",
    "fastapi",
    "spring",
    "docker",
    "kubernetes",
    "software engineer",
    "backend",
    "frontend",
    "full-stack",
    "fullstack",
    "developer",
    "devops",
    "sre",
    "data engineer",
    "ml engineer",
    "algorithm",
    "coding",
    "programming",
    "后端",
    "前端",
    "全栈",
    "开发",
    "研发",
    "软件工程",
    "架构师",
    "算法",
    "程序员",
    "代码",
    "编程",
    "微服务",
    "数据库",
)

NON_CODING_ROLE_TITLES = (
    "product manager",
    "产品经理",
    "sales",
    "销售",
    "hr",
    "人力资源",
    "招聘",
    "marketing",
    "市场",
    "运营",
    "operations",
    "finance",
    "财务",
    "designer",
    "设计师",
    "视觉设计",
    "交互设计",
    "法务",
    "行政",
)


def is_coding_jd(target_role: str, job_description: str) -> bool:
    """Return True only when the target role / JD explicitly involves coding, SQL, or software engineering."""
    role_low = (target_role or "").lower()
    jd_low = (job_description or "").lower()
    combined = f"{role_low}\n{jd_low}"

    has_code_kw = any(kw in combined for kw in CODING_KEYWORDS)
    is_non_coding_title = any(t in role_low for t in NON_CODING_ROLE_TITLES)

    if is_non_coding_title:
        explicit_code_in_jd = any(
            kw in jd_low
            for kw in ("python", "sql", "java", "javascript", "编写代码", "coding", "scripting")
        )
        return explicit_code_in_jd

    return has_code_kw


def default_format_for_slot(
    slot_index: Literal[0, 1, 2],
    coding_role: bool,
) -> TaskFormat:
    if coding_role:
        return ("code_edit", "job_simulation", "multi_select")[slot_index]  # type: ignore[return-value]
    return ("job_simulation", "multi_select", "structured_qa")[slot_index]  # type: ignore[return-value]


def _get_recommendation_label(recommendation: str, lang: SupportedLang) -> str:
    table = RECOMMENDATION_LABELS_EN if lang == "en" else RECOMMENDATION_LABELS_ZH
    return table.get(recommendation, table["proceed_with_caution"])


def _get_client(lang: SupportedLang = "zh") -> AsyncOpenAI:
    api_key = os.getenv("DEEPSEEK_API_KEY", DEEPSEEK_API_KEY).strip()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail=(
                "DEEPSEEK_API_KEY is not configured on the server. Please configure .env and retry."
                if lang == "en"
                else "服务端尚未配置 DEEPSEEK_API_KEY，请在 .env 文件中完成配置后重试。"
            ),
        )
    base_url = os.getenv("DEEPSEEK_BASE_URL", DEEPSEEK_BASE_URL).strip() or "https://api.deepseek.com"
    return AsyncOpenAI(
        api_key=api_key,
        base_url=base_url,
        timeout=DEEPSEEK_TIMEOUT_SECONDS,
        max_retries=0,
    )


def extract_json_object(raw_text: str) -> dict[str, Any]:
    """Defensively extract a JSON object from LLM output, stripping markdown fences if present."""
    if not raw_text:
        return {}

    cleaned = raw_text.strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.IGNORECASE)
    if fence_match:
        cleaned = fence_match.group(1).strip()

    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
        if isinstance(parsed, list):
            return {"work_samples": parsed}
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    if start != -1:
        depth = 0
        in_string = False
        escape = False
        for idx in range(start, len(cleaned)):
            ch = cleaned[idx]
            if escape:
                escape = False
                continue
            if ch == "\\" and in_string:
                escape = True
                continue
            if ch == '"':
                in_string = not in_string
                continue
            if not in_string:
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
                    if depth == 0:
                        candidate = cleaned[start : idx + 1]
                        try:
                            parsed = json.loads(candidate)
                            if isinstance(parsed, dict):
                                return parsed
                        except json.JSONDecodeError:
                            break
    return {}


def ground_verbatim_quote(quote: str, resume_text: str) -> str:
    """Ensure verbatim_quote maps cleanly to an exact substring in resume_text whenever possible."""
    if not resume_text:
        return (quote or "").strip()

    candidate = (quote or "").strip().strip('"').strip("'").strip("“”")
    if not candidate:
        first_line = next((line.strip() for line in resume_text.splitlines() if line.strip()), "")
        return first_line[:80]

    if candidate in resume_text:
        return candidate

    tokens = [re.escape(part) for part in candidate.split() if part]
    if tokens:
        pattern = r"\s+".join(tokens)
        match = re.search(pattern, resume_text)
        if match:
            return resume_text[match.start() : match.end()]

    segments: list[str] = []
    for raw_line in resume_text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        segments.append(line)
        for clause in re.split(r"[。；;]", line):
            clause = clause.strip()
            if len(clause) >= 8:
                segments.append(clause)

    best_segment = ""
    best_ratio = 0.0
    for seg in segments:
        ratio = difflib.SequenceMatcher(None, candidate, seg).ratio()
        if ratio > best_ratio:
            best_ratio = ratio
            best_segment = seg

    if best_segment and best_ratio >= 0.45 and best_segment in resume_text:
        return best_segment

    return candidate


def _clamp_int(value: Any, low: int = 0, high: int = 100, default: int = 50) -> int:
    try:
        num = int(round(float(value)))
    except (TypeError, ValueError):
        return default
    return max(low, min(high, num))


def _ensure_str_list(value: Any, fallback: list[str]) -> list[str]:
    if isinstance(value, list):
        cleaned = [str(item).strip() for item in value if str(item).strip()]
        if cleaned:
            return cleaned
    elif isinstance(value, str) and value.strip():
        lines = [line.strip() for line in value.splitlines() if line.strip()]
        if lines:
            return lines
    return fallback


def _extract_candidate_name_fallback(resume_text: str, lang: SupportedLang = "zh") -> str:
    patterns = [
        r"(?:姓名|名字|Name)\s*[:：]\s*([^\n\r|｜,，/]{2,32})",
        r"^([^\s|｜,，/:：]{2,12})\s*$",
    ]
    for pattern in patterns:
        match = re.search(pattern, resume_text, flags=re.MULTILINE | re.IGNORECASE)
        if match:
            return match.group(1).strip()
    return "Candidate" if lang == "en" else "候选人"


async def _call_deepseek_json(
    system_prompt: str,
    user_prompt: str,
    temperature: float = 0.2,
    lang: SupportedLang = "zh",
) -> dict[str, Any]:
    """Call DeepSeek (deepseek-flash via https://api.deepseek.com) with JSON mode, 60s timeout, and 1 retry."""
    client = _get_client(lang=lang)
    model_name = os.getenv("DEEPSEEK_MODEL", DEEPSEEK_MODEL).strip() or "deepseek-flash"
    last_error: Optional[Exception] = None

    for attempt in range(2):
        try:
            response = await client.chat.completions.create(
                model=model_name,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                response_format={"type": "json_object"},
                temperature=temperature,
                timeout=DEEPSEEK_TIMEOUT_SECONDS,
            )
            content = response.choices[0].message.content or "{}"
            return extract_json_object(content)
        except (APITimeoutError, APIConnectionError, RateLimitError) as exc:
            last_error = exc
            logger.warning("DeepSeek transient error on attempt %d: %s", attempt + 1, exc)
            if attempt == 0:
                await asyncio.sleep(1.5)
                continue
        except APIStatusError as exc:
            last_error = exc
            status_code = getattr(exc, "status_code", 500)
            logger.warning("DeepSeek status error %s on attempt %d: %s", status_code, attempt + 1, exc)
            if status_code == 401:
                raise HTTPException(
                    status_code=502,
                    detail=(
                        "DeepSeek API key is invalid or expired (HTTP 401). Please check DEEPSEEK_API_KEY in .env."
                        if lang == "en"
                        else "DeepSeek API 密钥无效或已过期（HTTP 401），请检查 .env 中的 DEEPSEEK_API_KEY 配置。"
                    ),
                ) from exc
            if status_code == 402:
                raise HTTPException(
                    status_code=502,
                    detail=(
                        "DeepSeek API account has insufficient balance (HTTP 402). Please top up or update DEEPSEEK_API_KEY."
                        if lang == "en"
                        else "DeepSeek API 账户余额不足（HTTP 402），请在 DeepSeek 开放平台充值或更换有效密钥后重试。"
                    ),
                ) from exc
            if status_code in (429, 500, 502, 503, 504) and attempt == 0:
                await asyncio.sleep(1.5)
                continue
            break
        except Exception as exc:
            last_error = exc
            logger.exception("Unexpected error calling DeepSeek")
            break

    err_name = type(last_error).__name__ if last_error else "UnknownError"
    raise HTTPException(
        status_code=502,
        detail=(
            f"AI verification engine is temporarily unavailable. Please retry shortly. (Upstream: {err_name})"
            if lang == "en"
            else f"AI 核验引擎暂时不可用，请稍后重试。（上游错误：{err_name}）"
        ),
    )


# ============================================================================
# Frozen V1 Audit Logic (Preserved)
# ============================================================================


def _normalize_audit_response(
    raw: dict[str, Any],
    resume_text: str,
    target_role: str,
    lang: SupportedLang = "zh",
) -> AuditResponse:
    is_en = lang == "en"
    session_id = str(uuid.uuid4())
    candidate_name = (
        str(raw.get("candidate_name") or "").strip()
        or _extract_candidate_name_fallback(resume_text, lang=lang)
    )
    resolved_role = (
        str(raw.get("target_role") or "").strip()
        or target_role.strip()
        or ("Target Role" if is_en else "目标岗位")
    )
    authenticity_score = _clamp_int(raw.get("authenticity_score"), 0, 100, default=55)
    executive_summary = str(raw.get("executive_summary") or "").strip() or (
        "Resume claims have been audited against engineering constraints and role requirements. Review the flagged claims and verify hands-on capability with a 5-minute practical work sample."
        if is_en
        else "系统已完成简历声明核验，建议结合下方风险点与 5 分钟微工位实测进一步确认候选人真实工程能力。"
    )

    raw_claims = raw.get("claims")
    claims: list[ClaimItem] = []
    if isinstance(raw_claims, list):
        for idx, item in enumerate(raw_claims[:6], start=1):
            if not isinstance(item, dict):
                continue
            category = str(item.get("category") or "experience").strip().lower()
            if category not in VALID_CATEGORIES:
                category = "experience"
            status = str(item.get("status") or "needs_probing").strip().lower()
            if status not in VALID_STATUSES:
                status = "needs_probing"
            quote = ground_verbatim_quote(str(item.get("verbatim_quote") or ""), resume_text)
            claim_summary = str(item.get("claim_summary") or "").strip() or (
                f"Key Claim #{idx}" if is_en else f"关键经历声明 #{idx}"
            )
            reasoning = str(item.get("reasoning") or "").strip() or (
                "This claim lacks verifiable production context; probe individual ownership and technical constraints during the interview."
                if is_en
                else "该项声明缺少足够的工程上下文支撑，建议面试中核实具体细节与个人职责边界。"
            )
            interview_question = str(item.get("interview_question") or "").strip() or (
                "Walk through the exact production workload, architecture trade-offs, and your direct implementation scope in this project."
                if is_en
                else "请结合当时线上真实数据规模，还原您在该项目中的核心架构决策与排查细节。"
            )
            claims.append(
                ClaimItem(
                    id=str(item.get("id") or f"claim-{idx}").strip() or f"claim-{idx}",
                    category=category,  # type: ignore[arg-type]
                    claim_summary=claim_summary,
                    verbatim_quote=quote,
                    status=status,  # type: ignore[arg-type]
                    reasoning=reasoning,
                    interview_question=interview_question,
                )
            )

    if not claims:
        fallback_quote = ground_verbatim_quote("", resume_text)
        claims.append(
            ClaimItem(
                id="claim-1",
                category="experience",
                claim_summary=(
                    "Core project claims require deeper engineering boundary verification"
                    if is_en
                    else "简历核心项目经历需补充真实工程边界"
                ),
                verbatim_quote=fallback_quote,
                status="needs_probing",
                reasoning=(
                    "Structured claims could not be fully parsed; verify hands-on capability via a 5-minute work sample."
                    if is_en
                    else "AI 未能从简历中解析出完整结构化声明，建议通过现场实操进一步验证。"
                ),
                interview_question=(
                    "Describe the most complex system you owned recently, including bottlenecks, personal code contribution, and production SLAs."
                    if is_en
                    else "请详细介绍您近期主导的最复杂项目，包括架构瓶颈、个人编码比例及线上监控指标。"
                ),
            )
        )

    raw_task = raw.get("micro_task") if isinstance(raw.get("micro_task"), dict) else {}
    task_title = str(raw_task.get("title") or "").strip() or (
        f"{resolved_role} — 5-Minute Production Troubleshooting"
        if is_en
        else f"{resolved_role} 核心能力 5 分钟实战排查"
    )
    task_scenario = str(raw_task.get("scenario") or "").strip() or (
        "A core production endpoint experiences severe latency spikes and consistency alerts during peak traffic. Propose a concrete root-cause diagnosis and production remediation plan."
        if is_en
        else "线上核心接口在流量高峰期出现延迟飙升与数据一致性告警，请基于您的简历技术栈给出可落地的排查与架构修正方案。"
    )
    task_instructions = _ensure_str_list(
        raw_task.get("instructions"),
        (
            [
                "Identify the primary architectural anti-patterns or bottlenecks and explain their failure trigger.",
                "Provide a production-ready code, SQL, or architecture fix.",
                "Specify key telemetry metrics, capacity assumptions, and rollout validation steps.",
            ]
            if is_en
            else [
                "定位当前设计中的核心架构缺陷或反模式，并说明触发原因。",
                "给出符合生产标准的改进架构或核心代码/SQL 修正方案。",
                "列出关键监控指标、容量估算假设与压测验证步骤。",
            ]
        ),
    )
    starter_content = str(raw_task.get("starter_content") or "").strip() or (
        "# Provide your root-cause diagnosis, production remediation, and key metrics below\n\n## 1. Root-Cause Diagnosis\n\n## 2. Production Remediation Design\n\n## 3. Capacity & Failover Verification\n"
        if is_en
        else "# 请在下方填写您的根因分析、修正方案与关键量化指标\n\n## 1. 核心问题定位\n\n## 2. 生产级修正设计\n\n## 3. 容量与容灾验证\n"
    )
    time_limit = _clamp_int(raw_task.get("time_limit_seconds"), 60, 1800, default=300)
    if time_limit != 300:
        time_limit = 300
    evaluation_rubric = _ensure_str_list(
        raw_task.get("evaluation_rubric"),
        (
            [
                "Engineering Fundamentals: Accurately identifies first-principles design flaws",
                "Production Feasibility: Concrete concurrency, parameter, or degradation controls",
                "Quantitative Rigor: Realistic grasp of QPS/TPS, latency, and consistency trade-offs",
            ]
            if is_en
            else [
                "工程原理准确性：是否能指出明显违背底层原理的设计错误",
                "方案可落地性：是否给出清晰的参数配置、并发控制或降级策略",
                "量化与边界意识：对 QPS/TPS、延迟、一致性权衡是否具备真实生产认知",
            ]
        ),
    )

    micro_task = MicroTask(
        task_id=str(raw_task.get("task_id") or "task-1").strip() or "task-1",
        title=task_title,
        scenario=task_scenario,
        instructions=task_instructions,
        starter_content=starter_content,
        time_limit_seconds=time_limit,
        evaluation_rubric=evaluation_rubric,
    )

    return AuditResponse(
        session_id=session_id,
        candidate_name=candidate_name,
        target_role=resolved_role,
        authenticity_score=authenticity_score,
        executive_summary=executive_summary,
        claims=claims,
        micro_task=micro_task,
        extracted_resume_text=resume_text,
    )


async def audit_resume(
    resume_text: str,
    job_description: str,
    target_role: str,
    lang: SupportedLang = "zh",
) -> AuditResponse:
    """Run DeepSeek resume authenticity audit and dynamic 5-minute micro-task generation."""
    if lang == "en":
        system_prompt = """You are ZhiZhen, an enterprise recruitment verification and resume authenticity auditor serving Zhaopin enterprise clients.
Your job is to conduct a calm, objective, rigorous engineering audit of the candidate's resume against the Job Description (JD), citing concrete technical reasoning without emotional language.

Core Scoring Weights (authenticity_score 0-100):
- Engineering First-Principles Consistency (35%): Detect contradictions against systems fundamentals (e.g., 500k write TPS on a single MySQL node, 2-node Redis Sentinel claiming split-brain immunity, storing HD videos inside MySQL tables with InnoDB transactions disabled).
- Quantitative Metric Plausibility (30%): Check whether QPS/TPS, user scale, SLA, accuracy, and latency align with company size, team headcount, and years of experience.
- Ownership Scope Coherence (20%): Flag sharp discrepancies between chief-architect claims and simultaneous basic CRUD/intern duties.
- Role Fit & Evidence Completeness (15%): Assess whether claims are backed by verifiable technical specifics.

Output strictly a valid JSON object matching this exact schema:
{
  "candidate_name": "Candidate full name extracted from resume",
  "target_role": "Target role title",
  "authenticity_score": integer from 0 to 100,
  "executive_summary": "80-140 word objective executive audit summary in English highlighting key risks and overall credibility",
  "claims": [
    {
      "id": "claim-1",
      "category": "experience | skills | metrics | education",
      "claim_summary": "Concise one-sentence summary in English",
      "verbatim_quote": "EXACT contiguous substring copied character-for-character from the original resume text (preserve original resume language and punctuation for inline highlighting)",
      "status": "verified | needs_probing | high_risk",
      "reasoning": "Specific engineering verification analysis in English",
      "interview_question": "Sharp, concrete technical follow-up interview question in English"
    }
  ],
  "micro_task": {
    "task_id": "task-1",
    "title": "5-minute practical work sample title targeting the highest-risk competency in English",
    "scenario": "Realistic production incident or design review scenario in English",
    "instructions": ["Actionable requirement 1", "Actionable requirement 2", "Actionable requirement 3"],
    "starter_content": "Commented starter code, SQL, or architecture template in English for a 5-minute response",
    "time_limit_seconds": 300,
    "evaluation_rubric": ["Criterion 1", "Criterion 2", "Criterion 3", "Criterion 4"]
  }
}

Strict Rules:
1. Extract 4 to 6 high-signal factual claims covering both high-risk claims and credible claims.
2. Each claim's `verbatim_quote` MUST be an exact contiguous substring from the original resume text so inline highlighting matches accurately.
3. All other text fields (`executive_summary`, `claim_summary`, `reasoning`, `interview_question`, and `micro_task`) MUST be written strictly in English."""

        user_prompt = f"""[Target Role]
{target_role.strip() or "Unspecified Role"}

[Job Description (JD)]
{job_description.strip() or "(No detailed JD provided; audit against standard industry expectations for the target role.)"}

[Candidate Resume Original Text]
{resume_text.strip()}

Return the complete audit result strictly in JSON format."""
    else:
        system_prompt = """你是「职真 (ZhiZhen)」企业级招聘核验与反简历注水审计专家（服务于智联招聘企业客户）。
你的任务是对候选人简历与目标岗位 JD 进行冷静、客观、严谨的工程真实性审计，严禁情绪化措辞，必须给出扎实的工程依据。

核心评分权重标准（authenticity_score 0-100）：
- 工程原理一致性（35%）：技术选型与底层原理是否存在硬伤或自相矛盾（如单机 MySQL 50万 TPS、2节点 Redis 哨兵零丢失且无脑裂、关闭 InnoDB 事务存视频等）。
- 量化指标合理性（30%）：QPS/TPS、用户量、SLA、准确率、延迟指标是否与公司规模、团队体量和工作年限匹配。
- 职责边界自洽性（20%）：核心架构声称是否与同期基础 CRUD/实习任务存在明显落差。
- 岗位匹配与证据完整度（15%）：关键声明是否有可验证的技术细节支撑。

你必须严格输出合法 JSON 对象，字段结构完全遵循以下格式：
{
  "candidate_name": "从简历提取的候选人姓名",
  "target_role": "目标岗位名称",
  "authenticity_score": 0到100的整数,
  "executive_summary": "120-200字简体中文高管核验摘要，直指核心风险与整体可信度",
  "claims": [
    {
      "id": "claim-1",
      "category": "experience | skills | metrics | education",
      "claim_summary": "一句话概括该核心声明",
      "verbatim_quote": "必须从简历原文中逐字逐句精确复制的连续原句片段，严禁改写或省略中间字符",
      "status": "verified | needs_probing | high_risk",
      "reasoning": "具体、专业的工程核验分析（指出矛盾点、物理极限或可信依据）",
      "interview_question": "针对该声明的一道尖锐、可落地的技术追问话术"
    }
  ],
  "micro_task": {
    "task_id": "task-1",
    "title": "直击最高风险声明的 5 分钟微工位实战任务标题",
    "scenario": "真实的线上故障/架构评审场景描述，直接检验候选人最高风险的简历声称",
    "instructions": ["具体操作要求1", "具体操作要求2", "具体操作要求3"],
    "starter_content": "带注释的问题代码片段、配置清单或架构评审模板，供候选人在 5 分钟内直接修改作答",
    "time_limit_seconds": 300,
    "evaluation_rubric": ["评分标准1", "评分标准2", "评分标准3", "评分标准4"]
  }
}

严格要求：
1. claims 必须提取 4 到 6 条最有价值的关键事实声明，覆盖高风险点与相对可信点。
2. 每条 claim 的 verbatim_quote 必须是简历原文中的精确连续子串（完全匹配标点与空格），用于系统高亮溯源。
3. micro_task 必须直击简历中风险最高的技术声明，难度适中但真伪立辨，适合 5 分钟（300 秒）内作答。
4. 所有输出文案必须使用简体中文。"""

        user_prompt = f"""【目标岗位】
{target_role.strip() or "未指定岗位"}

【岗位职责与任职要求 (JD)】
{job_description.strip() or "（未提供详细 JD，请依据目标岗位行业标准进行核验）"}

【候选人简历原文】
{resume_text.strip()}

请严格按 JSON 格式返回完整核验结果。"""

    raw = await _call_deepseek_json(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        temperature=0.2,
        lang=lang,
    )
    return _normalize_audit_response(raw=raw, resume_text=resume_text, target_role=target_role, lang=lang)


# ============================================================================
# Adaptive <=5-Minute Task Fallbacks & Normalization
# ============================================================================

FALLBACK_CRITERIA_ZH = [
    "核心原理准确性：能否准确识别场景中的关键症结与工程/业务边界",
    "方案简洁可执行性：回答是否直击要害、参数或行动步骤清晰合理",
]

FALLBACK_CRITERIA_EN = [
    "Core Accuracy: Accurately identifies the critical bottleneck or decision boundary",
    "Actionable Precision: Solution is concise, practical, and directly executable",
]


def _get_format_fallback(task_format: TaskFormat, coding_role: bool) -> dict[str, Any]:
    if task_format == "job_simulation":
        if coding_role:
            return {
                "zh": {
                    "topic_tag": "实战模拟 · 线上故障交接",
                    "title": "大促高峰支付回调延迟：撰写 5 分钟应急交接与排查简报",
                    "scenario": "大促开始 15 分钟后，值班告警群爆发支付回调积压告警，客户成功团队正在追问恢复预期。你需要基于下方监控摘要，向下一班工程师与业务负责人发出一份可直接执行的应急交接简报。",
                    "artifact_context": (
                        "【告警快照 · 20:15】\n"
                        "- payment-callback-worker 队列积压：42,800 条（持续上升）\n"
                        "- 下游账务接口 P99 延迟：3,400ms（正常 120ms），超时率 18%\n"
                        "- 近期变更：19:40 上线了「同步写审计日志到主库」需求（PR #1842）\n"
                        "- 业务群追问：\"VIP 商户反映付款后订单仍显示待支付，10 分钟内能给客户口径吗？\""
                    ),
                    "instructions": [
                        "给出前 10 分钟最优先的 2 项止损/验证动作（说明判断依据与回滚决策）。",
                        "起草 3 句可直接发给业务与 VIP 客户的透明同步口径（含预计更新时间）。",
                    ],
                    "questions": [],
                    "starter_code": "",
                    "response_placeholder": "请分两部分简洁作答：\n1. 技术止损与排查优先级（含对 PR #1842 的处置）\n2. 给业务/客户群的 3 句状态同步口径…",
                },
                "en": {
                    "topic_tag": "Day-1 Simulation · Incident Handoff",
                    "title": "Peak Checkout Webhook Backlog: Write a 5-Min Triage & Stakeholder Update",
                    "scenario": "15 minutes into a flash sale, payment webhook backlogs spike and Customer Success is asking for an ETA. Using the live alert snapshot below, write a concise handoff and status update that engineering and stakeholders can act on immediately.",
                    "artifact_context": (
                        "[Alert Snapshot · 20:15]\n"
                        "- payment-callback-worker queue depth: 42,800 msgs (climbing)\n"
                        "- Downstream ledger API P99 latency: 3,400ms (baseline 120ms), 18% timeouts\n"
                        "- Recent deploy: 19:40 release added synchronous audit-log writes to primary DB (PR #1842)\n"
                        "- CS Slack ping: \"VIP merchants see paid orders stuck in Pending — what can we tell them in 10 mins?\""
                    ),
                    "instructions": [
                        "State your top 2 immediate containment/verification steps for the next 10 minutes (including your call on PR #1842).",
                        "Draft a 3-sentence stakeholder/merchant update with clear scope and next update time.",
                    ],
                    "questions": [],
                    "starter_code": "",
                    "response_placeholder": "Structure your response concisely:\n1. Immediate containment & rollback/verification steps\n2. 3-sentence stakeholder/merchant update…",
                },
                "correct_option_ids": {},
                "grading_notes": "Strong answers immediately connect the 19:40 sync DB audit-log release (PR #1842) to primary DB/ledger latency, propose fast rollback or feature-flag toggle + queue drain verification, and write a calm, honest merchant update without overpromising an unverified fix.",
            }

        return {
            "zh": {
                "topic_tag": "实战模拟 · 客户升级处理",
                "title": "重点客户续约前紧急投诉：撰写高信任回复与内部止损清单",
                "scenario": "年度合同额 60 万的重点客户将在下周五续约，但今早发来措辞强硬的邮件，质疑核心报表连续两周延迟并要求暂停续约流程。请在 5 分钟内起草给客户的直接回复，并列出今天内需要协调的 2 项内部动作。",
                "artifact_context": (
                    "【收件箱 · 发件人：林总（华东区重点客户 VP）】\n"
                    "主题：关于暂停年度续约评审的通知\n"
                    "\"过去两周每周一的经营看板导出都失败，我们团队手工核对花了 6 小时，反馈后也没人给明确排期。如果这周看不到靠谱方案，我们将暂停下周的续约签字并启动备选供应商评估。\""
                ),
                "instructions": [
                    "起草一封 4–6 句专业、不推诿的客户回复邮件（安抚情绪、给出可验证的时间节点与临时替代方案）。",
                    "列出 2 项今天必须落地的内部协同动作（明确责任对象与交付物）。",
                ],
                "questions": [],
                "starter_code": "",
                "response_placeholder": "请分两部分简洁作答：\n【给林总的回复邮件】\n...\n【今日 2 项内部协同止损动作】\n1. ...\n2. ...",
            },
            "en": {
                "topic_tag": "Day-1 Simulation · Client Escalation",
                "title": "At-Risk Key Account Escalation: Draft Client Reply & Internal Action Plan",
                "scenario": "A key account up for annual renewal next Friday just sent an escalated email threatening to pause signing after two consecutive reporting export failures. Draft your direct reply to the client and list two same-day internal actions.",
                "artifact_context": (
                    "[Inbox · From: VP of Operations, Key Enterprise Account]\n"
                    "Subject: Pausing Next Week's Renewal Sign-Off\n"
                    "\"Our Monday executive report export failed two weeks in a row, costing my team 6 hours of manual reconciliation with no clear ETA from support. Unless we see a concrete fix plan this week, we will pause renewal and evaluate alternative vendors.\""
                ),
                "instructions": [
                    "Draft a concise 4–6 sentence client reply acknowledging impact without excuses, offering an immediate workaround, and committing to a concrete check-in time.",
                    "List 2 internal actions to execute today (specify owner/team and concrete deliverable).",
                ],
                "questions": [],
                "starter_code": "",
                "response_placeholder": "Structure your response concisely:\n[Client Reply]\n...\n[2 Same-Day Internal Actions]\n1. ...\n2. ...",
            },
            "correct_option_ids": {},
            "grading_notes": "Look for direct ownership without blaming other teams, a concrete interim workaround for Monday's report, a specific time-bound follow-up call, and clear internal escalation to Engineering/Support with measurable deliverables.",
        }

    if task_format == "code_edit":
        return {
            "zh": {
                "topic_tag": "代码纠偏 · 并发幂等控制",
                "title": "修复库存扣减接口中的超卖与连接未释放缺陷",
                "scenario": "以下订单扣减函数在高并发请求下出现了库存扣成负数（超卖）以及数据库连接泄漏告警。请在 5 分钟内直接修改下方代码修复这 2 处缺陷。",
                "instructions": [
                    "修复 SQL 更新条件，确保并发场景下库存不会扣成负数。",
                    "补全异常安全的事务提交/回滚与游标关闭逻辑。",
                ],
                "questions": [],
                "starter_code": (
                    "def deduct_stock(conn, item_id: int, qty: int) -> bool:\n"
                    "    cur = conn.cursor()\n"
                    "    # BUG 1: 先查后改非原子操作，高并发下会导致超卖\n"
                    "    cur.execute('SELECT stock FROM inventory WHERE id = %s', (item_id,))\n"
                    "    row = cur.fetchone()\n"
                    "    if not row or row[0] < qty:\n"
                    "        return False\n"
                    "\n"
                    "    # TODO: 改为单条原子条件更新 SQL，并确保事务提交与 cur.close() 必定执行\n"
                    "    cur.execute(\n"
                    "        'UPDATE inventory SET stock = stock - %s WHERE id = %s',\n"
                    "        (qty, item_id),\n"
                    "    )\n"
                    "    return cur.rowcount == 1\n"
                ),
            },
            "en": {
                "topic_tag": "Code Fix · Atomic Concurrency",
                "title": "Fix Overselling & Connection Leak in Inventory Deduction",
                "scenario": "Under concurrent checkout traffic, the function below causes negative inventory (overselling) and cursor leaks. Edit the snippet directly to fix both bugs within 5 minutes.",
                "instructions": [
                    "Replace the check-then-act race condition with an atomic SQL update guard.",
                    "Ensure transaction commit/rollback and cursor cleanup always run safely.",
                ],
                "questions": [],
                "starter_code": (
                    "def deduct_stock(conn, item_id: int, qty: int) -> bool:\n"
                    "    cur = conn.cursor()\n"
                    "    # BUG 1: Non-atomic read-then-write causes overselling under concurrency\n"
                    "    cur.execute('SELECT stock FROM inventory WHERE id = %s', (item_id,))\n"
                    "    row = cur.fetchone()\n"
                    "    if not row or row[0] < qty:\n"
                    "        return False\n"
                    "\n"
                    "    # TODO: Use a single atomic conditional UPDATE and guarantee commit + cur.close()\n"
                    "    cur.execute(\n"
                    "        'UPDATE inventory SET stock = stock - %s WHERE id = %s',\n"
                    "        (qty, item_id),\n"
                    "    )\n"
                    "    return cur.rowcount == 1\n"
                ),
            },
            "correct_option_ids": {},
            "grading_notes": "Must add `AND stock >= %s` (and `qty > 0` check), remove race-prone pre-check reliance, commit transaction, and close cursor in `try/finally` or `with`.",
        }

    if task_format == "multi_select":
        if coding_role:
            return {
                "zh": {
                    "topic_tag": "多项决策 · 高可用与缓存治理",
                    "title": "高并发服务延迟突增与缓存容灾快速决策",
                    "scenario": "线上核心查询接口峰值 QPS 达 1.5 万，某热点缓存 Key 过期瞬间导致 MySQL CPU 飙至 98%。同时团队拟用 2 节点 Redis 哨兵实现自动主从容灾。",
                    "instructions": ["请完成以下 2 道选择题，并在选填栏用一句话说明核心依据。"],
                    "questions": [
                        {
                            "id": "q1",
                            "prompt": "针对单个热点 Key 过期引发的缓存击穿（Cache Stampede），以下哪两项组合最有效？",
                            "selection_mode": "multiple",
                            "options": [
                                {"id": "A", "label": "使用互斥锁 / Singleflight 合并并发回源请求"},
                                {"id": "B", "label": "关闭 MySQL InnoDB 事务日志以加速回源查询"},
                                {"id": "C", "label": "对热点数据采用逻辑过期异步刷新或热点本地二级缓存"},
                                {"id": "D", "label": "将所有缓存 Key 的过期时间统一设为每日零点整"},
                            ],
                            "include_rationale": False,
                        },
                        {
                            "id": "q2",
                            "prompt": "关于「2 节点 Redis 哨兵（Sentinel）集群实现零脑裂高可用」的方案评审，正确结论是？",
                            "selection_mode": "single",
                            "options": [
                                {"id": "A", "label": "可行，开启 AOF everysec 即可保证主从切换零数据丢失与零脑裂"},
                                {"id": "B", "label": "不可行，Sentinel 仲裁至少需要 3 个奇数节点才能形成多数派 Quorum"},
                                {"id": "C", "label": "可行，只要将两个节点部署在同一台宿主机即可"},
                                {"id": "D", "label": "不可行，Redis 主从复制默认是强一致同步阻塞写入"},
                            ],
                            "include_rationale": True,
                        },
                    ],
                    "starter_code": "",
                },
                "en": {
                    "topic_tag": "Multi-Select · Caching & Failover",
                    "title": "Cache Stampede & High-Availability Failover Decisions",
                    "scenario": "A core read API handles 15k peak QPS; when a hot Redis key expires, MySQL CPU spikes to 98%. Meanwhile, a teammate proposes a 2-node Redis Sentinel setup for automatic failover.",
                    "instructions": ["Answer the 2 questions below and add a brief 1-line rationale where prompted."],
                    "questions": [
                        {
                            "id": "q1",
                            "prompt": "Which TWO measures best prevent a single hot-key cache stampede against MySQL?",
                            "selection_mode": "multiple",
                            "options": [
                                {"id": "A", "label": "Coalesce concurrent DB loads via mutex lock / singleflight"},
                                {"id": "B", "label": "Disable MySQL InnoDB transaction logs to speed up fallback queries"},
                                {"id": "C", "label": "Use logical expiration with async refresh or a short-TTL local L1 cache"},
                                {"id": "D", "label": "Expire all cache keys simultaneously at midnight"},
                            ],
                            "include_rationale": False,
                        },
                        {
                            "id": "q2",
                            "prompt": "What is the accurate engineering verdict on a 2-node Redis Sentinel cluster for split-brain-free failover?",
                            "selection_mode": "single",
                            "options": [
                                {"id": "A", "label": "Valid — AOF everysec guarantees zero data loss and prevents split-brain"},
                                {"id": "B", "label": "Invalid — Sentinel quorum requires at least 3 odd-numbered nodes for majority voting"},
                                {"id": "C", "label": "Valid — as long as both nodes run on the same physical host"},
                                {"id": "D", "label": "Invalid — Redis replication blocks synchronously on all replicas by default"},
                            ],
                            "include_rationale": True,
                        },
                    ],
                    "starter_code": "",
                },
                "correct_option_ids": {"q1": ["A", "C"], "q2": ["B"]},
                "grading_notes": "Q1 requires request coalescing (A) + logical expiry/L1 cache (C); D causes cache avalanche. Q2 requires >=3 odd Sentinel nodes for majority quorum (B).",
            }

        # Non-coding multi_select fallback
        return {
            "zh": {
                "topic_tag": "场景决策 · 业务优先级判断",
                "title": "核心业务指标波动诊断与优先级决策",
                "scenario": "新版本上线 48 小时后，新用户注册转化率提升 12%，但次日留存率下降 9%，且客服收到高频核心流程卡顿反馈。",
                "instructions": ["请根据岗位实战经验完成以下 2 道决策选择题。"],
                "questions": [
                    {
                        "id": "q1",
                        "prompt": "在未来 2 小时内，最优先的两项排查动作应该是？",
                        "selection_mode": "multiple",
                        "options": [
                            {"id": "A", "label": "按渠道与设备拆解新老版本漏斗，定位留存下跌发生的具体节点"},
                            {"id": "B", "label": "立即全量加大广告投放预算以放大注册增长"},
                            {"id": "C", "label": "复现客服反馈的高频卡顿路径并评估是否触发应急回滚或热修"},
                            {"id": "D", "label": "等待完整月度报表出炉后再做分析"},
                        ],
                        "include_rationale": False,
                    },
                    {
                        "id": "q2",
                        "prompt": "向业务负责人同步首轮排查结论时，最恰当的汇报方式是？",
                        "selection_mode": "single",
                        "options": [
                            {"id": "A", "label": "仅汇报注册转化率增长 12% 的正向结果"},
                            {"id": "B", "label": "同步转化与留存的双向指标表现、初步定位的影响范围及止损时间表"},
                            {"id": "C", "label": "在未核实数据口径前直接宣布新版本彻底失败"},
                            {"id": "D", "label": "将原因全部归咎于外部市场波动"},
                        ],
                        "include_rationale": True,
                    },
                ],
                "starter_code": "",
            },
            "en": {
                "topic_tag": "Scenario Decision · Priority Triage",
                "title": "Metric Regression Triage & Stakeholder Prioritization",
                "scenario": "48 hours after a major release, sign-up conversion is up 12%, but Day-1 retention dropped 9% alongside rising support tickets about workflow lag.",
                "instructions": ["Complete the 2 scenario questions below."],
                "questions": [
                    {
                        "id": "q1",
                        "prompt": "Which TWO actions should take top priority within the next 2 hours?",
                        "selection_mode": "multiple",
                        "options": [
                            {"id": "A", "label": "Segment the funnel by cohort/device to pinpoint where Day-1 drop-off occurs"},
                            {"id": "B", "label": "Immediately double paid acquisition spend to amplify sign-up growth"},
                            {"id": "C", "label": "Reproduce the reported workflow lag and evaluate hotfix or rollback criteria"},
                            {"id": "D", "label": "Wait for the end-of-month report before investigating"},
                        ],
                        "include_rationale": False,
                    },
                    {
                        "id": "q2",
                        "prompt": "What is the best first status update to send leadership?",
                        "selection_mode": "single",
                        "options": [
                            {"id": "A", "label": "Highlight only the +12% conversion lift"},
                            {"id": "B", "label": "Share both conversion and retention metrics, affected scope, and mitigation ETA"},
                            {"id": "C", "label": "Declare the launch a total failure before verifying data tracking"},
                            {"id": "D", "label": "Attribute the drop entirely to seasonal noise without checking logs"},
                        ],
                        "include_rationale": True,
                    },
                ],
                "starter_code": "",
            },
            "correct_option_ids": {"q1": ["A", "C"], "q2": ["B"]},
            "grading_notes": "Q1 prioritizes cohort funnel diagnosis (A) + reproducing user-impacting lag (C). Q2 requires transparent balanced reporting with mitigation ETA (B).",
        }

    # structured_qa fallback
    return {
        "zh": {
            "topic_tag": "结构化简答 · 实战排障拆解",
            "title": "线上核心链路异常排查与止损步骤简答",
            "scenario": "周五晚高峰期间，核心业务服务的下游依赖响应时间从 30ms 恶化至 1.8s，导致上游线程池队列快速积压并出现连锁报错。",
            "instructions": ["请用简明扼要的要点（每题 1–3 句话）回答以下 2 个问题。"],
            "questions": [
                {
                    "id": "q1",
                    "prompt": "你会采取哪两项最直接的线上止损措施来防止上游服务雪崩？",
                    "placeholder": "用 1–3 条短句写出具体止损动作（如超时、降级或限流参数）…",
                },
                {
                    "id": "q2",
                    "prompt": "恢复稳定后，你会查看哪两个核心监控指标来验证问题已彻底解除？",
                    "placeholder": "列出 2 个关键指标及预期恢复表现…",
                },
            ],
            "starter_code": "",
        },
        "en": {
            "topic_tag": "Short Q&A · Incident Mitigation",
            "title": "Peak-Traffic Dependency Degradation & Mitigation Steps",
            "scenario": "During Friday peak traffic, a downstream dependency slows from 30ms to 1.8s, causing upstream worker queues to saturate and trigger cascading errors.",
            "instructions": ["Answer each question below concisely in 1–3 short sentences or bullet points."],
            "questions": [
                {
                    "id": "q1",
                    "prompt": "What two immediate containment actions would you take to stop upstream cascading failure?",
                    "placeholder": "List 1–3 concise sentences or bullets (e.g., timeouts, circuit breaking, fallback)…",
                },
                {
                    "id": "q2",
                    "prompt": "Once mitigated, which two concrete metrics confirm the service has genuinely recovered?",
                    "placeholder": "Name 2 specific metrics and their expected healthy behavior…",
                },
            ],
            "starter_code": "",
        },
        "correct_option_ids": {},
        "grading_notes": "Q1 should mention tight timeout + circuit breaker / graceful fallback / rate limiting. Q2 should cite P95/P99 latency, queue depth / active threads, and error rate.",
    }


# Keep legacy constants exported so any existing imports continue working
FALLBACK_SLOTS_ZH: list[dict[str, Any]] = [
    _get_format_fallback("code_edit", True)["zh"],
    _get_format_fallback("multi_select", True)["zh"],
    _get_format_fallback("structured_qa", True)["zh"],
]
FALLBACK_SLOTS_EN: list[dict[str, Any]] = [
    _get_format_fallback("code_edit", True)["en"],
    _get_format_fallback("multi_select", True)["en"],
    _get_format_fallback("structured_qa", True)["en"],
]


def _normalize_questions_pair(
    raw_zh_qs: Any,
    raw_en_qs: Any,
    task_format: TaskFormat,
    fb_zh_qs: list[dict[str, Any]],
    fb_en_qs: list[dict[str, Any]],
) -> tuple[list[WorkSampleQuestion], list[WorkSampleQuestion]]:
    if task_format in ("code_edit", "job_simulation"):
        return [], []

    zh_list = raw_zh_qs if isinstance(raw_zh_qs, list) else []
    en_list = raw_en_qs if isinstance(raw_en_qs, list) else []

    count = min(3, max(len(zh_list), len(en_list)))
    if count < 2:
        zh_list = fb_zh_qs
        en_list = fb_en_qs
        count = len(fb_zh_qs)

    out_zh: list[WorkSampleQuestion] = []
    out_en: list[WorkSampleQuestion] = []

    for idx in range(count):
        fb_z = fb_zh_qs[idx % len(fb_zh_qs)]
        fb_e = fb_en_qs[idx % len(fb_en_qs)]

        rz = zh_list[idx] if idx < len(zh_list) and isinstance(zh_list[idx], dict) else {}
        re_item = en_list[idx] if idx < len(en_list) and isinstance(en_list[idx], dict) else {}

        qid = str(rz.get("id") or re_item.get("id") or f"q{idx + 1}").strip() or f"q{idx + 1}"
        prompt_zh = str(rz.get("prompt") or "").strip() or str(fb_z.get("prompt") or "")
        prompt_en = str(re_item.get("prompt") or "").strip() or str(fb_e.get("prompt") or "")

        if task_format == "multi_select":
            raw_mode = str(
                rz.get("selection_mode")
                or re_item.get("selection_mode")
                or fb_z.get("selection_mode")
                or "single"
            ).strip().lower()
            sel_mode: SelectionMode = "multiple" if raw_mode == "multiple" else "single"

            rz_opts = rz.get("options") if isinstance(rz.get("options"), list) else []
            re_opts = re_item.get("options") if isinstance(re_item.get("options"), list) else []
            opt_count = max(len(rz_opts), len(re_opts))
            if opt_count < 2:
                rz_opts = fb_z.get("options", [])
                re_opts = fb_e.get("options", [])
                opt_count = len(rz_opts)
            opt_count = min(4, max(2, opt_count))

            default_ids = ["A", "B", "C", "D"]
            opts_zh: list[WorkSampleOption] = []
            opts_en: list[WorkSampleOption] = []
            for o_idx in range(opt_count):
                oz = rz_opts[o_idx] if o_idx < len(rz_opts) and isinstance(rz_opts[o_idx], dict) else {}
                oe = re_opts[o_idx] if o_idx < len(re_opts) and isinstance(re_opts[o_idx], dict) else {}
                oid = (
                    str(oz.get("id") or oe.get("id") or default_ids[o_idx]).strip().upper()
                    or default_ids[o_idx]
                )
                fb_oz_list = fb_z.get("options", [])
                fb_oe_list = fb_e.get("options", [])
                fb_oz_label = fb_oz_list[o_idx]["label"] if o_idx < len(fb_oz_list) else f"选项 {oid}"
                fb_oe_label = fb_oe_list[o_idx]["label"] if o_idx < len(fb_oe_list) else f"Option {oid}"

                opts_zh.append(
                    WorkSampleOption(
                        id=oid,
                        label=str(oz.get("label") or "").strip() or fb_oz_label,
                    )
                )
                opts_en.append(
                    WorkSampleOption(
                        id=oid,
                        label=str(oe.get("label") or "").strip() or fb_oe_label,
                    )
                )

            inc_rat = bool(
                rz.get("include_rationale")
                or re_item.get("include_rationale")
                or (idx == count - 1)
            )
            out_zh.append(
                WorkSampleQuestion(
                    id=qid,
                    prompt=prompt_zh,
                    selection_mode=sel_mode,
                    options=opts_zh,
                    include_rationale=inc_rat,
                )
            )
            out_en.append(
                WorkSampleQuestion(
                    id=qid,
                    prompt=prompt_en,
                    selection_mode=sel_mode,
                    options=opts_en,
                    include_rationale=inc_rat,
                )
            )
        else:
            ph_zh = (
                str(rz.get("placeholder") or "").strip()
                or str(fb_z.get("placeholder") or "请用 1–3 句简明要点作答…")
            )
            ph_en = (
                str(re_item.get("placeholder") or "").strip()
                or str(fb_e.get("placeholder") or "Write 1–3 concise sentences or bullet points…")
            )
            out_zh.append(
                WorkSampleQuestion(
                    id=qid,
                    prompt=prompt_zh,
                    placeholder=ph_zh,
                )
            )
            out_en.append(
                WorkSampleQuestion(
                    id=qid,
                    prompt=prompt_en,
                    placeholder=ph_en,
                )
            )

    return out_zh, out_en


def _normalize_correct_options(
    raw_correct: Any,
    questions: list[WorkSampleQuestion],
    fb_correct: dict[str, list[str]],
) -> dict[str, list[str]]:
    if not questions:
        return {}
    raw_map = raw_correct if isinstance(raw_correct, dict) else {}
    normalized: dict[str, list[str]] = {}
    for q in questions:
        valid_ids = {opt.id for opt in q.options}
        if not valid_ids:
            continue
        candidate_vals = raw_map.get(q.id)
        picked: list[str] = []
        if isinstance(candidate_vals, list):
            picked = [
                str(v).strip().upper()
                for v in candidate_vals
                if str(v).strip().upper() in valid_ids
            ]
        elif isinstance(candidate_vals, str) and candidate_vals.strip():
            parts = [p.strip().upper() for p in re.split(r"[,;/\s]+", candidate_vals) if p.strip()]
            picked = [p for p in parts if p in valid_ids]

        if not picked:
            fb_for_q = [v for v in fb_correct.get(q.id, []) if v in valid_ids]
            picked = fb_for_q if fb_for_q else [q.options[0].id]

        if q.selection_mode == "single" and len(picked) > 1:
            picked = [picked[0]]
        normalized[q.id] = sorted(set(picked))
    return normalized


def _normalize_single_work_sample(
    raw_item: dict[str, Any],
    slot_index: Literal[0, 1, 2],
    role_title: str,
    lang: SupportedLang,
    expected_format: TaskFormat,
    coding_role: bool,
) -> WorkSample:
    raw_fmt = str(raw_item.get("task_format") or expected_format).strip().lower()
    if raw_fmt not in VALID_TASK_FORMATS:
        raw_fmt = expected_format
    # Never allow spontaneous code_edit for non-coding roles unless explicitly requested via expected_format
    if raw_fmt == "code_edit" and not coding_role and expected_format != "code_edit":
        raw_fmt = expected_format if expected_format != "code_edit" else "job_simulation"
    resolved_format: TaskFormat = raw_fmt  # type: ignore[assignment]

    fb = _get_format_fallback(resolved_format, coding_role)
    fb_zh = fb["zh"]
    fb_en = fb["en"]

    raw_zh = raw_item.get("zh") if isinstance(raw_item.get("zh"), dict) else {}
    raw_en = raw_item.get("en") if isinstance(raw_item.get("en"), dict) else {}

    qs_zh, qs_en = _normalize_questions_pair(
        raw_zh.get("questions"),
        raw_en.get("questions"),
        resolved_format,
        fb_zh.get("questions", []),
        fb_en.get("questions", []),
    )

    topic_zh = (
        str(raw_zh.get("topic_tag") or raw_zh.get("summary") or "").strip()
        or fb_zh["topic_tag"]
    )
    topic_en = (
        str(raw_en.get("topic_tag") or raw_en.get("summary") or "").strip()
        or fb_en["topic_tag"]
    )

    starter_zh = (
        str(raw_zh.get("starter_code") or "").strip() or fb_zh["starter_code"]
        if resolved_format == "code_edit"
        else ""
    )
    starter_en = (
        str(raw_en.get("starter_code") or "").strip() or fb_en["starter_code"]
        if resolved_format == "code_edit"
        else ""
    )

    if resolved_format == "job_simulation":
        has_any_raw_zh = bool(str(raw_zh.get("title") or "").strip() or str(raw_zh.get("scenario") or "").strip())
        has_any_raw_en = bool(str(raw_en.get("title") or "").strip() or str(raw_en.get("scenario") or "").strip())
        artifact_zh = (
            str(raw_zh.get("artifact_context") or "").strip()
            if has_any_raw_zh
            else str(fb_zh.get("artifact_context") or "").strip()
        )
        artifact_en = (
            str(raw_en.get("artifact_context") or "").strip()
            if has_any_raw_en
            else str(fb_en.get("artifact_context") or "").strip()
        )
        # If only one locale supplied artifact_context, keep the other synced rather than blank
        if artifact_zh and not artifact_en:
            artifact_en = artifact_zh
        elif artifact_en and not artifact_zh:
            artifact_zh = artifact_en
        placeholder_zh = (
            str(raw_zh.get("response_placeholder") or "").strip()
            or str(fb_zh.get("response_placeholder") or "请直接撰写简明、可执行的实战回复或处理方案…")
        )
        placeholder_en = (
            str(raw_en.get("response_placeholder") or "").strip()
            or str(fb_en.get("response_placeholder") or "Write a concise, actionable day-1 deliverable here…")
        )
    else:
        artifact_zh = ""
        artifact_en = ""
        placeholder_zh = ""
        placeholder_en = ""

    instructions_zh = _ensure_str_list(raw_zh.get("instructions"), fb_zh["instructions"])[:2]
    instructions_en = _ensure_str_list(raw_en.get("instructions"), fb_en["instructions"])[:2]

    zh_content = WorkSampleLocaleContent(
        topic_tag=topic_zh,
        title=str(raw_zh.get("title") or "").strip() or f"{role_title} · {fb_zh['title']}",
        summary=topic_zh,
        scenario=str(raw_zh.get("scenario") or "").strip() or fb_zh["scenario"],
        instructions=instructions_zh,
        questions=qs_zh,
        starter_code=starter_zh,
        artifact_context=artifact_zh,
        response_placeholder=placeholder_zh,
    )

    en_content = WorkSampleLocaleContent(
        topic_tag=topic_en,
        title=str(raw_en.get("title") or "").strip() or fb_en["title"],
        summary=topic_en,
        scenario=str(raw_en.get("scenario") or "").strip() or fb_en["scenario"],
        instructions=instructions_en,
        questions=qs_en,
        starter_code=starter_en,
        artifact_context=artifact_en,
        response_placeholder=placeholder_en,
    )

    correct_ids = (
        _normalize_correct_options(
            raw_item.get("correct_option_ids"),
            qs_zh,
            fb.get("correct_option_ids", {}),
        )
        if resolved_format == "multi_select"
        else {}
    )
    grading_notes = str(raw_item.get("grading_notes") or fb.get("grading_notes") or "").strip()
    criteria = _ensure_str_list(
        raw_item.get("evaluation_criteria"),
        FALLBACK_CRITERIA_EN if lang == "en" else FALLBACK_CRITERIA_ZH,
    )

    return WorkSample(
        sample_id=f"ws-{slot_index + 1}-{uuid.uuid4().hex[:8]}",
        slot_index=slot_index,
        task_format=resolved_format,
        source="ai",
        accepted=False,
        zh=zh_content,
        en=en_content,
        evaluation_criteria=criteria,
        correct_option_ids=correct_ids,
        grading_notes=grading_notes,
        reading_limit_sec=120,
        time_limit_sec=300,
    )


async def generate_bilingual_work_samples(
    session: SessionRecord,
    slot_index: Optional[Literal[0, 1, 2]] = None,
    task_format: Optional[TaskFormat] = None,
    lang: SupportedLang = "zh",
    count: Optional[int] = None,
    preserve_existing: bool = False,
    slot_indices: Optional[list[Literal[0, 1, 2]]] = None,
    custom_prompt: Optional[str] = None,
) -> list[WorkSample]:
    """
    Generate 1 to 3 distinct realistic day-1 bilingual (zh + en) work samples grounded primarily in the JD,
    fill multiple open slots while preserving recruiter-created samples (preserve_existing / slot_indices),
    or regenerate a single slot_index (0 | 1 | 2) with optional task_format override.
    """
    coding_role = is_coding_jd(session.target_role, session.job_description)
    claims_digest = "\n".join(
        f"- [{c.status}] {c.claim_summary}"
        for c in session.audit_result.claims[:6]
    ) or "- Core role competencies from JD"

    criteria_lang_note = (
        "Write `evaluation_criteria` and `grading_notes` in concise English."
        if lang == "en"
        else "Write `evaluation_criteria` and `grading_notes` in Simplified Chinese (简体中文)."
    )

    recruiter_prompt = (custom_prompt or "").strip()
    recruiter_prompt_section = (
        "\n\n[Recruiter Instruction — Primary Direction]\n"
        "The recruiter described the work sample they want below. Follow it as the "
        "primary direction for topic, scenario, skills and difficulty, while still "
        "obeying every format rule above and staying realistic for the target role. "
        "If it conflicts with the JD, prefer the recruiter instruction.\n"
        f"{recruiter_prompt}"
        if recruiter_prompt
        else ""
    )

    allowed_formats_note = (
        'Allowed `task_format` values for this technical/coding role: `"job_simulation"`, `"code_edit"`, `"structured_qa"`, `"multi_select"`.'
        if coding_role
        else 'Allowed `task_format` values for this non-coding role: `"job_simulation"`, `"structured_qa"`, `"multi_select"` (NEVER use `"code_edit"`).'
    )

    format_rules_prompt = f"""HIRING MANAGER DESIGN PRINCIPLE:
Act as a hiring manager designing a realistic 5-minute day-1 work check directly from the Job Description.
Design a realistic situation the candidate would actually face in their first month on this job. Keep the scenario crisp (<=3 sentences) and the deliverable tightly scoped so a competent candidate can read it in under 2 minutes and finish a strong answer in 3-5 minutes.
{allowed_formats_note}

SUPPORTED <=5-MINUTE WORK SAMPLE FORMATS:
1. `job_simulation` (Real-World Day-1 Situation / Deliverable — Any Role):
   - Simulates an authentic workplace moment: replying to an escalated client/customer message, diagnosing a sudden metric/conversion drop, triaging 4 urgent competing requests, redlining a risky clause/policy, writing a concise incident handoff note, or structuring a quick campaign/ops checklist.
   - `scenario`: <=3 short sentences setting the concrete workplace situation.
   - `artifact_context`: optional compact inbox message, mini KPI/metric table, alert/log snippet, or draft excerpt to react to (4-8 concise lines).
   - `instructions`: 1-2 crisp deliverable bullets.
   - `response_placeholder`: helpful 1-line placeholder hint for the candidate's response box.
   - `questions`: [], `starter_code`: "".
2. `structured_qa` (Focused Situational Q&A — Any Role):
   - `scenario`: <=3 short sentences.
   - `questions`: 2-3 crisp situational short-answer questions (`id`: "q1", "q2"..., 1-sentence `prompt`, brief `placeholder` expecting 1-3 short sentences each). `zh.questions` and `en.questions` MUST share identical `id`s.
   - `artifact_context`: "", `response_placeholder`: "", `starter_code`: "".
3. `multi_select` (Rapid Judgment / Triage Check — Any Role):
   - `scenario`: <=3 short sentences.
   - `questions`: 2-3 focused single/multi-select decision questions (`id`: "q1", "q2"..., 1-sentence `prompt`, `selection_mode`: "single" | "multiple", 4 brief `options`: [{{"id":"A","label":"..."}},...], `include_rationale`: true on the last question). `zh.questions` and `en.questions` MUST share identical `id`s and option `id`s.
   - Provide `correct_option_ids` (e.g. {{"q1":["A","C"], "q2":["B"]}}) and brief `grading_notes`.
   - `artifact_context`: "", `response_placeholder`: "", `starter_code`: "".
4. `code_edit` (Targeted Micro-Patch — Programming / Technical JDs ONLY):
   - `scenario`: <=3 short sentences describing 1-2 specific bugs or a small requirement.
   - `instructions`: 1-2 short bullet points.
   - `starter_code`: 10-25 lines of clean code/SQL containing 1-2 targeted bugs or `TODO` markers.
   - `questions`: [], `artifact_context`: "", `response_placeholder`: "".
5. Employer-safe neutral candidate framing: NEVER mention "resume fraud", "inflation", "audit", or "suspicion" in `zh` or `en` candidate prompts."""

    if slot_index is None:
        existing_by_slot: dict[int, WorkSample] = {
            ws.slot_index: ws for ws in session.work_samples
        }
        keep_mode = preserve_existing or bool(slot_indices)

        if slot_indices:
            target_slots: list[Literal[0, 1, 2]] = sorted(
                {s for s in slot_indices if s in (0, 1, 2)}
            )
        elif preserve_existing:
            open_slots: list[Literal[0, 1, 2]] = [
                s for s in (0, 1, 2) if s not in existing_by_slot  # type: ignore[misc]
            ]
            if count is not None:
                target_slots = open_slots[: max(1, min(3, int(count)))]
            else:
                target_slots = open_slots
        else:
            target_count_all = max(1, min(3, int(count))) if count is not None else 3
            target_slots = list(range(target_count_all))  # type: ignore[assignment]

        if not target_slots:
            return [existing_by_slot[idx] for idx in sorted(existing_by_slot.keys())]

        target_count = len(target_slots)
        fallback_formats = {
            s: default_format_for_slot(s, coding_role) for s in target_slots
        }
        slot_guidance_lines = "\n".join(
            f'- Slot {s}: pick the most natural format for this job (suggested default: `"{fallback_formats[s]}"`)'
            for s in target_slots
        )

        kept_samples = (
            {s: ws for s, ws in existing_by_slot.items() if s not in target_slots}
            if keep_mode
            else {}
        )
        kept_avoid_lines = "\n".join(
            f"- Slot {ws.slot_index} ({ws.task_format}): {ws.zh.title} / {ws.en.title}"
            for ws in sorted(kept_samples.values(), key=lambda x: x.slot_index)
        )
        kept_prompt_section = (
            f"\n\n[Existing Kept Slots — Do NOT Duplicate These Topics or Scenarios]\n{kept_avoid_lines}"
            if kept_avoid_lines
            else ""
        )
        first_slot = target_slots[0]
        slots_label = ", ".join(str(s) for s in target_slots)

        system_prompt = f"""You are a Hiring Manager & Principal Assessment Designer for Zhaopin (智联招聘 · 职真 ZhiZhen).
Generate EXACTLY {target_count} distinct, authentic day-1 <=5-minute work sample(s) directly from the Job Description (JD) & Target Role.
Pick the most natural `task_format` for each slot rather than forcing identical templates, and vary the workplace scenarios across slots.

Slot Plan ({target_count} slot(s) -> slot_index: {slots_label}):
{slot_guidance_lines}

{format_rules_prompt}
{criteria_lang_note}

Output strictly a valid JSON object:
{{
  "work_samples": [
    {{
      "slot_index": {first_slot},
      "task_format": "{fallback_formats[first_slot]}",
      "zh": {{
        "topic_tag": "简短领域标签（12字内）",
        "title": "简体中文题目标题",
        "scenario": "不超过3句的真实岗位情境（<=110字）",
        "artifact_context": "仅 job_simulation 选填：精炼的客户邮件/KPI简表/告警日志/合同条款摘录，其余格式填 ''",
        "instructions": ["简短交付要求1", "简短交付要求2"],
        "response_placeholder": "仅 job_simulation 填写作答框提示，其余格式填 ''",
        "questions": [],
        "starter_code": "仅 code_edit 填写 10-25 行含 BUG/TODO 的代码，其余格式填 ''"
      }},
      "en": {{
        "topic_tag": "Short Domain Tag (<6 words)",
        "title": "Concise English Title",
        "scenario": "Max 3 short sentences describing a realistic day-1 situation (<=70 words)",
        "artifact_context": "For job_simulation only (optional): compact inbox message, mini KPI table, log snippet, or clause excerpt; else ''",
        "instructions": ["Short deliverable instruction 1", "Short deliverable instruction 2"],
        "response_placeholder": "For job_simulation only: concise response box placeholder; else ''",
        "questions": [],
        "starter_code": "10-25 lines of code with 1-2 bugs/TODOs for code_edit, else ''"
      }},
      "correct_option_ids": {{}},
      "grading_notes": "Recruiter grading notes",
      "evaluation_criteria": ["Rubric item 1", "Rubric item 2"]
    }}
  ]
}}"""

        user_prompt = f"""[Target Role]
{session.target_role}

[Job Description (Primary Source)]
{session.job_description or f"Standard requirements for {session.target_role}"}

[Key Competencies to Check]
{claims_digest}{kept_prompt_section}

Generate exactly {target_count} distinct, realistic day-1 <=5-minute bilingual work sample(s) in JSON for slot_index [{slots_label}]."""

        raw = await _call_deepseek_json(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            temperature=0.35,
            lang=lang,
        )
        raw_list = raw.get("work_samples")
        items_by_slot: dict[int, dict[str, Any]] = {}
        valid_slots = tuple(target_slots)
        if isinstance(raw_list, list):
            unassigned: list[dict[str, Any]] = []
            for entry in raw_list[:target_count]:
                if not isinstance(entry, dict):
                    continue
                s_idx = entry.get("slot_index")
                if isinstance(s_idx, int) and s_idx in valid_slots and s_idx not in items_by_slot:
                    items_by_slot[s_idx] = entry
                else:
                    unassigned.append(entry)
            for s in valid_slots:
                if s not in items_by_slot and unassigned:
                    items_by_slot[s] = unassigned.pop(0)

        merged: dict[int, WorkSample] = dict(kept_samples)
        for s in valid_slots:
            merged[s] = _normalize_single_work_sample(
                raw_item=items_by_slot.get(s, {}),
                slot_index=s,
                role_title=session.target_role,
                lang=lang,
                expected_format=fallback_formats[s],
                coding_role=coding_role,
            )
        return [merged[idx] for idx in sorted(merged.keys())]

    # Single-slot regeneration
    existing_for_slot = next(
        (ws for ws in session.work_samples if ws.slot_index == slot_index),
        None,
    )
    target_format: TaskFormat = (
        task_format
        or (existing_for_slot.task_format if existing_for_slot else None)
        or default_format_for_slot(slot_index, coding_role)
    )
    other_titles = [
        f"Slot {ws.slot_index} ({ws.task_format}): {ws.zh.title} / {ws.en.title}"
        for ws in session.work_samples
        if ws.slot_index != slot_index
    ]
    avoid_clause = "\n".join(other_titles) or "(None yet)"

    system_prompt = f"""You are a Hiring Manager & Principal Assessment Designer for Zhaopin (智联招聘 · 职真 ZhiZhen).
Generate EXACTLY 1 fresh, realistic day-1 <=5-minute work sample for Slot {slot_index} using format `task_format = "{target_format}"`, grounded directly in the Job Description (JD).
Do NOT duplicate the scenarios or themes of other slots.

{format_rules_prompt}
{criteria_lang_note}

Output strictly a valid JSON object:
{{
  "work_sample": {{
    "slot_index": {slot_index},
    "task_format": "{target_format}",
    "zh": {{
      "topic_tag": "...",
      "title": "...",
      "scenario": "...",
      "artifact_context": "...",
      "instructions": ["..."],
      "response_placeholder": "...",
      "questions": [...],
      "starter_code": "..."
    }},
    "en": {{
      "topic_tag": "...",
      "title": "...",
      "scenario": "...",
      "artifact_context": "...",
      "instructions": ["..."],
      "response_placeholder": "...",
      "questions": [...],
      "starter_code": "..."
    }},
    "correct_option_ids": {{}},
    "grading_notes": "...",
    "evaluation_criteria": ["...", "..."]
  }}
}}"""

    user_prompt = f"""[Target Role]
{session.target_role}

[Job Description]
{session.job_description or f"Standard requirements for {session.target_role}"}

[Competencies to Verify]
{claims_digest}

[Existing Other Slots — Do NOT Duplicate]
{avoid_clause}

Generate 1 fresh bilingual `{target_format}` work sample for slot_index={slot_index} in JSON."""

    raw = await _call_deepseek_json(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        temperature=0.4,
        lang=lang,
    )
    single_raw: dict[str, Any] = {}
    if isinstance(raw.get("work_sample"), dict):
        single_raw = raw["work_sample"]
    elif isinstance(raw.get("work_samples"), list) and raw["work_samples"]:
        first = raw["work_samples"][0]
        if isinstance(first, dict):
            single_raw = first
    elif isinstance(raw.get("zh"), dict) or isinstance(raw.get("en"), dict):
        single_raw = raw

    new_sample = _normalize_single_work_sample(
        raw_item=single_raw,
        slot_index=slot_index,
        role_title=session.target_role,
        lang=lang,
        expected_format=target_format,
        coding_role=coding_role,
    )

    by_slot: dict[int, WorkSample] = {ws.slot_index: ws for ws in session.work_samples}
    by_slot[slot_index] = new_sample
    return [by_slot[idx] for idx in sorted(by_slot.keys())]


# ============================================================================
# Task Evaluation (Frozen V1 + Adaptive Format Hybrid Evaluator)
# ============================================================================


def _normalize_evaluation_response(
    raw: dict[str, Any],
    req: TaskEvaluationRequest,
    baseline_auth_score: int,
    lang: SupportedLang = "zh",
    deterministic_score_anchor: Optional[int] = None,
) -> TaskEvaluationResponse:
    is_en = lang == "en"
    default_task = deterministic_score_anchor if deterministic_score_anchor is not None else 50
    task_score = _clamp_int(raw.get("task_score"), 0, 100, default=default_task)

    if deterministic_score_anchor is not None:
        # Blend 75% objective multi_select accuracy + 25% LLM rationale assessment
        task_score = _clamp_int(round(deterministic_score_anchor * 0.75 + task_score * 0.25), 0, 100)

    computed_combined = int(round(baseline_auth_score * 0.45 + task_score * 0.55))
    combined_trust_score = _clamp_int(raw.get("combined_trust_score"), 0, 100, default=computed_combined)
    if abs(combined_trust_score - computed_combined) > 15 or deterministic_score_anchor is not None:
        combined_trust_score = computed_combined

    recommendation = str(raw.get("recommendation") or "").strip().lower()
    if recommendation not in VALID_RECOMMENDATIONS or deterministic_score_anchor is not None:
        if combined_trust_score >= 75 and task_score >= 70:
            recommendation = "strong_hire"
        elif combined_trust_score >= 48 and task_score >= 45:
            recommendation = "proceed_with_caution"
        else:
            recommendation = "reject"

    recommendation_label = (
        str(raw.get("recommendation_label") or "").strip()
        if deterministic_score_anchor is None
        else ""
    ) or _get_recommendation_label(recommendation, lang)

    strengths = _ensure_str_list(
        raw.get("strengths"),
        (
            ["Candidate completed and submitted a response within the 5-minute time limit."]
            if is_en
            else ["候选人在规定时间内完成了作答提交，展现了基础的问题响应意识。"]
        ),
    )
    gaps_and_red_flags = _ensure_str_list(
        raw.get("gaps_and_red_flags"),
        (
            ["Submission lacks deep production specifics compared against senior claims on the resume."]
            if is_en
            else ["作答内容在底层原理与生产级细节方面仍有欠缺，与简历高阶声明存在差距。"]
        ),
    )

    raw_breakdown = raw.get("rubric_breakdown")
    rubric_breakdown: list[RubricScoreItem] = []
    if isinstance(raw_breakdown, list):
        for item in raw_breakdown:
            if not isinstance(item, dict):
                continue
            criterion = str(item.get("criterion") or "").strip()
            if not criterion:
                continue
            rubric_breakdown.append(
                RubricScoreItem(
                    criterion=criterion,
                    score=_clamp_int(item.get("score"), 0, 100, default=task_score),
                    comment=str(
                        item.get("comment")
                        or ("Evaluated against rubric criteria." if is_en else "已按标准完成评分。")
                    ).strip(),
                )
            )

    if not rubric_breakdown:
        for rubric_item in req.micro_task.evaluation_rubric:
            rubric_breakdown.append(
                RubricScoreItem(
                    criterion=rubric_item,
                    score=task_score,
                    comment=(
                        "Assessed holistically from the candidate's timed work-sample submission."
                        if is_en
                        else "结合候选人微工位实测作答情况综合评定。"
                    ),
                )
            )

    hiring_manager_verdict = str(raw.get("hiring_manager_verdict") or "").strip() or (
        f"Combining resume authenticity ({baseline_auth_score}/100) and practical work-sample performance ({task_score}/100), the overall trust score is {combined_trust_score}/100. Recommendation: {recommendation_label}."
        if is_en
        else f"综合简历真实度（{baseline_auth_score}分）与微工位实测表现（{task_score}分），当前综合可信度为 {combined_trust_score} 分，建议结论：{recommendation_label}。"
    )

    follow_up_questions = _ensure_str_list(
        raw.get("follow_up_questions"),
        (
            [
                "Based on your proposed remediation, what becomes the first system bottleneck if peak traffic doubles?",
                "How would you handle data reconciliation during a primary-replica failover event?",
            ]
            if is_en
            else [
                "请结合您刚才微工位中的修正方案，说明在流量翻倍时系统的第一个瓶颈点在哪里？",
                "如果线上发生主从切换导致数据短暂不一致，您的具体补偿与对账机制如何落地？",
            ]
        ),
    )

    return TaskEvaluationResponse(
        session_id=req.session_id,
        task_id=req.micro_task.task_id,
        task_score=task_score,
        combined_trust_score=combined_trust_score,
        recommendation=recommendation,  # type: ignore[arg-type]
        recommendation_label=recommendation_label,
        strengths=strengths,
        gaps_and_red_flags=gaps_and_red_flags,
        rubric_breakdown=rubric_breakdown,
        hiring_manager_verdict=hiring_manager_verdict,
        follow_up_questions=follow_up_questions,
    )


def _build_empty_evaluation(
    req: TaskEvaluationRequest,
    baseline_auth_score: int,
    effective_lang: SupportedLang,
) -> TaskEvaluationResponse:
    is_en = effective_lang == "en"
    combined = int(round(baseline_auth_score * 0.45))
    return TaskEvaluationResponse(
        session_id=req.session_id,
        task_id=req.micro_task.task_id,
        task_score=0,
        combined_trust_score=combined,
        recommendation="reject",
        recommendation_label=_get_recommendation_label("reject", effective_lang),
        strengths=(
            ["No substantive candidate answer was detected."]
            if is_en
            else ["未检测到有效的实质性作答内容。"]
        ),
        gaps_and_red_flags=(
            [
                "Candidate submitted an empty response or left the starter template unmodified.",
                "Hands-on capability required to substantiate senior resume claims was not demonstrated.",
            ]
            if is_en
            else [
                "候选人未对初始模板进行实质性修改或直接提交了空白答卷。",
                "未能通过微工位实操印证简历中声称的核心工程能力。",
            ]
        ),
        rubric_breakdown=[
            RubricScoreItem(
                criterion=c,
                score=0,
                comment=(
                    "No valid answer submitted; scored 0 for this dimension."
                    if is_en
                    else "未提交有效作答内容，该维度计 0 分。"
                ),
            )
            for c in req.micro_task.evaluation_rubric
        ],
        hiring_manager_verdict=(
            f"Candidate {req.candidate_name} did not provide a substantive solution in the 5-minute work sample. Combined with the prior resume authenticity score ({baseline_auth_score}/100), key technical claims remain unverified. Do not advance without a live technical screen."
            if is_en
            else f"候选人 {req.candidate_name} 在 5 分钟微工位实操中未提供有效解答，结合此前简历真实度评分（{baseline_auth_score} 分），无法验证其核心技术声明，建议淘汰或要求补充现场白板考核。"
        ),
        follow_up_questions=(
            [
                "What prevented completion of the 5-minute practical troubleshooting exercise?",
                "Walk through a real production outage you personally diagnosed from detection to resolution.",
            ]
            if is_en
            else [
                "是什么原因导致未能完成本次 5 分钟微工位排查任务？",
                "请口头复盘简历中最具代表性的一次线上故障排查全过程。",
            ]
        ),
    )


async def evaluate_micro_task(
    req: TaskEvaluationRequest,
    baseline_auth_score: int = 55,
    prior_claims: Optional[list[ClaimItem]] = None,
    lang: Optional[SupportedLang] = None,
    deterministic_score_anchor: Optional[int] = None,
) -> TaskEvaluationResponse:
    """Evaluate candidate's 5-minute work-sample submission via DeepSeek."""
    effective_lang: SupportedLang = lang or req.lang or "zh"
    is_en = effective_lang == "en"
    submission = (req.candidate_submission or "").strip()
    starter = (req.micro_task.starter_content or "").strip()

    if not submission or (starter and submission == starter):
        return _build_empty_evaluation(req, baseline_auth_score, effective_lang)

    effective_claims = prior_claims or req.claims or []
    if effective_claims:
        claims_context = "\n".join(
            f"- [{c.status}] {c.claim_summary} ({c.reasoning})"
            for c in effective_claims[:6]
        )
    else:
        claims_context = "(No prior claim details)" if is_en else "（无前置声明明细）"

    rubric_text = "\n".join(f"{i+1}. {r}" for i, r in enumerate(req.micro_task.evaluation_rubric))
    instructions_text = "\n".join(f"{i+1}. {ins}" for i, ins in enumerate(req.micro_task.instructions))

    if is_en:
        system_prompt = """You are ZhiZhen, an enterprise final hiring evaluator serving Zhaopin enterprise clients.
Evaluate the candidate's 5-minute practical work-sample response alongside their prior resume authenticity audit to produce an objective, traceable hiring report strictly in English.

Scoring Rules:
- task_score (0-100): Score strictly against `evaluation_rubric`, rewarding concrete production depth over generic buzzwords.
- combined_trust_score (0-100): Weighted score ≈ prior resume authenticity * 0.45 + task_score * 0.55.
- recommendation:
  - "strong_hire": combined_trust_score >= 75 AND task_score >= 70;
  - "proceed_with_caution": combined_trust_score 48-74 OR resume had exaggeration but practical execution shows promise requiring deeper technical probing;
  - "reject": combined_trust_score < 48 OR task_score < 45.

Output strictly a valid JSON object:
{
  "task_score": integer 0-100,
  "combined_trust_score": integer 0-100,
  "recommendation": "strong_hire | proceed_with_caution | reject",
  "recommendation_label": "Strong Hire | Proceed with Caution | High Risk · Do Not Advance",
  "strengths": ["Verified strength 1", "Verified strength 2"],
  "gaps_and_red_flags": ["Gap or risk 1", "Gap or risk 2"],
  "rubric_breakdown": [
    {
      "criterion": "Rubric dimension name",
      "score": integer 0-100,
      "comment": "Specific evidence-backed evaluation comment in English"
    }
  ],
  "hiring_manager_verdict": "80-130 word executive hiring recommendation for the hiring manager in English",
  "follow_up_questions": ["Final interview question 1", "Final interview question 2", "Final interview question 3"]
}

All output fields MUST be written strictly in English."""

        user_prompt = f"""[Candidate] {req.candidate_name}
[Target Role] {req.target_role or "Target Role"}
[Prior Resume Authenticity Score] {baseline_auth_score} / 100
[Prior Resume Audit Findings]
{claims_context}

[5-Minute Work Sample]
Title: {req.micro_task.title}
Scenario: {req.micro_task.scenario}
Instructions:
{instructions_text}

Evaluation Rubric:
{rubric_text}

[Starter Template]
{starter or "(N/A)"}

[Candidate Submission (Elapsed {req.time_spent_seconds}s / Limit {req.micro_task.time_limit_seconds}s)]
{submission}

Return the evaluation report strictly in JSON format."""
    else:
        system_prompt = """你是「职真 (ZhiZhen)」企业级招聘终审评估官。
你需要根据候选人在 5 分钟微工位实战任务中的作答质量，结合其前置简历核验结果，给出客观、严苛、可追溯的录用建议报告。

评分规则：
- task_score (0-100)：严格依据微工位 evaluation_rubric 逐项打分，检查作答是否真正具备生产级深度，而非空泛套话。
- combined_trust_score (0-100)：综合可信度 ≈ 前置简历真实度 * 0.45 + 微工位实测分 * 0.55。
- recommendation：
  - "strong_hire"：综合可信度 >= 75 且实测分 >= 70，实力扎实可印证简历；
  - "proceed_with_caution"：综合可信度 48-74 或简历存在夸大但具备一定实操潜力，需深度追问；
  - "reject"：综合可信度 < 48 或实测分 < 45，明显存在简历注水且无法通过基础实战验证。

必须严格输出合法 JSON 对象：
{
  "task_score": 0到100整数,
  "combined_trust_score": 0到100整数,
  "recommendation": "strong_hire | proceed_with_caution | reject",
  "recommendation_label": "建议推进录用 | 谨慎复核面试 | 存在高风险，建议淘汰",
  "strengths": ["实测亮点1", "实测亮点2"],
  "gaps_and_red_flags": ["暴露短板或风险点1", "暴露短板或风险点2"],
  "rubric_breakdown": [
    {
      "criterion": "对应评分维度名称",
      "score": 0到100整数,
      "comment": "针对该维度的具体评语"
    }
  ],
  "hiring_manager_verdict": "120-180字简体中文给用人经理的终审决策建议",
  "follow_up_questions": ["终面追问1", "终面追问2", "终面追问3"]
}

所有输出必须使用简体中文，保持企业背调报告的客观、专业、严谨风格。"""

        user_prompt = f"""【候选人】{req.candidate_name}
【目标岗位】{req.target_role or "目标岗位"}
【前置简历真实度评分】{baseline_auth_score} / 100
【前置简历核验风险明细】
{claims_context}

【微工位实战任务】
标题：{req.micro_task.title}
场景：{req.micro_task.scenario}
任务要求：
{instructions_text}

评分标准：
{rubric_text}

【初始模板】
{starter or "（无）"}

【候选人提交作答（用时 {req.time_spent_seconds} 秒 / 时限 {req.micro_task.time_limit_seconds} 秒）】
{submission}

请严格按 JSON 格式返回终审评估结果。"""

    raw = await _call_deepseek_json(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        temperature=0.2,
        lang=effective_lang,
    )
    return _normalize_evaluation_response(
        raw=raw,
        req=req,
        baseline_auth_score=baseline_auth_score,
        lang=effective_lang,
        deterministic_score_anchor=deterministic_score_anchor,
    )


def format_and_score_structured_submission(
    sample: WorkSample,
    raw_text_answer: str,
    structured_answer: Optional[dict[str, Any]],
    lang: SupportedLang,
) -> tuple[str, Optional[int], bool]:
    """
    Convert structured candidate answers (`multi_select`, `structured_qa`, `code_edit`) into
    a formatted audit transcript, optional deterministic score (0-100 for `multi_select`),
    and an `is_empty` boolean flag.
    """
    locale_view = sample.en if lang == "en" else sample.zh
    fmt = sample.task_format

    if fmt == "multi_select":
        selections_raw: dict[str, Any] = {}
        rationales_raw: dict[str, Any] = {}
        if isinstance(structured_answer, dict):
            if isinstance(structured_answer.get("selections"), dict):
                selections_raw = structured_answer["selections"]
            else:
                # Also accept flat {"q1": ["A"], "q2": "B"}
                selections_raw = {
                    k: v
                    for k, v in structured_answer.items()
                    if k not in ("rationales", "rationale")
                }
            if isinstance(structured_answer.get("rationales"), dict):
                rationales_raw = structured_answer["rationales"]
            elif isinstance(structured_answer.get("rationale"), str):
                rationales_raw = {"general": structured_answer["rationale"]}

        if not selections_raw and raw_text_answer.strip():
            return raw_text_answer.strip(), None, False

        lines: list[str] = []
        total_q = max(1, len(locale_view.questions))
        earned = 0.0
        any_answered = False

        for q in locale_view.questions:
            raw_sel = selections_raw.get(q.id, [])
            if isinstance(raw_sel, str):
                picked = [raw_sel.strip().upper()] if raw_sel.strip() else []
            elif isinstance(raw_sel, list):
                picked = [str(x).strip().upper() for x in raw_sel if str(x).strip()]
            else:
                picked = []

            if picked:
                any_answered = True

            correct = sample.correct_option_ids.get(q.id, [])
            picked_set = set(picked)
            correct_set = set(correct)

            if correct_set:
                if picked_set == correct_set:
                    q_pts = 1.0
                elif picked_set and picked_set.issubset(correct_set):
                    q_pts = 0.5 * (len(picked_set) / len(correct_set))
                else:
                    q_pts = 0.0
            else:
                q_pts = 1.0 if picked_set else 0.0
            earned += q_pts

            opt_map = {o.id: o.label for o in q.options}
            picked_labels = [f"{oid}: {opt_map.get(oid, '')}" for oid in picked] or [
                "(No option selected)" if lang == "en" else "（未选择）"
            ]
            correct_labels = [f"{oid}: {opt_map.get(oid, '')}" for oid in correct]
            rat = str(rationales_raw.get(q.id) or "").strip()
            if rat:
                any_answered = True

            lines.append(f"[{q.id.upper()}] {q.prompt}")
            lines.append(
                f"  Selected: {', '.join(picked_labels)}"
                if lang == "en"
                else f"  候选人选择：{', '.join(picked_labels)}"
            )
            if correct_labels:
                lines.append(
                    f"  Answer Key: {', '.join(correct_labels)}"
                    if lang == "en"
                    else f"  标准答案：{', '.join(correct_labels)}"
                )
            if rat:
                lines.append(
                    f"  Candidate Rationale: {rat}"
                    if lang == "en"
                    else f"  补充依据：{rat}"
                )

        general_rat = str(rationales_raw.get("general") or "").strip()
        if general_rat:
            any_answered = True
            lines.append(
                f"Overall Rationale: {general_rat}"
                if lang == "en"
                else f"整体说明：{general_rat}"
            )

        if not any_answered:
            return "", 0, True

        det_score = int(round(100.0 * earned / total_q))
        summary_header = (
            f"[Objective Multi-Select Score: {det_score}/100]"
            if lang == "en"
            else f"【选择题客观命中得分：{det_score}/100】"
        )
        return f"{summary_header}\n" + "\n".join(lines), det_score, False

    if fmt == "structured_qa":
        answers_map: dict[str, Any] = {}
        if isinstance(structured_answer, dict):
            if isinstance(structured_answer.get("answers"), dict):
                answers_map = structured_answer["answers"]
            else:
                answers_map = structured_answer

        if not answers_map and raw_text_answer.strip():
            return raw_text_answer.strip(), None, False

        lines = []
        any_text = False
        for q in locale_view.questions:
            ans = str(answers_map.get(q.id) or "").strip()
            if ans:
                any_text = True
            lines.append(f"[{q.id.upper()}] {q.prompt}")
            lines.append(
                f"Answer: {ans or '(Empty)'}"
                if lang == "en"
                else f"作答：{ans or '（未填写）'}"
            )

        if not any_text:
            return "", 0, True
        return "\n\n".join(lines), None, False

    if fmt == "job_simulation":
        sim_text = raw_text_answer
        if not sim_text.strip() and isinstance(structured_answer, dict):
            sim_text = str(
                structured_answer.get("response")
                or structured_answer.get("deliverable")
                or structured_answer.get("answer")
                or ""
            )
        trimmed_sim = sim_text.strip()
        if not trimmed_sim:
            return "", 0, True
        return trimmed_sim, None, False

    # code_edit
    code_text = raw_text_answer
    if not code_text.strip() and isinstance(structured_answer, dict):
        code_text = str(structured_answer.get("code") or "")
    trimmed = code_text.strip()
    if not trimmed or trimmed in (
        sample.zh.starter_code.strip(),
        sample.en.starter_code.strip(),
    ):
        return "", 0, True
    return code_text, None, False
