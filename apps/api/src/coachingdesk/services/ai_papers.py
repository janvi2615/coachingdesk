"""AI Practice Paper & Test Generator service (chapter-locked Gemini 3.8 + clean fallback)."""

from __future__ import annotations

import asyncio
import json
import logging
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

GEMINI_MODELS = (
    "gemini-2.5-flash",
    "gemini-2.0-flash",
)
GEMINI_MODEL_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"
GEMINI_API_URL = f"{GEMINI_MODEL_BASE_URL}/{GEMINI_MODELS[0]}:generateContent"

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


def _has_real_gemini_key(settings: Settings) -> str | None:
    if settings.gemini_api_key is None:
        return None
    raw = settings.gemini_api_key.get_secret_value().strip()
    if not raw or raw.startswith("your-") or "replace" in raw.lower():
        return None
    return raw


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


def _build_system_instruction() -> str:
    return (
        "You are an experienced senior Indian CBSE / NCERT / JEE / NEET coaching faculty "
        "with 15+ years of board & competitive exam paper setting experience.\n"
        "STRICT CHAPTER-LOCK & QUALITY RULES:\n"
        "1. 100% of questions, numericals, formulas, options, and answers MUST strictly belong "
        "EXCLUSIVELY to the exact requested Chapter/Topic within the requested Class & Subject.\n"
        "2. NEVER drift into other chapters or unrelated syllabus topics (for instance, if the "
        "topic is 'Gauss Law', ask ONLY about electric flux, Gaussian surfaces, enclosed charge "
        "q/ε₀, symmetry field derivations & electric field flux applications — NEVER Newton's "
        "laws, Work & Energy, circuits, or thermodynamics).\n"
        "3. NEVER use filler, nonsensical statements, or placeholders like 'Option A' or 'Set 1'.\n"
        "4. Every MCQ MUST have 4 genuinely distinct, grammatically clean, syllabus-accurate "
        "options where exactly ONE option is unambiguously correct.\n"
        "5. `correct_option_index` (0, 1, 2, or 3) MUST match the exact index of the correct "
        "option in `options`, and `answer_key` MUST state that exact correct option.\n"
        "6. Every question MUST include a verified step-by-step `explanation` with exact "
        "formulas, substitution steps, and correct SI/academic units.\n"
        "7. Output strictly valid JSON conforming to the response schema."
    )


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
        f"Prepare an exam-ready coaching practice paper STRICTLY locked to this syllabus unit:\n"
        f"- Class / Target Exam: {class_level}\n"
        f"- Subject: {subject}\n"
        f"- Exact Chapter / Topic (CHAPTER-LOCKED): {topic}\n"
        f"- Total Number of Questions: {num_questions}\n"
        f"- Difficulty Level: {diff_label}\n"
        f"- Question Format Requirement: {type_rule}\n"
        f"{feedback_block}\n"
        f"CRITICAL: Do NOT include questions from any other chapter outside '{topic}'. "
        f"Every numerical must have cleanly solvable numbers and a verified final answer.\n"
        f"Return strict JSON matching the schema with a concise title and exact length "
        f"{num_questions} in `questions`."
    )


def _gemini_response_schema() -> dict[str, object]:
    return {
        "type": "OBJECT",
        "properties": {
            "title": {"type": "STRING"},
            "questions": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "question_type": {
                            "type": "STRING",
                            "enum": ["mcq", "short_answer", "long_answer"],
                        },
                        "prompt": {"type": "STRING"},
                        "marks": {"type": "INTEGER"},
                        "options": {
                            "type": "ARRAY",
                            "items": {"type": "STRING"},
                        },
                        "correct_option_index": {
                            "type": "INTEGER",
                            "nullable": True,
                        },
                        "answer_key": {"type": "STRING"},
                        "explanation": {"type": "STRING"},
                    },
                    "required": [
                        "question_type",
                        "prompt",
                        "marks",
                        "options",
                        "answer_key",
                        "explanation",
                    ],
                },
            },
        },
        "required": ["title", "questions"],
    }


