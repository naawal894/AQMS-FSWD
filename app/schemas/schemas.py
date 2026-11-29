from datetime import datetime
from typing import Optional, List, Dict, Any
from pydantic import BaseModel, Field

# ----------------- AUTH & USER SCHEMAS -----------------
class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    user_id: int
    email: str
    full_name: str

class TokenPayload(BaseModel):
    sub: Optional[str] = None
    role: Optional[str] = None
    exp: Optional[int] = None

class LoginRequest(BaseModel):
    email: str
    password: str

class UserCreate(BaseModel):
    email: str
    full_name: str
    password: str = Field(..., min_length=6)
    role: Optional[str] = "citizen"
    province_id: Optional[int] = None
    region_id: Optional[int] = None

class UserUpdate(BaseModel):
    full_name: Optional[str] = None
    email: Optional[str] = None
    password: Optional[str] = None
    province_id: Optional[int] = None
    region_id: Optional[int] = None

class UserResponse(BaseModel):
    id: int
    email: str
    full_name: str
    role: str
    province_id: Optional[int] = None
    region_id: Optional[int] = None
    is_active: bool
    created_at: datetime

    class Config:
        from_attributes = True

# ----------------- LOCATION SCHEMAS -----------------
class ProvinceResponse(BaseModel):
    id: int
    name: str
    code: str

    class Config:
        from_attributes = True

class RegionResponse(BaseModel):
    id: int
    province_id: int
    name: str
    code: str

    class Config:
        from_attributes = True

class CityBase(BaseModel):
    name: str
    station_id: Optional[str] = None
    latitude: float
    longitude: float

class CityCreate(CityBase):
    province_id: Optional[int] = None
    region_id: Optional[int] = None

class CityResponse(CityBase):
    id: int
    province_id: Optional[int] = None
    region_id: Optional[int] = None

    class Config:
        from_attributes = True

# ----------------- AQI & FORECAST SCHEMAS -----------------
class AQIReadingResponse(BaseModel):
    id: int
    city_id: int
    aqi: int
    pm25: Optional[float] = None
    pm10: Optional[float] = None
    o3: Optional[float] = None
    no2: Optional[float] = None
    so2: Optional[float] = None
    co: Optional[float] = None
    temperature: Optional[float] = None
    humidity: Optional[float] = None
    source: str
    is_cached: bool
    observed_at: datetime

    class Config:
        from_attributes = True

class CityAQISummary(BaseModel):
    city_id: int
    city_name: str
    latitude: float
    longitude: float
    aqi: int
    category: str
    dominant_pollutant: str
    pm25: Optional[float]
    pm10: Optional[float]
    temperature: Optional[float]
    humidity: Optional[float]
    observed_at: datetime
    is_cached: bool
    health_recommendation: str

class ForecastPoint(BaseModel):
    target_time: datetime
    predicted_aqi: int
    category: str
    confidence_lower: int
    confidence_upper: int

class ForecastResponse(BaseModel):
    city_id: int
    city_name: str
    model_version: str
    evaluation_metrics: Dict[str, float]
    generated_at: datetime
    forecast_points: List[ForecastPoint]
    is_estimated: bool = True

# ----------------- FAVORITE SCHEMAS -----------------
class FavoriteCreate(BaseModel):
    city_id: int

class FavoriteResponse(BaseModel):
    id: int
    user_id: int
    city_id: int
    city: CityResponse
    created_at: datetime

    class Config:
        from_attributes = True

# ----------------- ALERT RULE SCHEMAS -----------------
class AlertRuleCreate(BaseModel):
    city_id: int
    threshold_aqi: int = Field(..., ge=1, le=500)
    notification_channel: Optional[str] = "email"

class AlertRuleUpdate(BaseModel):
    threshold_aqi: Optional[int] = Field(None, ge=1, le=500)
    is_active: Optional[bool] = None
    notification_channel: Optional[str] = None

class AlertRuleResponse(BaseModel):
    id: int
    user_id: int
    city_id: int
    threshold_aqi: int
    is_active: bool
    notification_channel: str
    city_name: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True

class AlertLogResponse(BaseModel):
    id: int
    rule_id: int
    observed_aqi: int
    message: str
    status: str
    sent_at: datetime

    class Config:
        from_attributes = True

# ----------------- INCIDENT SCHEMAS -----------------
class IncidentCreate(BaseModel):
    city_id: int
    title: str = Field(..., min_length=3, max_length=200)
    description: str = Field(..., min_length=10)
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    incident_type: Optional[str] = "smoke"

class IncidentUpdateStatus(BaseModel):
    status: str = Field(..., description="Pending, Under Investigation, Resolved, Dismissed")
    officer_notes: Optional[str] = None

class IncidentResponse(BaseModel):
    id: int
    reporter_id: Optional[int] = None
    city_id: int
    city_name: Optional[str] = None
    title: str
    description: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    incident_type: str
    status: str
    officer_id: Optional[int] = None
    officer_notes: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

# ----------------- REQUISITION SCHEMAS -----------------
class RequisitionCreate(BaseModel):
    region_id: int
    resource_type: str = Field(..., min_length=3, max_length=100)
    quantity: int = Field(..., gt=0)
    justification: str = Field(..., min_length=10)

class RequisitionReview(BaseModel):
    status: str = Field(..., description="Approved or Denied")
    admin_remarks: str = Field(..., min_length=3)

class RequisitionResponse(BaseModel):
    id: int
    officer_id: int
    officer_name: Optional[str] = None
    region_id: int
    region_name: Optional[str] = None
    resource_type: str
    quantity: int
    justification: str
    status: str
    admin_remarks: Optional[str] = None
    reviewed_by: Optional[int] = None
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True

# ----------------- FEEDBACK SCHEMAS -----------------
class FeedbackCreate(BaseModel):
    region_id: int
    rating: int = Field(..., ge=1, le=5)
    comment: Optional[str] = None

class FeedbackResponse(BaseModel):
    id: int
    user_id: int
    region_id: int
    rating: int
    comment: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True

# ----------------- DASHBOARD SCHEMAS -----------------
class SystemStatsResponse(BaseModel):
    total_cities: int
    total_users: int
    active_incidents: int
    resolved_incidents: int
    pending_requisitions: int
    average_national_aqi: float
    worst_city: Optional[str] = None
    worst_aqi: Optional[int] = None
    best_city: Optional[str] = None
    best_aqi: Optional[int] = None
