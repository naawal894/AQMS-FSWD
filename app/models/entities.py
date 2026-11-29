import enum
from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, ForeignKey, Text, UniqueConstraint, Enum
from sqlalchemy.orm import relationship
from app.db.session import Base

class UserRole(str, enum.Enum):
    CITIZEN = "citizen"
    REGIONAL_OFFICER = "regional_officer"
    PROVINCIAL_ADMIN = "provincial_admin"
    SUPER_ADMIN = "super_admin"

class IncidentStatus(str, enum.Enum):
    PENDING = "Pending"
    UNDER_INVESTIGATION = "Under Investigation"
    RESOLVED = "Resolved"
    DISMISSED = "Dismissed"

class RequisitionStatus(str, enum.Enum):
    PENDING = "Pending"
    APPROVED = "Approved"
    DENIED = "Denied"

class Province(Base):
    __tablename__ = "provinces"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), unique=True, nullable=False)
    code = Column(String(20), unique=True, nullable=False)

    regions = relationship("Region", back_populates="province", cascade="all, delete-orphan")
    users = relationship("User", back_populates="province")

class Region(Base):
    __tablename__ = "regions"

    id = Column(Integer, primary_key=True, index=True)
    province_id = Column(Integer, ForeignKey("provinces.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(100), nullable=False)
    code = Column(String(20), nullable=False)

    province = relationship("Province", back_populates="regions")
    cities = relationship("City", back_populates="region", cascade="all, delete-orphan")
    users = relationship("User", back_populates="region")
    requisitions = relationship("Requisition", back_populates="region")
    feedbacks = relationship("Feedback", back_populates="region")

class City(Base):
    __tablename__ = "cities"

    id = Column(Integer, primary_key=True, index=True)
    province_id = Column(Integer, ForeignKey("provinces.id", ondelete="SET NULL"), nullable=True)
    region_id = Column(Integer, ForeignKey("regions.id", ondelete="SET NULL"), nullable=True)
    name = Column(String(100), nullable=False, index=True)
    station_id = Column(String(100), nullable=True) # WAQI city/station slug
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)

    region = relationship("Region", back_populates="cities")
    readings = relationship("AQIReading", back_populates="city", cascade="all, delete-orphan")
    forecasts = relationship("Forecast", back_populates="city", cascade="all, delete-orphan")
    favorites = relationship("Favorite", back_populates="city", cascade="all, delete-orphan")
    alert_rules = relationship("AlertRule", back_populates="city", cascade="all, delete-orphan")
    incidents = relationship("Incident", back_populates="city")

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(150), unique=True, index=True, nullable=False)
    full_name = Column(String(150), nullable=False)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(30), default=UserRole.CITIZEN.value, nullable=False)
    province_id = Column(Integer, ForeignKey("provinces.id", ondelete="SET NULL"), nullable=True)
    region_id = Column(Integer, ForeignKey("regions.id", ondelete="SET NULL"), nullable=True)
    is_active = Column(Boolean, default=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    province = relationship("Province", back_populates="users")
    region = relationship("Region", back_populates="users")
    favorites = relationship("Favorite", back_populates="user", cascade="all, delete-orphan")
    alert_rules = relationship("AlertRule", back_populates="user", cascade="all, delete-orphan")
    reported_incidents = relationship("Incident", foreign_keys="Incident.reporter_id", back_populates="reporter")
    requisitions = relationship("Requisition", foreign_keys="Requisition.officer_id", back_populates="officer")
    feedbacks = relationship("Feedback", back_populates="user")

class AQIReading(Base):
    __tablename__ = "aqi_readings"

    id = Column(Integer, primary_key=True, index=True)
    city_id = Column(Integer, ForeignKey("cities.id", ondelete="CASCADE"), nullable=False)
    aqi = Column(Integer, nullable=False)
    pm25 = Column(Float, nullable=True)
    pm10 = Column(Float, nullable=True)
    o3 = Column(Float, nullable=True)
    no2 = Column(Float, nullable=True)
    so2 = Column(Float, nullable=True)
    co = Column(Float, nullable=True)
    temperature = Column(Float, nullable=True)
    humidity = Column(Float, nullable=True)
    source = Column(String(50), default="WAQI")
    is_cached = Column(Boolean, default=False)
    observed_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), index=True)

    city = relationship("City", back_populates="readings")

