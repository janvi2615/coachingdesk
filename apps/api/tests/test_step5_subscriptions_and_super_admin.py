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

    pending_sub = InstituteSubscription(
        id=uuid4(),
        institute_id=inst_id,
        plan_code="pro_monthly",
        status="pending_verification",
        trial_started_at=now - timedelta(days=61),
        trial_ends_at=now - timedelta(days=1),
        current_period_ends_at=None,
        manual_lock=False,
        razorpay_customer_id="",
        razorpay_subscription_id="",
        last_payment_id="432198765432",
        notes="",
        created_at=now,
        updated_at=now,
    )
    snap_pending = compute_subscription_state(pending_sub, now=now)
    assert snap_pending.status == "pending_verification"
    assert snap_pending.is_blocked is True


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


def test_production_billing_rejects_unconfigured_or_unverified_payments(monkeypatch) -> None:  # noqa: ANN001
    owner_id = uuid4()
    inst_id = uuid4()
    now = datetime.now(UTC)

    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
        platform_upi_id="platform@upi",
        subscription_monthly_price_inr=499,
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    app.dependency_overrides[get_db_session] = _override_db

    async def _fake_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        return SimpleNamespace(
            institute_id=institute_id,
            institute_name="Apex Academy",
            institute_slug="apex-academy",
            role="owner",
        )

    async def _fake_upi_proof(session, **kwargs):  # noqa: ANN001, ANN202
        return SubscriptionSnapshot(
            institute_id=kwargs["institute_id"],
            plan_code=kwargs["plan_code"],
            status="pending_verification",
            trial_started_at=now - timedelta(days=65),
            trial_ends_at=now - timedelta(days=5),
            current_period_ends_at=None,
            manual_lock=False,
            days_remaining=0,
            is_blocked=True,
            last_payment_id=kwargs["utr_number"],
        )

    async def _fake_list_payments(session, institute_id):  # noqa: ANN001, ANN202
        return []

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_membership)
    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.submit_upi_payment_proof",
        _fake_upi_proof,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.list_institute_subscription_payments",
        _fake_list_payments,
    )

    client = TestClient(app)
    owner_tok = _issue_token(owner_id, "owner@apex.in")
    headers = {"Authorization": f"Bearer {owner_tok}", "X-Institute-Id": str(inst_id)}

    # Webhook must reject when secret is not configured
    wh_res = client.post("/v1/webhooks/razorpay", content=b"{}")
    assert wh_res.status_code == 503

    # Razorpay checkout must fail cleanly when keys are not configured
    rzp_res = client.post(
        "/v1/subscription/checkout",
        json={"plan_code": "pro_monthly", "provider": "razorpay"},
        headers=headers,
    )
    assert rzp_res.status_code == 503

    # verify-payment must reject provider="upi"
    bad_verify = client.post(
        "/v1/subscription/verify-payment",
        json={
            "plan_code": "pro_monthly",
            "provider": "upi",
            "order_id": "ord_1",
            "payment_id": "432198765432",
            "razorpay_signature": "a" * 32,
        },
        headers=headers,
    )
    assert bad_verify.status_code == 422

    # UPI proof submission keeps status as pending_verification (is_blocked=True)
    upi_res = client.post(
        "/v1/subscription/upi-proof",
        json={
            "plan_code": "pro_monthly",
            "order_id": "upi_cd_123",
            "utr_number": "432198765432",
            "note": "Paid via GPay",
        },
        headers=headers,
    )
    assert upi_res.status_code == 200
    assert upi_res.json()["status"] == "pending_verification"
    assert upi_res.json()["is_blocked"] is True


