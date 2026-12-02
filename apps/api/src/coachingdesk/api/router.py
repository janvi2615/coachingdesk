"""Collects the public HTTP routes."""

from fastapi import APIRouter

from coachingdesk.api.routes.academics import router as academics_router
from coachingdesk.api.routes.ai_papers import router as ai_papers_router
from coachingdesk.api.routes.attendance import router as attendance_router
from coachingdesk.api.routes.auth import router as auth_router
from coachingdesk.api.routes.batches import router as batches_router
from coachingdesk.api.routes.enquiries import router as enquiries_router
from coachingdesk.api.routes.fees import public_fees_router
from coachingdesk.api.routes.fees import router as fees_router
from coachingdesk.api.routes.health import router as health_router
from coachingdesk.api.routes.institutes import router as institutes_router
from coachingdesk.api.routes.me import router as me_router
from coachingdesk.api.routes.notices import router as notices_router
from coachingdesk.api.routes.notifications import router as notifications_router
from coachingdesk.api.routes.staff import public_invites_router
from coachingdesk.api.routes.staff import router as staff_router
from coachingdesk.api.routes.staff_payroll import router as staff_payroll_router
from coachingdesk.api.routes.student_portal import router as student_portal_router
from coachingdesk.api.routes.students import router as students_router
from coachingdesk.api.routes.subscriptions import router as subscriptions_router
from coachingdesk.api.routes.subscriptions import webhook_router as webhooks_router
from coachingdesk.api.routes.super_admin import router as super_admin_router
from coachingdesk.api.routes.timetable import router as timetable_router

api_router = APIRouter()
api_router.include_router(health_router)
api_router.include_router(auth_router)
api_router.include_router(me_router)
api_router.include_router(institutes_router)
api_router.include_router(staff_router)
api_router.include_router(staff_payroll_router)
api_router.include_router(public_invites_router)
api_router.include_router(batches_router)
api_router.include_router(students_router)
api_router.include_router(enquiries_router)
api_router.include_router(attendance_router)
api_router.include_router(academics_router)
api_router.include_router(notices_router)
api_router.include_router(notifications_router)
api_router.include_router(fees_router)
api_router.include_router(public_fees_router)
api_router.include_router(ai_papers_router)
api_router.include_router(student_portal_router)
api_router.include_router(subscriptions_router)
api_router.include_router(webhooks_router)
api_router.include_router(super_admin_router)
api_router.include_router(timetable_router)
