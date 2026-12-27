

from datetime import datetime, timezone
from sqlalchemy import (
    Boolean, CheckConstraint, Column, DateTime, Float, ForeignKey,
    ForeignKeyConstraint, Index, Integer, JSON, String, Text, UniqueConstraint,
)
from app.database import Base

def now():
    return datetime.now(timezone.utc)

class Province(Base):
    __tablename__ = 'provinces'
    id = Column(Integer, primary_key=True)
    name = Column(String(120), nullable=False, unique=True)

class Region(Base):
    __tablename__ = 'regions'
    id = Column(Integer, primary_key=True)
    province_id = Column(Integer, ForeignKey('provinces.id'), nullable=False)
    name = Column(String(120), nullable=False)
    __table_args__ = (
        UniqueConstraint('province_id', 'name'),
        Index('uq_regions_id_province', 'id', 'province_id', unique=True),
    )

class City(Base):
    __tablename__ = 'cities'
    id = Column(Integer, primary_key=True)
    region_id = Column(Integer, ForeignKey('regions.id'), nullable=False)
    name = Column(String(120), nullable=False)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    waqi_station_id = Column(String(120), nullable=True)
    waqi_polled_at = Column(DateTime(timezone=True), nullable=True)
    waqi_poll_status = Column(String(20), nullable=True)
    __table_args__ = (
        UniqueConstraint('region_id', 'name'),
        CheckConstraint('latitude BETWEEN -90 AND 90', name='ck_city_latitude'),
        CheckConstraint('longitude BETWEEN -180 AND 180', name='ck_city_longitude'),
    )

class User(Base):
    __tablename__ = 'users'
    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False)
    email = Column(String(200), unique=True, nullable=False, index=True)
    password_hash = Column(String(300), nullable=False)
    role = Column(String(30), nullable=False, default='citizen')
    province_id = Column(Integer, ForeignKey('provinces.id'), nullable=True)
    region_id = Column(Integer, ForeignKey('regions.id'), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)
    email_verified_at = Column(DateTime(timezone=True), nullable=True)
    email_challenge_hash = Column(String(64), nullable=True)
    email_challenge_at = Column(DateTime(timezone=True), nullable=True)
    password_reset_hash = Column(String(64), nullable=True)
    password_reset_at = Column(DateTime(timezone=True), nullable=True)
    email_attempts = Column(Integer, server_default="0", nullable=False)
    reset_attempts = Column(Integer, server_default="0", nullable=False)
    auth_version = Column(Integer, nullable=False, server_default="0")
    __table_args__ = (
        CheckConstraint(
            "(role IN ('citizen', 'super_admin') AND province_id IS NULL AND region_id IS NULL) "
            "OR (role = 'provincial_admin' AND province_id IS NOT NULL AND region_id IS NULL) "
            "OR (role = 'regional_officer' AND region_id IS NOT NULL)",
            name='ck_user_role_scope',
        ),
        ForeignKeyConstraint(
            ['region_id', 'province_id'], ['regions.id', 'regions.province_id'],
            name='fk_user_region_province',
        ),
    )

class AQIReading(Base):
    __tablename__ = 'aqi_readings'
    id = Column(Integer, primary_key=True)
    city_id = Column(Integer, ForeignKey('cities.id'), nullable=False, index=True)
    recorded_at = Column(DateTime(timezone=True), nullable=False, default=now, index=True)
    fetched_at = Column(DateTime(timezone=True), nullable=True)
    station_id = Column(String(120), nullable=True)
    dominant_pollutant = Column(String(32), nullable=True)
    aqi = Column(Float, nullable=False)
    pm25 = Column(Float, nullable=True)
    pm10 = Column(Float, nullable=True)
    no2 = Column(Float, nullable=True)
    co = Column(Float, nullable=True)
    source = Column(String(30), nullable=False, default='WAQI')
    __table_args__ = (
        Index(
            'uq_aqi_readings_without_station', 'city_id', 'recorded_at', 'source',
            unique=True, postgresql_where=station_id.is_(None), sqlite_where=station_id.is_(None),
        ),
        Index(
            'uq_aqi_readings_with_station', 'city_id', 'station_id', 'recorded_at', 'source',
            unique=True, postgresql_where=station_id.is_not(None), sqlite_where=station_id.is_not(None),
        ),
        CheckConstraint('aqi >= 0', name='ck_reading_aqi_nonnegative'),
    )

class ForecastRun(Base):
    __tablename__ = 'forecast_runs'
    id = Column(Integer, primary_key=True)
    city_id = Column(Integer, ForeignKey('cities.id'), nullable=False, index=True)
    station_id = Column(String(120), nullable=False)
    last_observed_at = Column(DateTime(timezone=True), nullable=False)
    issued_at = Column(DateTime(timezone=True), nullable=False, default=now)
    version = Column(String(120), nullable=False)
    evaluation = Column(JSON, nullable=False)
    __table_args__ = (UniqueConstraint('city_id', 'station_id', 'last_observed_at', 'version'),)


class Forecast(Base):
    __tablename__ = 'forecasts'
    id = Column(Integer, primary_key=True)
    city_id = Column(Integer, ForeignKey('cities.id'), nullable=False)
    forecast_for = Column(DateTime(timezone=True), nullable=False)
    predicted_aqi = Column(Float, nullable=False)
    model_version = Column(String(120), nullable=False, default='ridge-baseline-v1')
    generated_at = Column(DateTime(timezone=True), default=now)
    run_id = Column(Integer, ForeignKey('forecast_runs.id'), nullable=True, index=True)
    __table_args__ = (CheckConstraint('predicted_aqi >= 0', name='ck_forecast_nonnegative'),)

