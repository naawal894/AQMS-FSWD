from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from app.input_validation import BodyId, RecordId
from app.api_auth import CurrentUser, Database, require_role
from app.api_monitoring import scoped_city
from app.models import AlertHistory, AlertRule

router = APIRouter(prefix="/alerts", tags=["Alerts"])


class RuleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    city_id: BodyId
    threshold_aqi: float = Field(strict=True, ge=0, le=500, allow_inf_nan=False)
    is_active: bool = Field(default=True, strict=True)


class RuleView(RuleInput):
    model_config = ConfigDict(from_attributes=True)
    id: int


class AlertView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    rule_id: int
    aqi_value: float
    sent_at: datetime | None
    attempted_at: datetime | None
    status: str


def owned_rule(db: Database, user: CurrentUser, rule_id: RecordId) -> AlertRule:
    require_role(user, "citizen")
    rule = db.scalar(select(AlertRule).where(AlertRule.id == rule_id, AlertRule.user_id == user.id))
    if rule is None:
        raise HTTPException(404, "Alert rule not found")
    return rule


@router.get("/rules", response_model=list[RuleView])
def list_rules(db: Database, user: CurrentUser):
    require_role(user, "citizen")
    return db.scalars(select(AlertRule).where(AlertRule.user_id == user.id).order_by(AlertRule.id)).all()


@router.post("/rules", response_model=RuleView, status_code=201)
def create_rule(data: RuleInput, db: Database, user: CurrentUser):
    require_role(user, "citizen")
    scoped_city(db, user, data.city_id)
    rule = AlertRule(**data.model_dump(), user_id=user.id)
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return rule


@router.patch("/rules/{rule_id}", response_model=RuleView)
def update_rule(rule_id: RecordId, data: RuleInput, db: Database, user: CurrentUser):
    rule = owned_rule(db, user, rule_id)
    scoped_city(db, user, data.city_id)
    rule.city_id, rule.threshold_aqi, rule.is_active = data.city_id, data.threshold_aqi, data.is_active
    db.commit()
    db.refresh(rule)
    return rule


@router.delete("/rules/{rule_id}", status_code=204)
def delete_rule(rule_id: RecordId, db: Database, user: CurrentUser):
    db.delete(owned_rule(db, user, rule_id))
    db.commit()


@router.get("/history", response_model=list[AlertView])
def alert_history(db: Database, user: CurrentUser, limit: Annotated[int, Query(ge=1, le=100)] = 50):
    require_role(user, "citizen")
    return db.scalars(
        select(AlertHistory).join(AlertRule, AlertRule.id == AlertHistory.rule_id)
        .where(AlertRule.user_id == user.id).order_by(AlertHistory.id.desc()).limit(limit)
    ).all()
