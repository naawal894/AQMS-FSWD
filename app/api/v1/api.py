from fastapi import APIRouter
from app.api.v1 import (
    auth,
    users,
    cities,
    aqi,
    forecast,
    favorites,
    alerts,
    incidents,
    requisitions,
    feedback,
    dashboard
)

api_router = APIRouter()

api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(cities.router)
api_router.include_router(aqi.router)
api_router.include_router(forecast.router)
api_router.include_router(favorites.router)
api_router.include_router(alerts.router)
api_router.include_router(incidents.router)
api_router.include_router(requisitions.router)
api_router.include_router(feedback.router)
api_router.include_router(dashboard.router)
