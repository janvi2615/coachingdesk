"""Test marks and study material (notes / sample papers) endpoints."""

from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from coachingdesk.api.deps import InstituteContext, get_db_session, require_roles
from coachingdesk.db.operations_repo import (
    NotFoundError,
    create_study_material,
    create_test_with_marks,
    delete_study_material,
    list_batch_materials,
    list_batch_tests,
)

router = APIRouter(prefix="/v1", tags=["academics"])

MaterialType = Literal["notes", "sample_paper", "homework"]


class TestMarkEntryInput(BaseModel):
    student_id: UUID
    marks_obtained: float = Field(ge=0)
    remarks: str = Field(default="", max_length=200)


class CreateTestRequest(BaseModel):
    title: str = Field(min_length=2, max_length=140)
    subject: str = Field(default="", max_length=80)
    test_date: date = Field(default_factory=date.today)
    max_marks: float = Field(gt=0, le=1000)
    entries: list[TestMarkEntryInput]

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Test name must be at least 2 characters long")
        return cleaned


class TestMarkItem(BaseModel):
    student_id: UUID
    student_name: str
    roll_number: str
    marks_obtained: float
    remarks: str


class TestItem(BaseModel):
    id: UUID
    batch_id: UUID
    title: str
    subject: str = ""
    test_date: date
    max_marks: float
    marks: list[TestMarkItem]


class BatchTestsResponse(BaseModel):
    tests: list[TestItem]


class CreateTestResponse(BaseModel):
    test: TestItem


class StudyMaterialItem(BaseModel):
    id: UUID
    batch_id: UUID
    title: str
    material_type: MaterialType
    description: str
    resource_url: str
    created_at: datetime


class BatchMaterialsResponse(BaseModel):
    materials: list[StudyMaterialItem]


class CreateMaterialRequest(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    material_type: MaterialType = "notes"
    description: str = Field(default="", max_length=1000)
    resource_url: str = Field(default="", max_length=500)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if len(cleaned) < 2:
            raise ValueError("Title must be at least 2 characters long")
        return cleaned


class CreateMaterialResponse(BaseModel):
    material: StudyMaterialItem


def _to_test_item(record) -> TestItem:  # noqa: ANN001
    return TestItem(
        id=record.id,
        batch_id=record.batch_id,
        title=record.title,
        subject=record.subject,
        test_date=record.test_date,
        max_marks=record.max_marks,
        marks=[
            TestMarkItem(
                student_id=m.student_id,
                student_name=m.student_name,
                roll_number=m.roll_number,
                marks_obtained=m.marks_obtained,
                remarks=m.remarks,
            )
            for m in record.marks
        ],
    )


@router.get("/batches/{batch_id}/tests", response_model=BatchTestsResponse)
async def get_tests(
    batch_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BatchTestsResponse:
    """List tests and marks for a batch."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        records = await list_batch_tests(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return BatchTestsResponse(tests=[_to_test_item(r) for r in records])


@router.post(
    "/batches/{batch_id}/tests",
    response_model=CreateTestResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_test_and_marks(
    batch_id: UUID,
    payload: CreateTestRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateTestResponse:
    """Create a batch test and record student marks."""
    for entry in payload.entries:
        if entry.marks_obtained > payload.max_marks:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Marks obtained cannot exceed maximum marks",
            )
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        record = await create_test_with_marks(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            created_by_user_id=ctx.user.user_id,
            title=payload.title,
            subject=payload.subject,
            test_date=payload.test_date,
            max_marks=payload.max_marks,
            entries=[(e.student_id, e.marks_obtained, e.remarks) for e in payload.entries],
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return CreateTestResponse(test=_to_test_item(record))


@router.get("/batches/{batch_id}/materials", response_model=BatchMaterialsResponse)
async def get_materials(
    batch_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> BatchMaterialsResponse:
    """List study materials for a batch."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        records = await list_batch_materials(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return BatchMaterialsResponse(
        materials=[
            StudyMaterialItem(
                id=r.id,
                batch_id=r.batch_id,
                title=r.title,
                material_type=r.material_type,  # type: ignore[arg-type]
                description=r.description,
                resource_url=r.resource_url,
                created_at=r.created_at,
            )
            for r in records
        ]
    )


@router.post(
    "/batches/{batch_id}/materials",
    response_model=CreateMaterialResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_material(
    batch_id: UUID,
    payload: CreateMaterialRequest,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> CreateMaterialResponse:
    """Publish notes, sample paper, or homework for a batch."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        record = await create_study_material(
            session,
            institute_id=ctx.institute_id,
            batch_id=batch_id,
            created_by_user_id=ctx.user.user_id,
            title=payload.title,
            material_type=payload.material_type,
            description=payload.description,
            resource_url=payload.resource_url,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return CreateMaterialResponse(
        material=StudyMaterialItem(
            id=record.id,
            batch_id=record.batch_id,
            title=record.title,
            material_type=record.material_type,  # type: ignore[arg-type]
            description=record.description,
            resource_url=record.resource_url,
            created_at=record.created_at,
        )
    )


@router.delete("/materials/{material_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_material(
    material_id: UUID,
    ctx: Annotated[
        InstituteContext,
        Depends(require_roles("owner", "admin", "faculty")),
    ],
    session: Annotated[AsyncSession, Depends(get_db_session)],
) -> None:
    """Delete a study material item."""
    teacher_uid = ctx.teacher_filter_user_id
    kwargs: dict[str, object] = {}
    if teacher_uid is not None:
        kwargs["teacher_user_id"] = teacher_uid
    try:
        await delete_study_material(
            session,
            institute_id=ctx.institute_id,
            material_id=material_id,
            **kwargs,  # type: ignore[arg-type]
        )
    except NotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
