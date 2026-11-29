from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.entities import Feedback, Region, User
from app.schemas.schemas import FeedbackCreate, FeedbackResponse
from app.api.deps import get_current_user

router = APIRouter(prefix="/feedback", tags=["Public Feedback"])

@router.post("", response_model=FeedbackResponse, status_code=status.HTTP_201_CREATED)
def submit_feedback(
    fb_in: FeedbackCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-15: Submit response rating and feedback
    """
    region = db.query(Region).filter(Region.id == fb_in.region_id).first()
    if not region:
        raise HTTPException(status_code=404, detail="Region not found")

    new_fb = Feedback(
        user_id=current_user.id,
        region_id=fb_in.region_id,
        rating=fb_in.rating,
        comment=fb_in.comment
    )
    db.add(new_fb)
    db.commit()
    db.refresh(new_fb)
    return new_fb

@router.get("", response_model=List[FeedbackResponse])
def get_feedback_list(
    region_id: Optional[int] = None,
    db: Session = Depends(get_db)
):
    """
    List municipal response feedback entries
    """
    query = db.query(Feedback)
    if region_id:
        query = query.filter(Feedback.region_id == region_id)
    return query.order_by(Feedback.created_at.desc()).limit(100).all()
