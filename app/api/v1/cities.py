from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.entities import City, Province, Region, UserRole, User
from app.schemas.schemas import CityResponse, CityCreate, ProvinceResponse, RegionResponse
from app.api.deps import require_roles

router = APIRouter(tags=["Locations & Cities"])

@router.get("/provinces", response_model=List[ProvinceResponse])
def get_provinces(db: Session = Depends(get_db)):
    return db.query(Province).all()

@router.get("/regions", response_model=List[RegionResponse])
def get_regions(province_id: Optional[int] = None, db: Session = Depends(get_db)):
    query = db.query(Region)
    if province_id:
        query = query.filter(Region.province_id == province_id)
    return query.all()

@router.get("/cities", response_model=List[CityResponse])
def get_cities(
    province_id: Optional[int] = None,
    region_id: Optional[int] = None,
    db: Session = Depends(get_db)
):
    query = db.query(City)
    if province_id:
        query = query.filter(City.province_id == province_id)
    if region_id:
        query = query.filter(City.region_id == region_id)
    return query.all()

@router.get("/cities/{city_id}", response_model=CityResponse)
def get_city(city_id: int, db: Session = Depends(get_db)):
    city = db.query(City).filter(City.id == city_id).first()
    if not city:
        raise HTTPException(status_code=404, detail="City not found")
    return city

@router.post("/cities", response_model=CityResponse, status_code=status.HTTP_201_CREATED)
def create_city(
    city_in: CityCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles([UserRole.SUPER_ADMIN.value, UserRole.PROVINCIAL_ADMIN.value]))
):
    city = City(
        name=city_in.name,
        province_id=city_in.province_id,
        region_id=city_in.region_id,
        station_id=city_in.station_id,
        latitude=city_in.latitude,
        longitude=city_in.longitude
    )
    db.add(city)
    db.commit()
    db.refresh(city)
    return city
