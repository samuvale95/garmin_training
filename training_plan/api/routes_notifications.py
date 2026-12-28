"""Web Push subscriptions: thin adapters over `notifications.py`. The preferences stay in
`/settings.notifications`; sending on schedule is the cron command's job."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse

from .. import notifications, webpush
from . import schemas
from .auth import current_user_id

router = APIRouter()


def _failure(status: int, category: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content=schemas.ErrorResponse(category=category, message=message).model_dump())


def _unavailable() -> JSONResponse:
    return _failure(503, "dependency_unavailable", "Le notifiche non sono disponibili su questo server.")


@router.get("/notifications/push", response_model=schemas.PushConfigOut)
async def get_push(user_id: str = Depends(current_user_id)) -> schemas.PushConfigOut:
    return schemas.PushConfigOut(**await run_in_threadpool(notifications.config, user_id))


@router.post("/notifications/push/subscriptions", response_model=schemas.PushDeviceOut)
async def subscribe(
    payload: schemas.PushSubscriptionIn, user_id: str = Depends(current_user_id)
) -> schemas.PushDeviceOut | JSONResponse:
    try:
        device = await run_in_threadpool(
            notifications.subscribe, user_id, payload.endpoint, payload.keys.p256dh, payload.keys.auth, payload.label
        )
    except notifications.Unavailable:
        return _unavailable()
    except notifications.SubscriptionTaken:
        return _failure(409, "validation_failed", "Questo dispositivo è collegato a un altro account.")
    except webpush.InvalidSubscription as exc:
        return _failure(422, "validation_failed", str(exc))
    return schemas.PushDeviceOut(**device)


@router.delete("/notifications/push/subscriptions/{device_id}", response_model=schemas.PushRemovedOut)
async def unsubscribe(device_id: UUID, user_id: str = Depends(current_user_id)) -> schemas.PushRemovedOut:
    return schemas.PushRemovedOut(removed=await run_in_threadpool(notifications.unsubscribe, user_id, device_id))


@router.post("/notifications/push/test", response_model=schemas.PushTestOut)
async def send_test(
    payload: schemas.PushTestIn, user_id: str = Depends(current_user_id)
) -> schemas.PushTestOut | JSONResponse:
    try:
        result = await run_in_threadpool(notifications.send_test, user_id, payload.device_id)
    except notifications.Unavailable:
        return _unavailable()
    except notifications.TooSoon:
        return _failure(429, "rate_limited", "Hai appena inviato una prova. Riprova tra poco.")
    return schemas.PushTestOut(**result)
