"""AI Practice Paper & Test Generator service (multi-provider: Groq, OpenAI, Gemini)."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Literal

from coachingdesk.core.config import Settings

logger = logging.getLogger(__name__)

QuestionTypeChoice = Literal["mcq", "short_answer", "long_answer", "mixed"]
SingleQuestionType = Literal["mcq", "short_answer", "long_answer"]
ItemQuestionType = SingleQuestionType
DifficultyLevel = Literal["easy", "medium", "exam_level"]

GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_MODELS_URL = "https://api.groq.com/openai/v1/models"
GROQ_MODELS = (
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
)
_GROQ_EXCLUDED_TOKENS = (
    "whisper",
    "tts",
    "audio",
    "guard",
    "safeguard",
    "embed",
    "moderation",
    "orpheus",
    "playai",
)
_GROQ_PREFERENCE_ORDER = (
    "llama-4",
    "gpt-oss",
    "qwen",
    "kimi",
    "llama-3.3",
    "llama-3.1",
    "deepseek",
    "gemma",
)
_GROQ_MAX_MODELS = 4
OPENAI_API_URL = "https://api.openai.com/v1/chat/completions"
OPENAI_MODELS = ("gpt-4o-mini",)

GEMINI_MODELS = (
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
)
GEMINI_MODEL_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"
GEMINI_API_URL = f"{GEMINI_MODEL_BASE_URL}/{GEMINI_MODELS[0]}:generateContent"
_EXCLUDED_MODEL_TOKENS = ("embedding", "imagen", "veo", "tts", "audio")

_SYSTEM_PROMPT = (
    "Act as an experienced CBSE / Indian Board senior teacher and paper setter with 15+ "
    "years of experience. Generate authentic, curriculum-accurate numericals, equations, "
    "derivations, and conceptual questions with realistic distractors and step-by-step "
    "Answer Key explanations. Return ONLY a valid JSON object matching the requested schema."
)

_PLACEHOLDER_PATTERNS = (
    re.compile(r"^option\s*[a-d1-4]$", re.IGNORECASE),
    re.compile(r"\(\s*set\s*\d+\s*\)", re.IGNORECASE),
    re.compile(r"\blorem\s+ipsum\b", re.IGNORECASE),
    re.compile(r"\bplaceholder\b", re.IGNORECASE),
    re.compile(r"\bdummy\b", re.IGNORECASE),
    re.compile(r"^tbd$", re.IGNORECASE),
)


class AiPaperGenerationError(RuntimeError):
    """Raised when server-side Gemini AI generation fails after retries."""


@dataclass(frozen=True, slots=True)
class GeneratedQuestion:
    id: str
    question_type: SingleQuestionType
    prompt: str
    marks: int
    options: list[str]
    correct_option_index: int | None
    answer_key: str
    explanation: str


@dataclass(frozen=True, slots=True)
class GeneratedPaper:
    title: str
    total_marks: int
    generator_source: str
    questions: list[GeneratedQuestion]


def _marks_for_type(q_type: SingleQuestionType) -> int:
    if q_type == "mcq":
        return 1
    if q_type == "short_answer":
        return 3
    return 5


def _clean_api_key(raw_value: str | None) -> str | None:
    if not raw_value:
        return None
    cleaned = raw_value.strip().strip('"').strip("'").strip()
    if not cleaned or cleaned.startswith("your-") or "replace" in cleaned.lower():
        return None
    return cleaned


def _has_real_groq_key() -> str | None:
    return _clean_api_key(os.getenv("GROQ_API_KEY", "").strip().strip('"').strip("'"))


def _has_real_openai_key() -> str | None:
    return _clean_api_key(os.getenv("OPENAI_API_KEY", "").strip().strip('"').strip("'"))


def _has_real_gemini_key(settings: Settings) -> str | None:
    candidates: list[str | None] = [
        settings.gemini_api_key.get_secret_value()
        if settings.gemini_api_key is not None
        else None,
        os.getenv("GEMINI_API_KEY"),
        os.getenv("GOOGLE_API_KEY"),
    ]
    for candidate in candidates:
        cleaned = _clean_api_key(candidate)
        if cleaned:
            return cleaned
    return None


def _contains_placeholder(text: str) -> bool:
    stripped = text.strip()
    if not stripped:
        return True
    return any(pattern.search(stripped) for pattern in _PLACEHOLDER_PATTERNS)


def _extract_json_block(text: str) -> dict[str, object]:
    cleaned = text.strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, flags=re.DOTALL)
    if fenced:
        cleaned = fenced.group(1)
    else:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            cleaned = cleaned[start : end + 1]
    parsed = json.loads(cleaned)
    if not isinstance(parsed, dict):
        raise ValueError("Gemini output was not a JSON object")
    return parsed


def _build_gemini_prompt(
    *,
    class_level: str,
    subject: str,
    topic: str,
    num_questions: int,
    question_type: QuestionTypeChoice,
    difficulty: DifficultyLevel,
    validation_feedback: str | None = None,
) -> str:
    type_rule = {
        "mcq": (
            f"All {num_questions} questions MUST have question_type='mcq', marks=1, "
            "exactly 4 distinct options, and correct_option_index (0-3)."
        ),
        "short_answer": (
            f"All {num_questions} questions MUST have question_type='short_answer', marks=3 "
            "(concise CBSE/NCERT 3-mark conceptual/numerical questions, options=[], "
            "correct_option_index=null)."
        ),
        "long_answer": (
            f"All {num_questions} questions MUST have question_type='long_answer', marks=5 "
            "(detailed derivation, multi-step numerical, or analytical board question, "
            "options=[], correct_option_index=null)."
        ),
        "mixed": (
            f"Distribute the {num_questions} questions cleanly across 'mcq' (~50%, 1 mark each), "
            "'short_answer' (~30%, 3 marks each), and 'long_answer' (~20%, 5 marks each)."
        ),
    }[question_type]

    diff_label = {
        "easy": "Easy / NCERT Foundation level (direct formulas, definitions, basic numericals)",
        "medium": "Medium / Standard CBSE Board & Coaching level (application + numericals)",
        "exam_level": (
            "Hard / Competitive & Board Exam level (multi-concept JEE/NEET/HOTS numericals)"
        ),
    }[difficulty]

    feedback_block = (
        f"\nIMPORTANT CORRECTION NEEDED (previous draft failed check: {validation_feedback}). "
        "Regenerate strictly on-topic.\n"
        if validation_feedback
        else ""
    )

    return (
        "Act as an experienced CBSE / Indian Board senior teacher and paper setter with 15+ "
        "years of experience.\n"
        "Generate authentic, curriculum-accurate numericals, equations, derivations, and "
        "conceptual questions with realistic distractors and step-by-step Answer Key "
        "explanations.\n\n"
        "STRICT SYLLABUS & QUALITY RULES:\n"
        f"1. 100% of questions MUST strictly belong to Class '{class_level}', Subject "
        f"'{subject}', and Chapter/Topic '{topic}'. NEVER drift into unrelated chapters.\n"
        "2. NEVER use filler, generic meta-questions, or placeholders like 'Option A' or 'Set 1'.\n"
        "3. Every numerical must have cleanly solvable numbers, proper SI/academic units, and a "
        "verified final answer.\n"
        "4. Every MCQ MUST have 4 genuinely distinct, realistic options (plausible distractors) "
        "where exactly ONE option is unambiguously correct, and `correct_option_index` (0-3) "
        "MUST match `options[correct_option_index]`.\n"
        "5. Every question MUST include a clear, step-by-step `explanation` showing formulas, "
        "substitutions, and reasoning for the Answer Key.\n\n"
        "PAPER SPECIFICATION:\n"
        f"- Class / Target Exam: {class_level}\n"
        f"- Subject: {subject}\n"
        f"- Chapter / Topic: {topic}\n"
        f"- Number of Questions: {num_questions} (exact count)\n"
        f"- Difficulty Level: {diff_label}\n"
        f"- Question Format Requirement: {type_rule}\n"
        f"{feedback_block}\n"
        "OUTPUT FORMAT: Return ONLY a valid JSON object (no markdown fences, no extra prose) "
        "matching this exact structure:\n"
        '{\n'
        '  "title": "Concise exam paper title",\n'
        '  "questions": [\n'
        '    {\n'
        '      "question_type": "mcq" | "short_answer" | "long_answer",\n'
        '      "prompt": "Full question statement",\n'
        '      "marks": 1,\n'
        '      "options": ["Option 1", "Option 2", "Option 3", "Option 4"],\n'
        '      "correct_option_index": 0,\n'
        '      "answer_key": "Exact correct option or final answer",\n'
        '      "explanation": "Step-by-step solution with formulas and units"\n'
        '    }\n'
        '  ]\n'
        '}\n'
        f"Ensure `questions` has exact length {num_questions}."
    )


def _gemini_model_rank(model_name: str) -> tuple[int, tuple[int, ...], int, int, str]:
    lower = model_name.lower()
    is_flash = 1 if "flash" in lower else 0
    match = re.search(r"gemini-(\d+)(?:\.(\d+))?", lower)
    if match:
        version = (int(match.group(1)), int(match.group(2) or 0))
    else:
        version = (0, 0)
    not_lite = 0 if "lite" in lower else 1
    not_experimental = 0 if ("exp" in lower or "preview" in lower) else 1
    return (is_flash, version, not_lite, not_experimental, lower)


def _discover_live_gemini_models_sync(api_key: str) -> list[str]:
    """Query Gemini v1beta/models and return eligible generateContent models sorted by preference."""
    url = f"{GEMINI_MODEL_BASE_URL}?key={api_key}"
    req = urllib.request.Request(
        url,
        headers={"x-goog-api-key": api_key},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:  # noqa: S310
        raw = resp.read().decode("utf-8")
    payload = json.loads(raw)
    models_raw = payload.get("models") if isinstance(payload, dict) else None
    if not isinstance(models_raw, list):
        return []

    eligible: list[str] = []
    for entry in models_raw:
        if not isinstance(entry, dict):
            continue
        methods = entry.get("supportedGenerationMethods")
        if not isinstance(methods, list) or "generateContent" not in methods:
            continue
        raw_name = str(entry.get("name", "")).strip()
        model_id = raw_name[len("models/") :] if raw_name.startswith("models/") else raw_name
        lower = model_id.lower()
        if "gemini" not in lower:
            continue
        if any(token in lower for token in _EXCLUDED_MODEL_TOKENS):
            continue
        eligible.append(model_id)

    eligible.sort(key=_gemini_model_rank, reverse=True)
    return eligible


def _groq_model_rank(model_id: str) -> tuple[int, str]:
    lower = model_id.lower()
    for idx, token in enumerate(_GROQ_PREFERENCE_ORDER):
        if token in lower:
            return (idx, lower)
    return (len(_GROQ_PREFERENCE_ORDER), lower)


def _discover_live_groq_models_sync(api_key: str) -> list[str]:
    """Query Groq /openai/v1/models and return up to 4 active chat models sorted by preference."""
    req = urllib.request.Request(
        GROQ_MODELS_URL,
        headers={
            "Authorization": f"Bearer {api_key}",
            "User-Agent": "CoachingDesk/1.0",
        },
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=15) as resp:  # noqa: S310
        raw = resp.read().decode("utf-8")
    payload = json.loads(raw)
    data = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(data, list):
        return []

    eligible: list[str] = []
    seen: set[str] = set()
    for entry in data:
        if not isinstance(entry, dict):
            continue
        model_id = str(entry.get("id", "")).strip()
        if not model_id or model_id in seen:
            continue
        lower = model_id.lower()
        if any(token in lower for token in _GROQ_EXCLUDED_TOKENS):
            continue
        seen.add(model_id)
        eligible.append(model_id)

    eligible.sort(key=_groq_model_rank)
    return eligible[:_GROQ_MAX_MODELS]


def _post_openai_compatible_sync(
    api_key: str,
    api_url: str,
    payload: dict[str, object],
    provider_label: str,
) -> dict[str, object]:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        api_url,
        data=body,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "User-Agent": "CoachingDesk/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:  # noqa: S310
        raw = resp.read().decode("utf-8")
    envelope = json.loads(raw)
    choices = envelope.get("choices") or []
    if not choices:
        raise ValueError(f"{provider_label} returned no choices")
    message = choices[0].get("message") or {}
    text = str(message.get("content") or "")
    if not text.strip():
        raise ValueError(f"{provider_label} returned empty message content")
    return _extract_json_block(text)


def _call_openai_compatible_sync(
    api_key: str,
    api_url: str,
    model_name: str,
    system_prompt: str,
    user_prompt: str,
    provider_label: str,
) -> dict[str, object]:
    """Call an OpenAI-compatible chat completions endpoint (Groq or OpenAI) and parse JSON."""
    base_payload: dict[str, object] = {
        "model": model_name,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.4,
    }
    try:
        return _post_openai_compatible_sync(
            api_key,
            api_url,
            {**base_payload, "response_format": {"type": "json_object"}},
            provider_label,
        )
    except urllib.error.HTTPError as exc:
        if exc.code != 400:
            raise
        detail = _extract_http_error_detail(exc)
        if "response_format" not in detail.lower():
            raise ValueError(detail) from exc
        logger.info(
            "%s model %s rejected response_format; retrying without response_format",
            provider_label,
            model_name,
        )
        return _post_openai_compatible_sync(
            api_key,
            api_url,
            base_payload,
            provider_label,
        )


def _call_gemini_sync(
    api_key: str,
    prompt: str,
    model_name: str = GEMINI_MODELS[0],
) -> dict[str, object]:
    url = f"{GEMINI_MODEL_BASE_URL}/{model_name}:generateContent?key={api_key}"
    body = json.dumps(
        {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.4,
                "responseMimeType": "application/json",
            },
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310
        raw = resp.read().decode("utf-8")
    envelope = json.loads(raw)
    candidates = envelope.get("candidates") or []
    if not candidates:
        raise ValueError("Gemini returned no candidates")
    parts = candidates[0]["content"]["parts"]
    text = "".join(str(p.get("text", "")) for p in parts)
    return _extract_json_block(text)


def _normalize_gemini_questions(
    raw_questions: object,
    *,
    requested_type: QuestionTypeChoice,
    num_questions: int,
) -> list[GeneratedQuestion]:
    if not isinstance(raw_questions, list) or not raw_questions:
        raise ValueError("Missing questions list")

    normalized: list[GeneratedQuestion] = []
    seen_prompts: set[str] = set()

    for idx, item in enumerate(raw_questions[:num_questions], start=1):
        if not isinstance(item, dict):
            raise ValueError(f"Question {idx} is not an object")

        q_type = str(item.get("question_type", "mcq")).strip()
        if q_type not in ("mcq", "short_answer", "long_answer"):
            q_type = "mcq" if requested_type == "mixed" else requested_type
        if requested_type != "mixed":
            q_type = requested_type

        prompt = " ".join(str(item.get("prompt", "")).split())
        if len(prompt) < 12 or _contains_placeholder(prompt):
            raise ValueError(f"Question {idx} prompt is empty or contains placeholder text")
        prompt_key = prompt.lower()
        if prompt_key in seen_prompts:
            raise ValueError(f"Duplicate question prompt at Q{idx}")
        seen_prompts.add(prompt_key)

        explanation = " ".join(str(item.get("explanation", "")).split())
        if len(explanation) < 10 or _contains_placeholder(explanation):
            raise ValueError(f"Question {idx} explanation is missing or invalid")

        options_raw = item.get("options")
        raw_options = (
            [" ".join(str(o).split()) for o in options_raw]
            if isinstance(options_raw, list)
            else []
        )
        correct_idx = item.get("correct_option_index")

        if q_type == "mcq":
            options = [o for o in raw_options if o]
            if len(options) != 4:
                raise ValueError(f"MCQ Q{idx} must have exactly 4 non-empty options")
            if any(_contains_placeholder(o) for o in options):
                raise ValueError(f"MCQ Q{idx} contains placeholder option text")
            if len({o.lower() for o in options}) != 4:
                raise ValueError(f"MCQ Q{idx} has duplicate options")
            if not isinstance(correct_idx, int) or isinstance(correct_idx, bool) or not (
                0 <= correct_idx < 4
            ):
                raise ValueError(f"MCQ Q{idx} has invalid correct_option_index")

            chosen_option = options[correct_idx]
            raw_answer = " ".join(str(item.get("answer_key", "")).split())
            option_letter = chr(65 + correct_idx)
            if not raw_answer or _contains_placeholder(raw_answer):
                answer_key = f"({option_letter}) {chosen_option}"
            elif chosen_option.lower() in raw_answer.lower():
                answer_key = raw_answer
            else:
                other_match = any(
                    o_idx != correct_idx and o.lower() == raw_answer.lower()
                    for o_idx, o in enumerate(options)
                )
                if other_match:
                    raise ValueError(f"MCQ Q{idx} answer_key contradicts correct_option_index")
                answer_key = f"({option_letter}) {chosen_option}"
        else:
            options = []
            correct_idx = None
            answer_key = " ".join(str(item.get("answer_key", "")).split())
            if len(answer_key) < 4 or _contains_placeholder(answer_key):
                raise ValueError(f"Question {idx} answer_key is missing or invalid")

        marks_val = item.get("marks")
        valid_int_marks = (
            isinstance(marks_val, int)
            and not isinstance(marks_val, bool)
            and 1 <= marks_val <= 20
        )
        marks = (
            marks_val
            if valid_int_marks
            else _marks_for_type(q_type)  # type: ignore[arg-type]
        )

        normalized.append(
            GeneratedQuestion(
                id=f"q{idx}",
                question_type=q_type,  # type: ignore[arg-type]
                prompt=prompt,
                marks=marks,
                options=options,
                correct_option_index=correct_idx,
                answer_key=answer_key,
                explanation=explanation,
            )
        )

    if len(normalized) != num_questions:
        raise ValueError(f"Expected {num_questions} questions, got {len(normalized)}")
    return normalized


def _extract_http_error_detail(exc: urllib.error.HTTPError) -> str:
    """Extract a concise upstream status and error message from Gemini HTTPError."""
    reason = str(exc.reason or "HTTP Error").strip()
    try:
        raw_body = exc.read().decode("utf-8", errors="replace").strip()
    except Exception:
        raw_body = ""
    if raw_body:
        try:
            payload = json.loads(raw_body)
            if isinstance(payload, dict):
                err = payload.get("error")
                if isinstance(err, dict) and err.get("message"):
                    return f"HTTP {exc.code}: {err['message']}"
        except ValueError:
            pass
        return f"HTTP {exc.code}: {raw_body[:240]}"
    return f"HTTP {exc.code}: {reason}"


async def generate_practice_paper(
    *,
    settings: Settings,
    class_level: str,
    subject: str,
    topic: str,
    num_questions: int,
    question_type: QuestionTypeChoice,
    difficulty: DifficultyLevel,
) -> GeneratedPaper:
    """Generate curriculum-accurate questions via Groq, OpenAI, or Gemini in priority order."""
    groq_key = _has_real_groq_key()
    openai_key = _has_real_openai_key()
    gemini_key = _has_real_gemini_key(settings)

    if not (groq_key or openai_key or gemini_key):
        raise AiPaperGenerationError(
            "Live AI service unavailable: please configure GROQ_API_KEY, OPENAI_API_KEY, "
            "or GEMINI_API_KEY in Render Environment Variables."
        )

    first_error_detail: str | None = None
    last_error_detail = "Unknown AI provider error"
    feedback: str | None = None

    def _record_error(detail: str) -> None:
        nonlocal first_error_detail, last_error_detail, feedback
        if first_error_detail is None:
            first_error_detail = detail
        last_error_detail = detail
        feedback = detail

    def _build_paper(raw: dict[str, object]) -> GeneratedPaper:
        questions = _normalize_gemini_questions(
            raw.get("questions"),
            requested_type=question_type,
            num_questions=num_questions,
        )
        title = str(raw.get("title", "")).strip() or f"{class_level} {subject}: {topic}"
        return GeneratedPaper(
            title=title[:180],
            total_marks=sum(q.marks for q in questions),
            generator_source="gemini",
            questions=questions,
        )

    async def _try_openai_compatible(
        *,
        provider_label: str,
        api_key: str,
        api_url: str,
        models: tuple[str, ...],
    ) -> GeneratedPaper | None:
        for attempt in range(2):
            user_prompt = _build_gemini_prompt(
                class_level=class_level,
                subject=subject,
                topic=topic,
                num_questions=num_questions,
                question_type=question_type,
                difficulty=difficulty,
                validation_feedback=feedback,
            )
            for model_name in models:
                try:
                    raw = await asyncio.to_thread(
                        _call_openai_compatible_sync,
                        api_key,
                        api_url,
                        model_name,
                        _SYSTEM_PROMPT,
                        user_prompt,
                        provider_label,
                    )
                    return _build_paper(raw)
                except urllib.error.HTTPError as exc:
                    err_detail = f"{provider_label} {_extract_http_error_detail(exc)}"
                    _record_error(err_detail)
                    logger.warning(
                        "%s on model %s (attempt %d)",
                        err_detail,
                        model_name,
                        attempt + 1,
                    )
                except Exception as exc:
                    err_detail = f"{provider_label}: {str(exc) or exc.__class__.__name__}"
                    _record_error(err_detail)
                    logger.warning(
                        "%s attempt %d on %s failed: %s",
                        provider_label,
                        attempt + 1,
                        model_name,
                        err_detail,
                    )
        return None

    # Priority 1: Groq Cloud (geo-unrestricted)
    if groq_key:
        try:
            discovered_groq_models = await asyncio.to_thread(
                _discover_live_groq_models_sync,
                groq_key,
            )
        except urllib.error.HTTPError as exc:
            err_detail = f"Groq model discovery {_extract_http_error_detail(exc)}"
            _record_error(err_detail)
            logger.warning("%s", err_detail)
            discovered_groq_models = []
        except Exception as exc:
            err_detail = f"Groq model discovery failed: {str(exc) or exc.__class__.__name__}"
            _record_error(err_detail)
            logger.warning("%s", err_detail)
            discovered_groq_models = []

        groq_models = tuple(discovered_groq_models) if discovered_groq_models else GROQ_MODELS
        paper = await _try_openai_compatible(
            provider_label="Groq",
            api_key=groq_key,
            api_url=GROQ_API_URL,
            models=groq_models,
        )
        if paper is not None:
            return paper

    # Priority 2: OpenAI
    if openai_key:
        paper = await _try_openai_compatible(
            provider_label="OpenAI",
            api_key=openai_key,
            api_url=OPENAI_API_URL,
            models=OPENAI_MODELS,
        )
        if paper is not None:
            return paper

    # Priority 3: Gemini fallback
    if gemini_key:
        async def _try_gemini_model(
            model_name: str,
            prompt: str,
            attempt: int,
        ) -> tuple[GeneratedPaper | None, bool]:
            try:
                raw = (
                    await asyncio.to_thread(_call_gemini_sync, gemini_key, prompt)
                    if model_name == GEMINI_MODELS[0]
                    else await asyncio.to_thread(_call_gemini_sync, gemini_key, prompt, model_name)
                )
                return _build_paper(raw), False
            except urllib.error.HTTPError as exc:
                err_detail = _extract_http_error_detail(exc)
                _record_error(err_detail)
                logger.warning(
                    "Gemini %s on model %s (attempt %d)",
                    err_detail,
                    model_name,
                    attempt + 1,
                )
                return None, exc.code == 404
            except Exception as exc:
                err_detail = str(exc) or exc.__class__.__name__
                _record_error(err_detail)
                logger.warning(
                    "Gemini attempt %d on %s failed: %s",
                    attempt + 1,
                    model_name,
                    err_detail,
                )
                return None, False

        for attempt in range(2):
            prompt = _build_gemini_prompt(
                class_level=class_level,
                subject=subject,
                topic=topic,
                num_questions=num_questions,
                question_type=question_type,
                difficulty=difficulty,
                validation_feedback=feedback,
            )
            saw_404 = False
            for model_name in GEMINI_MODELS:
                paper, is_404 = await _try_gemini_model(model_name, prompt, attempt)
                if paper is not None:
                    return paper
                if is_404:
                    saw_404 = True

            if saw_404:
                try:
                    discovered_models = await asyncio.to_thread(
                        _discover_live_gemini_models_sync,
                        gemini_key,
                    )
                except urllib.error.HTTPError as exc:
                    err_detail = f"model discovery {_extract_http_error_detail(exc)}"
                    _record_error(err_detail)
                    logger.warning("Gemini %s (attempt %d)", err_detail, attempt + 1)
                    discovered_models = []
                except Exception as exc:
                    err_detail = f"model discovery failed: {str(exc) or exc.__class__.__name__}"
                    _record_error(err_detail)
                    logger.warning("Gemini %s (attempt %d)", err_detail, attempt + 1)
                    discovered_models = []

                for live_model in discovered_models:
                    if live_model in GEMINI_MODELS:
                        continue
                    paper, _ = await _try_gemini_model(live_model, prompt, attempt)
                    if paper is not None:
                        return paper

    if first_error_detail and first_error_detail != last_error_detail:
        error_summary = f"first error: {first_error_detail}; last error: {last_error_detail}"
    else:
        error_summary = last_error_detail

    raise AiPaperGenerationError(
        "Live AI service unavailable: please verify GROQ_API_KEY, OPENAI_API_KEY, "
        f"or GEMINI_API_KEY in Render Environment Variables ({error_summary})"
    )