class Forecast(Base):
    __tablename__ = "forecasts"

    id = Column(Integer, primary_key=True, index=True)
    city_id = Column(Integer, ForeignKey("cities.id", ondelete="CASCADE"), nullable=False)
    target_time = Column(DateTime, nullable=False)
    predicted_aqi = Column(Integer, nullable=False)
    confidence_lower = Column(Integer, nullable=True)
    confidence_upper = Column(Integer, nullable=True)
    model_version = Column(String(50), default="scikit-learn-ridge-v1")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    city = relationship("City", back_populates="forecasts")

class Favorite(Base):
    __tablename__ = "favorites"
    __table_args__ = (UniqueConstraint("user_id", "city_id", name="uq_user_city_favorite"),)

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    city_id = Column(Integer, ForeignKey("cities.id", ondelete="CASCADE"), nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    user = relationship("User", back_populates="favorites")
    city = relationship("City", back_populates="favorites")

class AlertRule(Base):
    __tablename__ = "alert_rules"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    city_id = Column(Integer, ForeignKey("cities.id", ondelete="CASCADE"), nullable=False)
    threshold_aqi = Column(Integer, nullable=False) # e.g. 150 (Unhealthy)
    is_active = Column(Boolean, default=True)
    notification_channel = Column(String(30), default="email")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    user = relationship("User", back_populates="alert_rules")
    city = relationship("City", back_populates="alert_rules")
    logs = relationship("AlertLog", back_populates="rule", cascade="all, delete-orphan")

class AlertLog(Base):
    __tablename__ = "alert_logs"

    id = Column(Integer, primary_key=True, index=True)
    rule_id = Column(Integer, ForeignKey("alert_rules.id", ondelete="CASCADE"), nullable=False)
    observed_aqi = Column(Integer, nullable=False)
    message = Column(Text, nullable=False)
    status = Column(String(20), default="SENT")
    sent_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    rule = relationship("AlertRule", back_populates="logs")

class Incident(Base):
    __tablename__ = "incidents"

    id = Column(Integer, primary_key=True, index=True)
    reporter_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    city_id = Column(Integer, ForeignKey("cities.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(200), nullable=False)
    description = Column(Text, nullable=False)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    incident_type = Column(String(50), default="smoke")
    status = Column(String(30), default=IncidentStatus.PENDING.value)
    officer_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    officer_notes = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    reporter = relationship("User", foreign_keys=[reporter_id], back_populates="reported_incidents")
    officer = relationship("User", foreign_keys=[officer_id])
    city = relationship("City", back_populates="incidents")

class Requisition(Base):
    __tablename__ = "requisitions"

    id = Column(Integer, primary_key=True, index=True)
    officer_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    region_id = Column(Integer, ForeignKey("regions.id", ondelete="CASCADE"), nullable=False)
    resource_type = Column(String(100), nullable=False)
    quantity = Column(Integer, nullable=False)
    justification = Column(Text, nullable=False)
    status = Column(String(30), default=RequisitionStatus.PENDING.value)
    admin_remarks = Column(Text, nullable=True)
    reviewed_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    officer = relationship("User", foreign_keys=[officer_id], back_populates="requisitions")
    reviewer = relationship("User", foreign_keys=[reviewed_by])
    region = relationship("Region", back_populates="requisitions")

class Feedback(Base):
    __tablename__ = "feedback"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    region_id = Column(Integer, ForeignKey("regions.id", ondelete="CASCADE"), nullable=False)
    rating = Column(Integer, nullable=False) # 1 - 5
    comment = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    user = relationship("User", back_populates="feedbacks")
    region = relationship("Region", back_populates="feedbacks")
