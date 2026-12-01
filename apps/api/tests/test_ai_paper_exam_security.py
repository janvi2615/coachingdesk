"""Tests for Step 3: AI Paper Exam Mode, Answer Key Release, and Scheduled Time-Lock."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.stage4_repo import (
    AiPracticePaperRecord,
    serialize_student_practice_paper,
)
from coachingdesk.main import create_app

TEST_SECRET = "test-super-secret-jwt-key-at-least-32-bytes"
TEST_SUPABASE_URL = "https://example.supabase.co"


def _issue_token(user_id: UUID, email: str = "teacher@apex.in") -> str:
    payload: dict[str, object] = {
        "sub": str(user_id),
        "aud": "authenticated",
        "iss": f"{TEST_SUPABASE_URL}/auth/v1",
        "email": email,
        "role": "authenticated",
        "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
    }
    return jwt.encode(payload, TEST_SECRET, algorithm="HS256")


class _StubSession:
    async def execute(self, stmt, params=None):  # noqa: ANN001, ANN201
        return SimpleNamespace(
            all=lambda: [],
            one_or_none=lambda: None,
            scalars=lambda: SimpleNamespace(all=lambda: []),
        )


def _make_client(
    *,
    role: str = "faculty",
    monkeypatch=None,  # noqa: ANN001
) -> tuple[TestClient, UUID, UUID]:
    resolved_user = uuid4()
    resolved_inst = uuid4()
    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    async def _fake_get_active_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        if institute_id != resolved_inst:
            return None
        return SimpleNamespace(
            institute_id=resolved_inst,
            institute_name="Apex Coaching Classes",
            institute_slug="apex-coaching",
            role=role,
        )

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_get_active_membership)
    app.dependency_overrides[get_db_session] = _override_db
    return TestClient(app), resolved_user, resolved_inst


def _sample_paper(
    *,
    paper_mode: str = "practice",
    answer_key_released: bool = False,
    scheduled_start_at: datetime | None = None,
    scheduled_end_at: datetime | None = None,
) -> AiPracticePaperRecord:
    return AiPracticePaperRecord(
        id=uuid4(),
        institute_id=uuid4(),
        batch_id=uuid4(),
        title="Electrostatics Test",
        class_level="Class 12",
        subject="Physics",
        topic="Gauss Law",
        question_type="mcq",
        difficulty="medium",
        total_marks=4,
        questions=[
            {
                "id": "q1",
                "question_type": "mcq",
                "prompt": "SI unit of electric flux is?",
                "marks": 4,
                "options": ["N m^2 / C", "N / C", "J / C", "V / m"],
                "correct_option_index": 0,
                "answer_key": "(A) N m^2 / C",
                "explanation": "Flux = E * A = (N/C) * m^2.",
            }
        ],
        generator_source="smart_template",
        created_at=datetime.now(UTC),
        paper_mode=paper_mode,
        answer_key_released=answer_key_released,
        scheduled_start_at=scheduled_start_at,
        scheduled_end_at=scheduled_end_at,
    )


def test_exam_mode_strips_answer_key_until_released() -> None:
    now = datetime.now(UTC)

    # Practice mode: answer key visible immediately
    practice = _sample_paper(paper_mode="practice")
    practice_out = serialize_student_practice_paper(practice, batch_name="Batch A", now=now)
    assert practice_out["answer_key_visible"] is True
    assert practice_out["questions"][0]["correct_option_index"] == 0
    assert practice_out["questions"][0]["answer_key"] == "(A) N m^2 / C"
    assert "Flux = E * A" in practice_out["questions"][0]["explanation"]

    # Exam mode (not released): answer key completely stripped
    exam_locked_key = _sample_paper(paper_mode="exam", answer_key_released=False)
    exam_out = serialize_student_practice_paper(exam_locked_key, batch_name="Batch A", now=now)
    assert exam_out["answer_key_visible"] is False
    assert exam_out["questions"][0]["correct_option_index"] is None
    assert exam_out["questions"][0]["answer_key"] == ""
    assert exam_out["questions"][0]["explanation"] == ""

    # Exam mode (released): answer key visible
    exam_released = _sample_paper(paper_mode="exam", answer_key_released=True)
    released_out = serialize_student_practice_paper(exam_released, batch_name="Batch A", now=now)
    assert released_out["answer_key_visible"] is True
    assert released_out["questions"][0]["correct_option_index"] == 0
    assert released_out["questions"][0]["answer_key"] == "(A) N m^2 / C"


def test_scheduled_time_lock_blocks_before_start_and_unlocks_at_start() -> None:
    now = datetime(2026, 12, 1, 8, 30, 0, tzinfo=UTC)
    start_at = datetime(2026, 12, 1, 8, 45, 0, tzinfo=UTC)
    end_at = datetime(2026, 12, 1, 9, 45, 0, tzinfo=UTC)

    paper = _sample_paper(
        paper_mode="exam",
        answer_key_released=False,
        scheduled_start_at=start_at,
        scheduled_end_at=end_at,
    )

    # Before start time: questions blocked at API level
    locked_out = serialize_student_practice_paper(paper, batch_name="Batch A", now=now)
    assert locked_out["is_locked"] is True
    assert locked_out["lock_reason"] == "not_started"
    assert locked_out["questions"] == []
    assert locked_out["question_count"] == 1

    # At exact start time: unlocked, but answer key still stripped in Exam Mode
    unlocked_out = serialize_student_practice_paper(paper, batch_name="Batch A", now=start_at)
    assert unlocked_out["is_locked"] is False
    assert unlocked_out["lock_reason"] is None
    assert len(unlocked_out["questions"]) == 1
    assert unlocked_out["questions"][0]["answer_key"] == ""

    # After end time (key not released): locked as ended
    after_end = end_at + timedelta(minutes=1)
    ended_out = serialize_student_practice_paper(paper, batch_name="Batch A", now=after_end)
    assert ended_out["is_locked"] is True
    assert ended_out["lock_reason"] == "ended"
    assert ended_out["questions"] == []


def test_publish_and_release_answer_key_endpoints(monkeypatch) -> None:
    client, user_id, institute_id = _make_client(role="faculty", monkeypatch=monkeypatch)
    batch_id = uuid4()
    paper_id = uuid4()
    start_at = datetime.now(UTC) + timedelta(hours=2)
    end_at = start_at + timedelta(hours=1)

    async def _fake_create_batch_ai_paper(session, **kwargs):  # noqa: ANN001, ANN003, ANN202
        return AiPracticePaperRecord(
            id=paper_id,
            institute_id=institute_id,
            batch_id=batch_id,
            title=kwargs["title"],
            class_level=kwargs["class_level"],
            subject=kwargs["subject"],
            topic=kwargs["topic"],
            question_type=kwargs["question_type"],
            difficulty=kwargs["difficulty"],
            total_marks=kwargs["total_marks"],
            questions=kwargs["questions"],
            generator_source=kwargs["generator_source"],
            paper_mode=kwargs["paper_mode"],
            answer_key_released=False,
            scheduled_start_at=kwargs["scheduled_start_at"],
            scheduled_end_at=kwargs["scheduled_end_at"],
            created_at=datetime.now(UTC),
        )

    async def _fake_set_released(session, **kwargs):  # noqa: ANN001, ANN003, ANN202
        return _sample_paper(
            paper_mode="exam",
            answer_key_released=bool(kwargs["released"]),
            scheduled_start_at=start_at,
            scheduled_end_at=end_at,
        )

    monkeypatch.setattr(
        "coachingdesk.api.routes.ai_papers.create_batch_ai_paper",
        _fake_create_batch_ai_paper,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.ai_papers.set_ai_paper_answer_key_released",
        _fake_set_released,
    )

    headers = {
        "Authorization": f"Bearer {_issue_token(user_id)}",
        "X-Institute-Id": str(institute_id),
    }

    # Invalid schedule window (end <= start) -> 422
    bad_res = client.post(
        f"/v1/batches/{batch_id}/ai-papers",
        headers=headers,
        json={
            "title": "Unit Test",
            "class_level": "Class 12",
            "subject": "Physics",
            "topic": "Optics",
            "question_type": "mcq",
            "difficulty": "medium",
            "paper_mode": "exam",
            "scheduled_start_at": start_at.isoformat(),
            "scheduled_end_at": (start_at - timedelta(minutes=10)).isoformat(),
            "questions": [
                {
                    "id": "q1",
                    "question_type": "mcq",
                    "prompt": "Sample?",
                    "marks": 1,
                    "options": ["A", "B"],
                    "correct_option_index": 0,
                    "answer_key": "(A) A",
                    "explanation": "",
                }
            ],
        },
    )
    assert bad_res.status_code == 422

    # Valid exam mode + schedule publish -> 201
    pub_res = client.post(
        f"/v1/batches/{batch_id}/ai-papers",
        headers=headers,
        json={
            "title": "Unit Test",
            "class_level": "Class 12",
            "subject": "Physics",
            "topic": "Optics",
            "question_type": "mcq",
            "difficulty": "medium",
            "paper_mode": "exam",
            "scheduled_start_at": start_at.isoformat(),
            "scheduled_end_at": end_at.isoformat(),
            "questions": [
                {
                    "id": "q1",
                    "question_type": "mcq",
                    "prompt": "Sample?",
                    "marks": 1,
                    "options": ["A", "B"],
                    "correct_option_index": 0,
                    "answer_key": "(A) A",
                    "explanation": "",
                }
            ],
        },
    )
    assert pub_res.status_code == 201
    pub_data = pub_res.json()["paper"]
    assert pub_data["paper_mode"] == "exam"
    assert pub_data["answer_key_released"] is False
    assert pub_data["scheduled_start_at"] is not None

    # Release answer key -> 200
    rel_res = client.patch(
        f"/v1/ai-papers/{paper_id}/answer-key",
        headers=headers,
        json={"released": True},
    )
    assert rel_res.status_code == 200
    assert rel_res.json()["paper"]["answer_key_released"] is True
