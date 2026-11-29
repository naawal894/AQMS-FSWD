from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.entities import AlertRule, AlertLog, City, User
from app.schemas.schemas import AlertRuleCreate, AlertRuleUpdate, AlertRuleResponse, AlertLogResponse
from app.api.deps import get_current_user

router = APIRouter(prefix="/alerts", tags=["AQI Alert Rules"])

@router.post("/rules", response_model=AlertRuleResponse, status_code=status.HTTP_201_CREATED)
def create_alert_rule(
    rule_in: AlertRuleCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-07: Set AQI warning threshold
    """
    city = db.query(City).filter(City.id == rule_in.city_id).first()
    if not city:
        raise HTTPException(status_code=404, detail="City not found")

    new_rule = AlertRule(
        user_id=current_user.id,
        city_id=rule_in.city_id,
        threshold_aqi=rule_in.threshold_aqi,
        notification_channel=rule_in.notification_channel or "email",
        is_active=True
    )
    db.add(new_rule)
    db.commit()
    db.refresh(new_rule)
    
    resp = AlertRuleResponse(
        id=new_rule.id,
        user_id=new_rule.user_id,
        city_id=new_rule.city_id,
        threshold_aqi=new_rule.threshold_aqi,
        is_active=new_rule.is_active,
        notification_channel=new_rule.notification_channel,
        city_name=city.name,
        created_at=new_rule.created_at
    )
    return resp

@router.get("/rules", response_model=List[AlertRuleResponse])
def get_alert_rules(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    List user alert rules
    """
    rules = db.query(AlertRule).filter(AlertRule.user_id == current_user.id).all()
    results = []
    for r in rules:
        results.append(AlertRuleResponse(
            id=r.id,
            user_id=r.user_id,
            city_id=r.city_id,
            threshold_aqi=r.threshold_aqi,
            is_active=r.is_active,
            notification_channel=r.notification_channel,
            city_name=r.city.name if r.city else "Unknown",
            created_at=r.created_at
        ))
    return results

@router.put("/rules/{rule_id}", response_model=AlertRuleResponse)
def update_alert_rule(
    rule_id: int,
    rule_update: AlertRuleUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-08: Change threshold / enable rule
    """
    rule = (
        db.query(AlertRule)
        .filter(AlertRule.id == rule_id, AlertRule.user_id == current_user.id)
        .first()
    )
    if not rule:
        raise HTTPException(status_code=404, detail="Alert rule not found or unauthorized")

    if rule_update.threshold_aqi is not None:
        rule.threshold_aqi = rule_update.threshold_aqi
    if rule_update.is_active is not None:
        rule.is_active = rule_update.is_active
    if rule_update.notification_channel is not None:
        rule.notification_channel = rule_update.notification_channel

    db.commit()
    db.refresh(rule)
    return AlertRuleResponse(
        id=rule.id,
        user_id=rule.user_id,
        city_id=rule.city_id,
        threshold_aqi=rule.threshold_aqi,
        is_active=rule.is_active,
        notification_channel=rule.notification_channel,
        city_name=rule.city.name if rule.city else "Unknown",
        created_at=rule.created_at
    )

@router.delete("/rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_alert_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-09: Delete alert rule
    """
    rule = (
        db.query(AlertRule)
        .filter(AlertRule.id == rule_id, AlertRule.user_id == current_user.id)
        .first()
    )
    if not rule:
        raise HTTPException(status_code=404, detail="Alert rule not found or unauthorized")

    db.delete(rule)
    db.commit()
    return None

@router.get("/logs", response_model=List[AlertLogResponse])
def get_user_alert_logs(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    List logs of triggered alert warnings for the user.
    """
    logs = (
        db.query(AlertLog)
        .join(AlertRule)
        .filter(AlertRule.user_id == current_user.id)
        .order_by(AlertLog.sent_at.desc())
        .limit(50)
        .all()
    )
    return logs