class FavoriteCity(Base):
    __tablename__ = 'favorite_cities'
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    city_id = Column(Integer, ForeignKey('cities.id'), nullable=False)
    __table_args__ = (UniqueConstraint('user_id','city_id'),)

class AlertRule(Base):
    __tablename__ = 'alert_rules'
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey('users.id', ondelete='CASCADE'), nullable=False)
    city_id = Column(Integer, ForeignKey('cities.id'), nullable=False)
    threshold_aqi = Column(Float, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    __table_args__ = (
        CheckConstraint('threshold_aqi BETWEEN 0 AND 500', name='ck_alert_threshold_range'),
    )

class AlertHistory(Base):
    __tablename__ = 'alert_history'
    id = Column(Integer, primary_key=True)
    rule_id = Column(Integer, ForeignKey('alert_rules.id', ondelete='CASCADE'), nullable=False)
    reading_id = Column(Integer, ForeignKey('aqi_readings.id'), nullable=False)
    aqi_value = Column(Float, nullable=False)
    sent_at = Column(DateTime(timezone=True), nullable=True)
    attempted_at = Column(DateTime(timezone=True), nullable=True)
    status = Column(String(40), nullable=False)
    __table_args__ = (UniqueConstraint('rule_id','reading_id'),)

class IncidentReport(Base):
    __tablename__ = 'incident_reports'
    id = Column(Integer, primary_key=True)
    reporter_id = Column(Integer, ForeignKey('users.id'), nullable=False)
    city_id = Column(Integer, ForeignKey('cities.id'), nullable=False)
    description = Column(Text, nullable=False)
    latitude = Column(Float, nullable=True)
    longitude = Column(Float, nullable=True)
    status = Column(String(20), default='pending', nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)
    updated_at = Column(DateTime(timezone=True), nullable=True)
    updated_by = Column(Integer, ForeignKey('users.id'), nullable=True)
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'investigating', 'resolved')", name='ck_incident_status'),
        CheckConstraint('latitude BETWEEN -90 AND 90', name='ck_incident_latitude'),
        CheckConstraint('longitude BETWEEN -180 AND 180', name='ck_incident_longitude'),
        Index('ix_incidents_reporter_id_id', 'reporter_id', 'id'),
        Index('ix_incidents_city_id_id', 'city_id', 'id'),
    )

class ResourceRequest(Base):
    __tablename__ = 'resource_requests'
    id = Column(Integer, primary_key=True)
    officer_id = Column(Integer, ForeignKey('users.id'), nullable=False)
    region_id = Column(Integer, ForeignKey('regions.id'), nullable=False)
    resource_type = Column(String(150), nullable=False)
    quantity = Column(Integer, nullable=False)
    justification = Column(Text, nullable=False)
    status = Column(String(20), default='pending', nullable=False)
    admin_remark = Column(Text, nullable=True)
    reviewed_by = Column(Integer, ForeignKey('users.id'), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=now)
    __table_args__ = (
        CheckConstraint('quantity > 0', name='ck_request_quantity_positive'),
        CheckConstraint("status IN ('pending', 'approved', 'denied')", name='ck_requisition_status'),
        Index('ix_requisitions_region_id_id', 'region_id', 'id'),
    )

class Feedback(Base):
    __tablename__ = 'feedback'
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey('users.id'), nullable=False)
    region_id = Column(Integer, ForeignKey('regions.id'), nullable=False)
    rating = Column(Integer, nullable=False)
    comment = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)
    __table_args__ = (CheckConstraint('rating BETWEEN 1 AND 5', name='ck_feedback_rating_range'),)

class Advisory(Base):
    __tablename__ = 'advisories'
    id = Column(Integer, primary_key=True)
    region_id = Column(Integer, ForeignKey('regions.id'), nullable=False)
    created_by = Column(Integer, ForeignKey('users.id'), nullable=False)
    aqi = Column(Float, nullable=False)
    generator_type = Column(String(30), nullable=False)
    content = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=now)


class AuditEvent(Base):
    __tablename__ = 'audit_events'
    id = Column(Integer, primary_key=True)
    actor_id = Column(Integer, ForeignKey('users.id'), nullable=False)
    action = Column(String(40), nullable=False)
    target_id = Column(Integer, nullable=False)
    change = Column(JSON, nullable=False)
    occurred_at = Column(DateTime(timezone=True), nullable=False, default=now)


class RoleApplication(Base):
    __tablename__ = 'role_applications'
    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey('users.id', ondelete='CASCADE'), nullable=False, index=True)
    requested_role = Column(String(30), nullable=False)
    province_id = Column(Integer, ForeignKey('provinces.id'), nullable=True)
    region_id = Column(Integer, ForeignKey('regions.id'), nullable=True)
    reason = Column(Text, nullable=False)
    status = Column(String(30), nullable=False, default='pending')
    admin_remark = Column(Text, nullable=True)
    reviewed_by = Column(Integer, ForeignKey('users.id'), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=now)
    __table_args__ = (
        CheckConstraint("requested_role IN ('regional_officer', 'provincial_admin')", name='ck_role_app_role'),
        CheckConstraint("status IN ('pending', 'approved', 'denied')", name='ck_role_app_status'),
        CheckConstraint(
            "(requested_role = 'provincial_admin' AND province_id IS NOT NULL AND region_id IS NULL) "
            "OR (requested_role = 'regional_officer' AND region_id IS NOT NULL)",
            name='ck_role_app_scope',
        ),
        ForeignKeyConstraint(
            ['region_id', 'province_id'], ['regions.id', 'regions.province_id'],
            name='fk_role_app_region_province',
        ),
    )
