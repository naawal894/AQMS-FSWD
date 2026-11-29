from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.entities import City
from app.schemas.schemas import ForecastResponse
from app.services.forecast_service import ForecastService

router = APIRouter(prefix="/forecast", tags=["AQI Forecasting"])

@router.get("/{city_id}", response_model=ForecastResponse)
def get_city_forecast(
    city_id: int,
    horizon_hours: int = Query(48, ge=6, le=72),
    db: Session = Depends(get_db)
):
    """
    Warda's Module:
    Produces a 24-48 hour estimated AQI forecast based on scikit-learn Ridge regression baseline.
    """
    city = db.query(City).filter(City.id == city_id).first()
    if not city:
        raise HTTPException(status_code=404, detail="City not found")

    forecast = ForecastService.generate_city_forecast(db, city, horizon_hours=horizon_hours)
    return forecast