def test_razorpay_hmac_verification_and_super_admin_upi_approval(monkeypatch) -> None:  # noqa: ANN001
    owner_id = uuid4()
    admin_id = uuid4()
    inst_id = uuid4()
    now = datetime.now(UTC)

    settings = Settings(
        _env_file=None,
        supabase_url=TEST_SUPABASE_URL,
        supabase_jwt_secret=TEST_SECRET,
        razorpay_key_id="rzp_test_key_123",
        razorpay_key_secret="rzp_test_secret_abc",
        super_admin_emails="founder@coachingdesk.in",
    )
    app = create_app(settings)

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    app.dependency_overrides[get_db_session] = _override_db

    async def _fake_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        return SimpleNamespace(
            institute_id=institute_id,
            institute_name="Apex Academy",
            institute_slug="apex-academy",
            role="owner",
        )

    async def _fake_get_order(session, *, institute_id, order_id):  # noqa: ANN001, ANN202
        return SimpleNamespace(
            institute_id=institute_id,
            order_id=order_id,
            provider="razorpay",
            plan_code="pro_monthly",
        )

    async def _fake_activate(session, **kwargs):  # noqa: ANN001, ANN202
        return SubscriptionSnapshot(
            institute_id=kwargs["institute_id"],
            plan_code=kwargs["plan_code"],
            status="active",
            trial_started_at=now - timedelta(days=65),
            trial_ends_at=now - timedelta(days=5),
            current_period_ends_at=now + timedelta(days=30),
            manual_lock=False,
            days_remaining=30,
            is_blocked=False,
            last_payment_id=kwargs["payment_id"],
        )

    async def _fake_list_payments(session, institute_id):  # noqa: ANN001, ANN202
        return []

    async def _fake_approve_upi(session, **kwargs):  # noqa: ANN001, ANN202
        return SubscriptionSnapshot(
            institute_id=kwargs["institute_id"],
            plan_code="pro_monthly",
            status="active",
            trial_started_at=now - timedelta(days=65),
            trial_ends_at=now - timedelta(days=5),
            current_period_ends_at=now + timedelta(days=30),
            manual_lock=False,
            days_remaining=30,
            is_blocked=False,
            last_payment_id="432198765432",
        )

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_membership)
    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.get_subscription_payment_order",
        _fake_get_order,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.activate_subscription_from_payment",
        _fake_activate,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.list_institute_subscription_payments",
        _fake_list_payments,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.super_admin.approve_upi_payment_by_super_admin",
        _fake_approve_upi,
    )

    client = TestClient(app)
    owner_tok = _issue_token(owner_id, "owner@apex.in")
    headers = {"Authorization": f"Bearer {owner_tok}", "X-Institute-Id": str(inst_id)}

    # Invalid HMAC signature must be rejected
    bad_sig = client.post(
        "/v1/subscription/verify-payment",
        json={
            "plan_code": "pro_monthly",
            "provider": "razorpay",
            "order_id": "order_real_123",
            "payment_id": "pay_real_456",
            "razorpay_signature": "0" * 64,
        },
        headers=headers,
    )
    assert bad_sig.status_code == 400

    # Valid HMAC-SHA256 signature unlocks the institute
    valid_sig = hmac.new(
        b"rzp_test_secret_abc",
        b"order_real_123|pay_real_456",
        hashlib.sha256,
    ).hexdigest()
    ok_sig = client.post(
        "/v1/subscription/verify-payment",
        json={
            "plan_code": "pro_monthly",
            "provider": "razorpay",
            "order_id": "order_real_123",
            "payment_id": "pay_real_456",
            "razorpay_signature": valid_sig,
        },
        headers=headers,
    )
    assert ok_sig.status_code == 200
    assert ok_sig.json()["status"] == "active"
    assert ok_sig.json()["is_blocked"] is False

    # Super-Admin approves UPI payment
    admin_tok = _issue_token(admin_id, "founder@coachingdesk.in")
    approve_res = client.post(
        f"/v1/super-admin/institutes/{inst_id}/approve-upi",
        json={},
        headers={"Authorization": f"Bearer {admin_tok}"},
    )
    assert approve_res.status_code == 200
    assert approve_res.json()["status"] == "active"
    assert approve_res.json()["is_blocked"] is False


