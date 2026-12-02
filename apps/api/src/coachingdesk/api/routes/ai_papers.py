"""AI Test & Sample Paper Generator and batch publishing endpoints."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.operations_repo import NotFoundError
from coachingdesk.db.stage4_repo import (
    create_batch_ai_paper,
    delete_ai_paper,
    list_batch_ai_papers,
    set_ai_paper_answer_key_released,
    update_ai_paper_schedule,
)
from coachingdesk.services.ai_papers import (
    AiPaperGenerationError,
    DifficultyLevel,
    ItemQuestionType,
    QuestionTypeChoice,
    generate_practice_paper,
)

router = APIRouter(prefix="/v1", tags=["ai-papers"])


class PracticeQuestionItem(BaseModel):
    id: str
    question_type: ItemQuestionType
    prompt: str
    marks: int = Field(ge=1, le=20)
    options: list[str] = Field(default_factory=list)
    correct_option_index: int | None = None
    answer_key: str
    explanation: str = ""


class GeneratePaperRequest(BaseModel):
    class_level: str = Field(min_length=1, max_length=80)
    subject: str = Field(min_length=2, max_length=80)
    topic: str = Field(min_length=2, max_length=160)
    num_questions: int = Field(default=5, ge=1, le=25)
    question_type: QuestionTypeChoice = "mcq"
    difficulty: DifficultyLevel = "medium"

    @field_validator("class_level", "subject", "topic")
    @classmethod
    def clean_text(cls, value: str) -> str:
        return " ".join(value.split())


class GeneratedPaperPayload(BaseModel):
    title: str
    class_level: str
    subject: str
    topic: str
    question_type: QuestionTypeChoice
    difficulty: DifficultyLevel
    total_marks: int
    generator_source: Literal["gemini", "smart_template"]
    questions: list[PracticeQuestionItem]


class GeneratePaperResponse(BaseModel):
    paper: GeneratedPaperPayload


class PublishPaperRequest(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    class_level: str = Field(min_length=1, max_length=80)
    subject: str = Field(min_length=2, max_length=80)
    topic: str = Field(min_length=2, max_length=160)
    question_type: QuestionTypeChoice = "mcq"
    difficulty: DifficultyLevel = "medium"
    generator_source: Literal["gemini", "smart_template"] = "smart_template"
    questions: list[PracticeQuestionItem] = Field(min_length=1, max_length=25)
    paper_mode: Literal["practice", "exam"] = "practice"
    scheduled_start_at: datetime | None = None
    scheduled_end_at: datetime | None = None

    @model_validator(mode="after")
    def validate_schedule_window(self) -> "PublishPaperRequest":
        if self.scheduled_end_at is not None and self.scheduled_start_at is None:
            raise ValueError("scheduled_start_at is required when scheduled_end_at is provided.")
        if (
            self.scheduled_start_at is not None
            and self.scheduled_end_at is not None
            and self.scheduled_end_at <= self.scheduled_start_at
        ):
            raise ValueError("scheduled_end_at must be after scheduled_start_at.")
        return self


class PublishedPaperItem(BaseModel):
    id: UUID
    batch_id: UUID
    title: str
    class_level: str
    subject: str
    topic: str
    question_type: QuestionTypeChoice
    difficulty: DifficultyLevel
    total_marks: int
    generator_source: Literal["gemini", "smart_template"]
    questions: list[PracticeQuestionItem]
    paper_mode: Literal["practice", "exam"] = "practice"
    answer_key_released: bool = False
    scheduled_start_at: datetime | None = None
    scheduled_end_at: datetime | None = None
    created_at: datetime


class ReleaseAnswerKeyRequest(BaseModel):
    released: bool = True


class UpdatePaperScheduleRequest(BaseModel):
    paper_mode: Literal["practice", "exam"] | None = None
    scheduled_start_at: datetime | None = None
    scheduled_end_at: datetime | None = None

    @model_validator(mode="after")
    def validate_schedule_window(self) -> "UpdatePaperScheduleRequest":
        if self.scheduled_end_at is not None and self.scheduled_start_at is None:
            raise ValueError("scheduled_start_at is required when scheduled_end_at is provided.")
        if (
            self.scheduled_start_at is not None
            and self.scheduled_end_at is not None
            and self.scheduled_end_at <= self.scheduled_start_at
        ):
            raise ValueError("scheduled_end_at must be after scheduled_start_at.")
        return self


class BatchPapersResponse(BaseModel):
    papers: list[PublishedPaperItem]


class PublishPaperResponse(BaseModel):
    paper: PublishedPaperItem


def _to_published_item(rec) -> PublishedPaperItem:  # noqa: ANN001
    return PublishedPaperItem(
        id=rec.id,
        batch_id=rec.batch_id,
        title=rec.title,
        class_level=rec.class_level,
        subject=rec.subject,
        topic=rec.topic,
        question_type=rec.question_type,  # type: ignore[arg-type]
        difficulty=rec.difficulty,  # type: ignore[arg-type]
        total_marks=rec.total_marks,
        generator_source=rec.generator_source,  # type: ignore[arg-type]
        questions=[PracticeQuestionItem(**q) for q in rec.questions],
        paper_mode=getattr(rec, "paper_mode", "practice"),  # type: ignore[arg-type]
        answer_key_released=bool(getattr(rec, "answer_key_released", False)),
        scheduled_start_at=getattr(rec, "scheduled_start_at", None),
        scheduled_end_at=getattr(rec, "scheduled_end_at", None),
        created_at=rec.created_at,
    )


@router.post("/ai-papers/generate", response_model=GeneratePaperResponse)
async def generate_paper(
    request: Request,
    payload: GeneratePaperRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
) -> GeneratePaperResponse:
    """Generate a practice test paper + answer key using server-side Gemini or smart fallback."""
    _ = ctx
    settings = request.app.state.settings
    try:
        generated = await generate_practice_paper(
            settings=settings,
            class_level=payload.class_level,
            subject=payload.subject,
            topic=payload.topic,
            num_questions=payload.num_questions,
            question_type=payload.question_type,
            difficulty=payload.difficulty,
        )
    except AiPaperGenerationError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc
    return GeneratePaperResponse(
        paper=GeneratedPaperPayload(
            title=generated.title,
            class_level=payload.class_level,
            subject=payload.subject,
            topic=payload.topic,
            question_type=payload.question_type,
            difficulty=payload.difficulty,
            total_marks=generated.total_marks,
            generator_source=generated.generator_source,
            questions=[
                PracticeQuestionItem(
                    id=q.id,
                    question_type=q.question_type,
                    prompt=q.prompt,
                    marks=q.marks,
                    options=q.options,
                    correct_option_index=q.correct_option_index,
                    answer_key=q.answer_key,
                    explanation=q.explanation,
                )
                for q in generated.questions
            ],
        )
    )


@router.get("/batches/{batch_id}/ai-papers", response_model=BatchPapersResponse)
async def get_batch_papers(
    batch_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BatchPapersResponse:
    """List published AI practice papers for a batch."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        records = await list_batch_ai_papers(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return BatchPapersResponse(papers=[_to_published_item(r) for r in records])


