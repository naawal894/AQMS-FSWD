from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.entities import City, AQIReading
from app.schemas.schemas import CityAQISummary, AQIReadingResponse
from app.services.waqi_service import WAQIService, get_aqi_category

router = APIRouter(prefix="/aqi", tags=["Air Quality Readings"])

@router.get("/live/{city_id}", response_model=CityAQISummary)
def get_live_city_aqi(city_id: int, db: Session = Depends(get_db)):
    """
    Retrieves live or cached AQI reading for a city using WAQI service.
    """
    city = db.query(City).filter(City.id == city_id).first()
    if not city:
        raise HTTPException(status_code=404, detail="City not found")
    
    summary = WAQIService.fetch_live_or_cached_aqi(db, city)
    return summary

@router.get("/overview", response_model=List[CityAQISummary])
def get_all_cities_overview(db: Session = Depends(get_db)):
    """
    Retrieves current AQI snapshot across all monitored cities.
    """
    cities = db.query(City).all()
    results = []
    for city in cities:
        summary = WAQIService.fetch_live_or_cached_aqi(db, city)
        results.append(summary)
    # Sort descending by AQI (worst to best for smog urgency)
    results.sort(key=lambda x: x["aqi"], reverse=True)
    return results

@router.get("/history/{city_id}", response_model=List[AQIReadingResponse])
def get_city_history(
    city_id: int,
    limit: int = Query(50, ge=1, le=500),
    db: Session = Depends(get_db)
):
    """
    Returns historical observations for trend charts.
    """
    city = db.query(City).filter(City.id == city_id).first()
    if not city:
        raise HTTPException(status_code=404, detail="City not found")

    readings = (
        db.query(AQIReading)
        .filter(AQIReading.city_id == city_id)
        .order_by(AQIReading.observed_at.desc())
        .limit(limit)
        .all()
    )
    return readings

@router.get("/compare")
def compare_cities(
    city_ids: List[int] = Query(..., description="List of city IDs to compare"),
    db: Session = Depends(get_db)
):
    """
    Multi-city side-by-side comparison.
    """
    comparison = []
    for cid in city_ids:
        city = db.query(City).filter(City.id == cid).first()
        if city:
            summary = WAQIService.fetch_live_or_cached_aqi(db, city)
            comparison.append(summary)
    return comparison