def test_platform_upi_id_and_env_pricing_no_hardcoded_fallback(monkeypatch) -> None:  # noqa: ANN001
    assert Settings.model_fields["platform_upi_id"].default == ""
    monkeypatch.delenv("PLATFORM_UPI_ID", raising=False)
    default_settings = Settings(_env_file=None)
    assert default_settings.platform_upi_id == ""

    owner_id = uuid4()
    inst_id = uuid4()
    now = datetime.now(UTC)

    async def _fake_membership(session, *, user_id, institute_id):  # noqa: ANN001, ANN202
        return SimpleNamespace(
            institute_id=institute_id,
            institute_name="Apex Academy",
            institute_slug="apex-academy",
            role="owner",
        )

    async def _fake_get_sub(session, institute_id):  # noqa: ANN001, ANN202
        return SubscriptionSnapshot(
            institute_id=institute_id,
            plan_code="trial_60d",
            status="expired",
            trial_started_at=now - timedelta(days=65),
            trial_ends_at=now - timedelta(days=5),
            current_period_ends_at=None,
            manual_lock=False,
            days_remaining=0,
            is_blocked=True,
            last_payment_id="",
        )

    async def _fake_list_payments(session, institute_id):  # noqa: ANN001, ANN202
        return []

    async def _fake_create_order(session, **kwargs):  # noqa: ANN001, ANN202
        return SubscriptionPaymentRecord(
            id=uuid4(),
            institute_id=kwargs["institute_id"],
            institute_name="Apex Academy",
            provider=kwargs["provider"],
            order_id=kwargs["order_id"],
            payment_id="",
            amount_inr=float(kwargs["amount_inr"]),
            currency="INR",
            status="created",
            plan_code=kwargs["plan_code"],
            created_at=now,
        )

    monkeypatch.setattr("coachingdesk.api.deps.get_active_membership", _fake_membership)
    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.get_or_create_institute_subscription",
        _fake_get_sub,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.list_institute_subscription_payments",
        _fake_list_payments,
    )
    monkeypatch.setattr(
        "coachingdesk.api.routes.subscriptions.create_subscription_payment_order",
        _fake_create_order,
    )

    owner_tok = _issue_token(owner_id, "owner@apex.in")
    headers = {"Authorization": f"Bearer {owner_tok}", "X-Institute-Id": str(inst_id)}

    # 1. Empty PLATFORM_UPI_ID must return empty string and reject UPI checkout with 503
    unconfigured_app = create_app(
        Settings(
            _env_file=None,
            supabase_url=TEST_SUPABASE_URL,
            supabase_jwt_secret=TEST_SECRET,
            subscription_monthly_price_inr=500,
        )
    )

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    unconfigured_app.dependency_overrides[get_db_session] = _override_db
    unconfigured_client = TestClient(unconfigured_app)

    status_res = unconfigured_client.get("/v1/subscription", headers=headers)
    assert status_res.status_code == 200
    assert status_res.json()["platform_upi_id"] == ""
    assert status_res.json()["monthly_price_inr"] == 500

    checkout_empty = unconfigured_client.post(
        "/v1/subscription/checkout",
        json={"plan_code": "pro_monthly", "provider": "upi"},
        headers=headers,
    )
    assert checkout_empty.status_code == 503

    # 2. Configured PLATFORM_UPI_ID must return exact value and dynamic UPI QR link
    configured_app = create_app(
        Settings(
            _env_file=None,
            supabase_url=TEST_SUPABASE_URL,
            supabase_jwt_secret=TEST_SECRET,
            platform_upi_id="merchant@okaxis",
            subscription_monthly_price_inr=500,
            subscription_yearly_price_inr=5000,
        )
    )
    configured_app.dependency_overrides[get_db_session] = _override_db
    configured_client = TestClient(configured_app)

    status_ok = configured_client.get("/v1/subscription", headers=headers)
    assert status_ok.status_code == 200
    assert status_ok.json()["platform_upi_id"] == "merchant@okaxis"
    assert status_ok.json()["monthly_price_inr"] == 500
    assert status_ok.json()["yearly_price_inr"] == 5000

    checkout_ok = configured_client.post(
        "/v1/subscription/checkout",
        json={"plan_code": "pro_monthly", "provider": "upi"},
        headers=headers,
    )
    assert checkout_ok.status_code == 200
    body = checkout_ok.json()
    assert body["upi_id"] == "merchant@okaxis"
    assert body["amount_inr"] == 500
    assert body["upi_link"].startswith("upi://pay?pa=merchant@okaxis&pn=CoachingDesk&am=500.00&cu=INR")


