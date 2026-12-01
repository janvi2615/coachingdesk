"""Tests for Step 5: 60-day trial, Razorpay webhook, and Super-Admin routes."""

from datetime import UTC, datetime, timedelta
import hashlib
import hmac
import json
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
from fastapi.testclient import TestClient

from coachingdesk.api.deps import get_db_session
from coachingdesk.core.config import Settings
from coachingdesk.db.models import InstituteSubscription
from coachingdesk.db.subscriptions_repo import (
    SubscriptionPaymentRecord,
    SubscriptionSnapshot,
    SuperAdminInstituteItem,
    compute_subscription_state,
)
from coachingdesk.main import create_app

TEST_SECRET = "test-super-secret-jwt-key-at-least-32-bytes"
TEST_SUPABASE_URL = "https://example.supabase.co"
WEBHOOK_SECRET = "test-razorpay-webhook-secret"


def _issue_token(user_id: UUID, email: str) -> str:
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
            scalar_one_or_none=lambda: None,
            scalars=lambda: SimpleNamespace(all=lambda: []),
        )


def test_compute_subscription_state_trial_expired_active_and_locked() -> None:
    now = datetime.now(UTC)
    inst_id = uuid4()

    trial_sub = InstituteSubscription(
        id=uuid4(),
        institute_id=inst_id,
        plan_code="trial_60d",
        status="trialing",
        trial_started_at=now - timedelta(days=10),
        trial_ends_at=now + timedelta(days=50),
        current_period_ends_at=None,
        manual_lock=False,
        razorpay_customer_id="",
        razorpay_subscription_id="",
        last_payment_id="",
        notes="",
        created_at=now,
        updated_at=now,
    )
    snap_trial = compute_subscription_state(trial_sub, now=now)
    assert snap_trial.status == "trialing"
    assert snap_trial.is_blocked is False
    assert snap_trial.days_remaining == 50

    trial_sub.trial_ends_at = now - timedelta(days=1)
    snap_expired = compute_subscription_state(trial_sub, now=now)
    assert snap_expired.status == "expired"
    assert snap_expired.is_blocked is True
    assert snap_expired.days_remaining == 0

    trial_sub.status = "active"
    trial_sub.current_period_ends_at = now + timedelta(days=25)
    snap_active = compute_subscription_state(trial_sub, now=now)
    assert snap_active.status == "active"
    assert snap_active.is_blocked is False
    assert snap_active.days_remaining == 25

    trial_sub.manual_lock = True
    snap_locked = compute_subscription_state(trial_sub, now=now)
    assert snap_locked.status == "locked"
    assert snap_locked.is_blocked is True


def test_razorpay_webhook_verifies_signature_and_unlocks(monkeypatch) -> None:  # noqa: ANN001
    inst_id = uuid4()
    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
        razorpay_webhook_secret=WEBHOOK_SECRET,
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    app.dependency_overrides[get_db_session] = _override_db

    async def _fake_activate(session, **kwargs):  # noqa: ANN001, ANN202
        now = datetime.now(UTC)
        return SubscriptionSnapshot(
            institute_id=kwargs["institute_id"],
            plan_code=kwargs["plan_code"],
            status="active",
            trial_started_at=now - timedelta(days=60),
            trial_ends_at=now,
            current_period_ends_at=now + timedelta(days=30),
            manual_lock=False,
            days_remaining=30,
            is_blocked=False,
            last_payment_id=kwargs["payment_id"],
        )

    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.activate_subscription_from_payment",
        _fake_activate,
    )

    body = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_rzp_001",
                        "order_id": "order_rzp_001",
                        "amount": 49900,
                        "notes": {"institute_id": str(inst_id), "plan_code": "pro_monthly"},
                    }
                }
            },
        }
    ).encode("utf-8")
    sig = hmac.new(WEBHOOK_SECRET.encode("utf-8"), body, hashlib.sha256).hexdigest()

    client = TestClient(app)
    bad = client.post("/v1/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": "bad"})
    assert bad.status_code == 401

    ok = client.post("/v1/webhooks/razorpay", content=body, headers={"X-Razorpay-Signature": sig})
    assert ok.status_code == 200
    assert ok.json()["status"] == "active"
    assert ok.json()["is_blocked"] is False


def test_super_admin_access_and_controls(monkeypatch) -> None:  # noqa: ANN001
    admin_id = uuid4()
    regular_id = uuid4()
    inst_id = uuid4()

    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
        super_admin_emails="founder@coachingdesk.in",
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    app.dependency_overrides[get_db_session] = _override_db

    now = datetime.now(UTC)

    async def _fake_list_institutes(session):  # noqa: ANN001, ANN202
        return [
            SuperAdminInstituteItem(
                institute_id=inst_id,
                institute_name="Apex Academy",
                institute_slug="apex-academy",
                owner_email="owner@apex.in",
                owner_name="Owner",
                student_count=12,
                batch_count=2,
                plan_code="trial_60d",
                status="trialing",
                trial_started_at=now,
                trial_ends_at=now + timedelta(days=60),
                current_period_ends_at=None,
                manual_lock=False,
                days_remaining=60,
                is_blocked=False,
                created_at=now,
            )
        ]

    async def _fake_list_logs(session):  # noqa: ANN001, ANN202
        return [
            SubscriptionPaymentRecord(
                id=uuid4(),
                institute_id=inst_id,
                institute_name="Apex Academy",
                provider="razorpay",
                order_id="ord_1",
                payment_id="pay_1",
                amount_inr=499.0,
                currency="INR",
                status="paid",
                plan_code="pro_monthly",
                created_at=now,
            )
        ]

    async def _fake_extend(session, *, institute_id, days):  # noqa: ANN001, ANN202
        return SubscriptionSnapshot(
            institute_id=institute_id,
            plan_code="trial_60d",
            status="trialing",
            trial_started_at=now,
            trial_ends_at=now + timedelta(days=90),
            current_period_ends_at=None,
            manual_lock=False,
            days_remaining=90,
            is_blocked=False,
            last_payment_id="",
        )

    monkeypatch.setattr(
        "coachingdesk.api.routes.super_admin.list_all_institutes_for_super_admin",
        _fake_list_institutes,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.super_admin.list_all_payment_logs_for_super_admin",
        _fake_list_logs,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.super_admin.extend_institute_trial",
        _fake_extend,
    )

    client = TestClient(app)
    non_admin_tok = _issue_token(regular_id, "teacher@apex.in")
    res_forbidden = client.get(
        "/v1/super-admin/overview",
        headers={"Authorization": f"Bearer {non_admin_tok}"},
    )
    assert res_forbidden.status_code == 403

    admin_tok = _issue_token(admin_id, "founder@coachingdesk.in")
    res_ok = client.get(
        "/v1/super-admin/overview",
        headers={"Authorization": f"Bearer {admin_tok}"},
    )
    assert res_ok.status_code == 200
    assert res_ok.json()["summary"]["total_institutes"] == 1
    assert res_ok.json()["summary"]["total_revenue_inr"] == 499.0

    res_extend = client.post(
        f"/v1/super-admin/institutes/{inst_id}/extend-trial",
        json={"days": 30},
        headers={"Authorization": f"Bearer {admin_tok}"},
    )
    assert res_extend.status_code == 200
    assert res_extend.json()["days_remaining"] == 90