@router.post(
    "/batches/{batch_id}/ai-papers",
    response_model=PublishPaperResponse,
    status_code=status.HTTP_201_CREATED,
)
async def publish_batch_paper(
    batch_id: UUID,
    payload: PublishPaperRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PublishPaperResponse:
    """Save and publish an AI practice paper to students of a batch."""
    total_marks = sum(q.marks for q in payload.questions)
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        record = await create_batch_ai_paper(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            created_by_user_id=ctx.user.user_id,
            title=payload.title,
            class_level=payload.class_level,
            subject=payload.subject,
            topic=payload.topic,
            question_type=payload.question_type,
            difficulty=payload.difficulty,
            total_marks=total_marks,
            questions=[q.model_dump() for q in payload.questions],
            generator_source=payload.generator_source,
            paper_mode=payload.paper_mode,
            scheduled_start_at=payload.scheduled_start_at,
            scheduled_end_at=payload.scheduled_end_at,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return PublishPaperResponse(paper=_to_published_item(record))


@router.patch("/ai-papers/{paper_id}/answer-key", response_model=PublishPaperResponse)
async def toggle_ai_paper_answer_key(
    paper_id: UUID,
    payload: ReleaseAnswerKeyRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PublishPaperResponse:
    """Release or hide the answer key for an exam-mode AI practice paper."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        record = await set_ai_paper_answer_key_released(
            session,
            institute_id=ctx.institute_id,
            paper_id=paper_id,
            released=payload.released,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return PublishPaperResponse(paper=_to_published_item(record))


@router.patch("/ai-papers/{paper_id}/schedule", response_model=PublishPaperResponse)
async def edit_ai_paper_schedule(
    paper_id: UUID,
    payload: UpdatePaperScheduleRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> PublishPaperResponse:
    """Update the mode or schedule window of an already-published AI practice paper."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        record = await update_ai_paper_schedule(
            session,
            institute_id=ctx.institute_id,
            paper_id=paper_id,
            paper_mode=payload.paper_mode,
            scheduled_start_at=payload.scheduled_start_at,
            scheduled_end_at=payload.scheduled_end_at,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return PublishPaperResponse(paper=_to_published_item(record))


@router.delete("/ai-papers/{paper_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_ai_paper(
    paper_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Delete a published AI practice paper."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        await delete_ai_paper(
            session,
            institute_id=ctx.institute_id,
            paper_id=paper_id,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