def test_student_and_teacher_blocked_with_institute_subscription_expired(monkeypatch) -> None:  # noqa: ANN001
    inst_id = uuid4()
    student_id = uuid4()
    teacher_id = uuid4()
    owner_id = uuid4()
    now = datetime.now(UTC)

    expired_snap = SubscriptionSnapshot(
        institute_id=inst_id,
        plan_code="trial_60d",
        status="expired",
        trial_started_at=now - timedelta(days=65),
        trial_ends_at=now - timedelta(days=5),
        current_period_ends_at=None,
        manual_lock=False,
        days_remaining=0,
        is_blocked=True,
        last_payment_id="",
    )

    async def _fake_get_sub(session, institute_id):  # noqa: ANN001, ANN202
        return expired_snap

    async def _fake_auth_student(session, *, phone_raw, pin):  # noqa: ANN001, ANN202
        return SimpleNamespace(
            id=student_id,
            user_id=None,
            institute_id=inst_id,
            full_name="Aarav Sharma",
            phone_e164="+919876543210",
        )

    async def _fake_auth_staff(session, *, phone_raw, pin):  # noqa: ANN001, ANN202
        return SimpleNamespace(
            user_id=teacher_id,
            full_name="Neha Teacher",
            email="neha@apex.in",
            phone_e164="+919811112222",
        )

    async def _fake_staff_blocked(session, *, user_id):  # noqa: ANN001, ANN202
        return True

    async def _fake_student_blocked(session, *, user_id, user_phone=None, institute_id=None):  # noqa: ANN001, ANN202
        return True

    async def _fake_accept_invites(session, **kwargs):  # noqa: ANN001, ANN202
        return None

    async def _fake_list_memberships(session, user_id):  # noqa: ANN001, ANN202
        role = "owner" if user_id == owner_id else "faculty"
        return [
            SimpleNamespace(
                institute_id=inst_id,
                institute_name="Apex Academy",
                institute_slug="apex-academy",
                role=role,
            )
        ]

    monkeypatch.setattr("coachingdesk.api.routes.auth.authenticate_student_by_pin", _fake_auth_student)
    monkeypatch.setattr("coachingdesk.api.routes.auth.authenticate_staff_by_pin", _fake_auth_staff)
    monkeypatch.setattr("coachingdesk.api.routes.auth.get_or_create_institute_subscription", _fake_get_sub)
    monkeypatch.setattr("coachingdesk.api.routes.auth.is_staff_portal_blocked", _fake_staff_blocked)
    monkeypatch.setattr("coachingdesk.api.routes.student_portal.is_student_portal_blocked", _fake_student_blocked)
    monkeypatch.setattr("coachingdesk.api.routes.me.accept_pending_staff_invites", _fake_accept_invites)
    monkeypatch.setattr("coachingdesk.api.routes.me.list_user_memberships", _fake_list_memberships)
    monkeypatch.setattr("coachingdesk.api.routes.me.get_or_create_institute_subscription", _fake_get_sub)

    app = create_app(
        Settings(
            _env_file=None,
            supabase_url=TEST_SUPABASE_URL,
            supabase_jwt_secret=TEST_SECRET,
        )
    )

    async def _override_db():  # noqa: ANN202
        yield _StubSession()

    app.dependency_overrides[get_db_session] = _override_db
    client = TestClient(app)

    # 1. Student login blocked
    stu_login = client.post(
        "/v1/auth/student-login",
        json={"phone": "+919876543210", "pin": "1234"},
    )
    assert stu_login.status_code == 403
    assert stu_login.json()["error"]["code"] == "INSTITUTE_SUBSCRIPTION_EXPIRED"

    # 2. Teacher PIN login blocked
    staff_login = client.post(
        "/v1/auth/staff-pin-login",
        json={"phone": "+919811112222", "pin": "1234"},
    )
    assert staff_login.status_code == 403
    assert staff_login.json()["error"]["code"] == "INSTITUTE_SUBSCRIPTION_EXPIRED"

    # 3. Student overview blocked with INSTITUTE_SUBSCRIPTION_EXPIRED
    student_tok = jwt.encode(
        {
            "sub": str(student_id),
            "aud": "authenticated",
            "iss": f"{TEST_SUPABASE_URL}/auth/v1",
            "role": "student",
            "student_id": str(student_id),
            "institute_id": str(inst_id),
            "phone": "+919876543210",
            "exp": int((datetime.now(UTC) + timedelta(minutes=15)).timestamp()),
        },
        TEST_SECRET,
        algorithm="HS256",
    )
    stu_overview = client.get(
        "/v1/student/overview",
        headers={"Authorization": f"Bearer {student_tok}"},
    )
    assert stu_overview.status_code == 403
    assert stu_overview.json()["error"]["code"] == "INSTITUTE_SUBSCRIPTION_EXPIRED"

    # 4. Teacher /v1/me blocked, Owner /v1/me still allowed to pay
    teacher_tok = _issue_token(teacher_id, "neha@apex.in")
    teacher_me = client.get("/v1/me", headers={"Authorization": f"Bearer {teacher_tok}"})
    assert teacher_me.status_code == 403
    assert teacher_me.json()["error"]["code"] == "INSTITUTE_SUBSCRIPTION_EXPIRED"

    owner_tok = _issue_token(owner_id, "owner@apex.in")
    owner_me = client.get("/v1/me", headers={"Authorization": f"Bearer {owner_tok}"})
    assert owner_me.status_code == 200