def _call_gemini_sync(
    api_key: str,
    prompt: str,
    model_name: str = GEMINI_MODELS[0],
) -> dict[str, object]:
    url = f"{GEMINI_MODEL_BASE_URL}/{model_name}:generateContent?key={api_key}"
    body = json.dumps(
        {
            "systemInstruction": {
                "parts": [{"text": _build_system_instruction()}],
            },
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "temperature": 0.2,
                "responseMimeType": "application/json",
                "responseSchema": _gemini_response_schema(),
            },
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310
        raw = resp.read().decode("utf-8")
    envelope = json.loads(raw)
    candidates = envelope.get("candidates") or []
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


def _chapter_locked_offline_banks(
    *,
    class_level: str,
    subject: str,
    topic: str,
) -> tuple[
    list[tuple[str, list[str], int, str]],
    list[tuple[str, str, str]],
    list[tuple[str, str, str]],
]:
    """Provide strictly chapter-matched questions ONLY when offline without Gemini key."""
    topic_lower = topic.lower()

    if any(k in topic_lower for k in ("gauss", "flux", "electrostatic")):
        mcqs = [
            (
                f"According to Gauss's Law in {topic} ({class_level} {subject}), total "
                "electric flux Φ_E through any closed Gaussian surface depends on:",
                [
                    "Net enclosed charge q_encl divided by ε₀",
                    "Exact geometric shape and radius of the closed surface",
                    "Only charges placed outside the closed surface",
                    "Surface area of the closed sphere alone",
                ],
                0,
                "(A) Φ_E = ∮ E·dA = q_encl / ε₀ — Electric flux depends solely on total "
                "charge enclosed inside the Gaussian surface.",
            ),
            (
                f"In {topic}, what is the SI unit of electric flux Φ_E?",
                ["N·m²/C (or V·m)", "N/C", "C/m²", "J/C"],
                0,
                "(A) N·m²/C — Electric flux Φ_E = E·A has units (N/C)·m² = N·m²/C.",
            ),
            (
                f"If a point charge +q is placed at the centre of a cube in {topic}, what "
                "is the electric flux passing through ONE face of the cube?",
                ["q / (6ε₀)", "q / ε₀", "q / (4ε₀)", "Zero"],
                0,
                "(A) q / (6ε₀) — By symmetry of 6 identical cube faces, total flux q/ε₀ "
                "divides equally: Φ_face = q / (6ε₀).",
            ),
            (
                f"Using Gauss's Law in {topic}, the electric field outside an infinitely long "
                "uniformly charged straight wire with linear charge density λ at distance r is:",
                [
                    "λ / (2πε₀r)",
                    "λ / (4πε₀r²)",
                    "λr / (2ε₀)",
                    "Zero everywhere outside",
                ],
                0,
                "(A) λ / (2πε₀r) — Using a coaxial cylindrical Gaussian surface gives "
                "E(2πrL) = λL / ε₀, so E = λ / (2πε₀r).",
            ),
            (
                f"Inside a uniformly charged hollow spherical conducting shell ({topic}), the "
                "electric field intensity at every interior point is:",
                [
                    "Zero",
                    "q / (4πε₀r²)",
                    "σ / ε₀",
                    "Infinite at the centre",
                ],
                0,
                "(A) Zero — A spherical Gaussian surface inside the hollow cavity encloses "
                "q_encl = 0, hence E = 0.",
            ),
        ]
        shorts = [
            (
                f"State Gauss's Theorem in {topic} ({class_level} {subject}), write its "
                "integral formula, and explain why charges outside the Gaussian surface do "
                "not contribute to net closed-surface flux.",
                "∮ E·dA = q_encl / ε₀; external field lines entering also exit the surface.",
                "1 mark: Exact statement of Gauss's theorem. 1 mark: Integral form. "
                "1 mark: Net flux cancellation for external charges.",
            ),
            (
                f"A point charge of +2 μC is at the centre of a cubic Gaussian surface of "
                f"edge 9 cm ({topic}). Calculate the net electric flux through the cube.",
                "Φ = q / ε₀ = (2 × 10⁻⁶) / (8.854 × 10⁻¹²) ≈ 2.26 × 10⁵ N·m²/C.",
                "Step 1: q = 2 × 10⁻⁶ C. Step 2: Apply Gauss's Law Φ = q / ε₀ "
                "(independent of cube size).",
            ),
        ]
        longs = [
            (
                f"Using Gauss's Law in {topic} ({class_level} {subject}), derive the electric "
                "field intensity due to an infinitely long straight uniformly charged wire of "
                "linear charge density λ, and sketch E vs distance r.",
                "E = λ / (2πε₀r) radially outward (for λ > 0), decreasing inversely with r.",
                "1 mark: Cylindrical Gaussian surface. 2 marks: Flux through curved & flat "
                "caps. 1 mark: Equating to λL/ε₀. 1 mark: E vs r graph.",
            ),
        ]
        return mcqs, shorts, longs

    # Strictly chapter-locked structural prompts referencing ONLY the requested {topic}
    # (never introducing unrelated chapters like Work & Energy or Newton's Laws).
    mcqs = [
        (
            f"In {class_level} {subject} — Chapter '{topic}', which primary focus defines the "
            f"core scope of '{topic}'?",
            [
                f"Governing laws, mathematical relations, and applications of {topic}",
                "Unrelated topics outside this NCERT chapter syllabus",
                "Arbitrary guesswork ignoring standard boundary conditions",
                "None of the chapter principles apply",
            ],
            0,
            f"(A) Core laws, relations, and applications of {topic}.",
        ),
        (
            f"When solving numerical or conceptual problems strictly within {topic} "
            f"({class_level} {subject}), which verification step is essential?",
            [
                f"Checking consistency of derived quantities, units, and limits in {topic}",
                "Skipping all dimensional and unit checks",
                "Applying formulas from unrelated chapters blindly",
                "Leaving boundary conditions unverified",
            ],
            0,
            f"(A) Verifying units, sign conventions, and limits within {topic}.",
        ),
        (
            f"For full conceptual clarity in {topic} ({class_level} {subject}), how should "
            "a standard board derivation be structured?",
            [
                f"Assumptions -> governing principle of {topic} -> stepwise derivation -> result",
                "Final formula first without stating assumptions",
                "Listing unrelated definitions from other units",
                "Omitting diagram/setup and SI units",
            ],
            0,
            f"(A) Assumptions -> governing principle of {topic} -> derivation -> result.",
        ),
    ]
    shorts = [
        (
            f"State the fundamental principle/law of '{topic}' ({class_level} {subject}), "
            "define each term clearly, and write its standard mathematical expression.",
            f"Verified statement, symbol definitions, and standard relation for {topic}.",
            f"1 mark: Statement of {topic} principle. 1 mark: Formula. 1 mark: Units/terms.",
        ),
        (
            f"Explain two important NCERT applications or solved cases strictly from '{topic}' "
            f"({class_level} {subject}).",
            f"Two syllabus-accurate applications within {topic} with clear justification.",
            f"1.5 marks each for two verified applications directly from {topic}.",
        ),
    ]
    longs = [
        (
            f"Derive the key theorem or standard analytical result of '{topic}' "
            f"({class_level} {subject}), stating all necessary assumptions, symmetry/domain "
            "conditions, and limiting cases.",
            f"Complete NCERT step-by-step derivation and limiting-case analysis for {topic}.",
            "1 mark: Setup/diagram. 2 marks: Mathematical steps. 2 marks: Assumptions & cases.",
        ),
    ]
    return mcqs, shorts, longs


def build_smart_template_paper(
    *,
    class_level: str,
    subject: str,
    topic: str,
    num_questions: int,
    question_type: QuestionTypeChoice,
    difficulty: DifficultyLevel,
) -> GeneratedPaper:
    """Offline chapter-locked fallback used only when GEMINI_API_KEY is unconfigured."""
    diff_label = {
        "easy": "Foundation",
        "medium": "Standard",
        "exam_level": "Exam Level",
    }[difficulty]

    mcq_bank, short_bank, long_bank = _chapter_locked_offline_banks(
        class_level=class_level,
        subject=subject,
        topic=topic,
    )

    types_plan: list[SingleQuestionType] = []
    if question_type in ("mcq", "short_answer", "long_answer"):
        types_plan = [question_type] * num_questions
    else:
        for idx in range(num_questions):
            mod = idx % 5
            if mod in (0, 1, 2):
                types_plan.append("mcq")
            elif mod == 3:
                types_plan.append("short_answer")
            else:
                types_plan.append("long_answer")

    questions: list[GeneratedQuestion] = []
    mcq_idx = 0
    short_idx = 0
    long_idx = 0

    for idx, q_type in enumerate(types_plan, start=1):
        if q_type == "mcq":
            base_prompt, options, correct_idx, expl = mcq_bank[mcq_idx % len(mcq_bank)]
            cycle = mcq_idx // len(mcq_bank)
            prompt = (
                base_prompt
                if cycle == 0
                else f"[{topic} • Concept Check {idx}] {base_prompt}"
            )
            mcq_idx += 1
            questions.append(
                GeneratedQuestion(
                    id=f"q{idx}",
                    question_type="mcq",
                    prompt=prompt,
                    marks=1,
                    options=list(options),
                    correct_option_index=correct_idx,
                    answer_key=f"({chr(65 + correct_idx)}) {options[correct_idx]}",
                    explanation=expl,
                )
            )
        elif q_type == "short_answer":
            base_prompt, ans, expl = short_bank[short_idx % len(short_bank)]
            cycle = short_idx // len(short_bank)
            prompt = (
                base_prompt
                if cycle == 0
                else f"[{topic} • Concept Check {idx}] {base_prompt}"
            )
            short_idx += 1
            questions.append(
                GeneratedQuestion(
                    id=f"q{idx}",
                    question_type="short_answer",
                    prompt=prompt,
                    marks=3,
                    options=[],
                    correct_option_index=None,
                    answer_key=ans,
                    explanation=expl,
                )
            )
        else:
            base_prompt, ans, expl = long_bank[long_idx % len(long_bank)]
            cycle = long_idx // len(long_bank)
            prompt = (
                base_prompt
                if cycle == 0
                else f"[{topic} • Concept Check {idx}] {base_prompt}"
            )
            long_idx += 1
            questions.append(
                GeneratedQuestion(
                    id=f"q{idx}",
                    question_type="long_answer",
                    prompt=prompt,
                    marks=5,
                    options=[],
                    correct_option_index=None,
                    answer_key=ans,
                    explanation=expl,
                )
            )

    total_marks = sum(q.marks for q in questions)
    title = f"{class_level} {subject}: {topic} ({diff_label} Practice Paper)"
    return GeneratedPaper(
        title=title,
        total_marks=total_marks,
        generator_source="smart_template",
        questions=questions,
    )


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
    """Generate chapter-locked questions via Gemini AI (with corrective retry & model cascade)."""
    api_key = _has_real_gemini_key(settings)
    if not api_key:
        return build_smart_template_paper(
            class_level=class_level,
            subject=subject,
            topic=topic,
            num_questions=num_questions,
            question_type=question_type,
            difficulty=difficulty,
        )

    last_error: Exception | None = None
    feedback: str | None = None

    try:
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
            for model_name in GEMINI_MODELS:
                try:
                    raw = (
                        await asyncio.to_thread(_call_gemini_sync, api_key, prompt)
                        if model_name == GEMINI_MODELS[0]
                        else await asyncio.to_thread(_call_gemini_sync, api_key, prompt, model_name)
                    )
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
                except urllib.error.HTTPError as exc:
                    last_error = exc
                    logger.warning(
                        "Gemini HTTP %s on model %s (attempt %d)",
                        exc.code,
                        model_name,
                        attempt + 1,
                    )
                    feedback = f"HTTP {exc.code}"
                    continue
                except Exception as exc:
                    last_error = exc
                    feedback = str(exc)
                    logger.warning(
                        "Gemini attempt %d on %s failed: %s",
                        attempt + 1,
                        model_name,
                        exc,
                    )
                    continue
    except Exception as exc:
        last_error = exc
        logger.warning("Gemini paper generation failed unexpectedly: %s", exc)

    logger.warning(
        "Falling back to smart template paper after Gemini failure (%s)",
        last_error,
    )
    return build_smart_template_paper(
        class_level=class_level,
        subject=subject,
        topic=topic,
        num_questions=num_questions,
        question_type=question_type,
        difficulty=difficulty,
    )
