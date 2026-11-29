from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.db.session import get_db
from app.models.entities import Favorite, City, User
from app.schemas.schemas import FavoriteCreate, FavoriteResponse
from app.api.deps import get_current_user

router = APIRouter(prefix="/favorites", tags=["Citizen Favorites"])

@router.post("", response_model=FavoriteResponse, status_code=status.HTTP_201_CREATED)
def add_favorite(
    fav_in: FavoriteCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-04: Add favorite city
    """
    city = db.query(City).filter(City.id == fav_in.city_id).first()
    if not city:
        raise HTTPException(status_code=404, detail="City not found")

    existing = (
        db.query(Favorite)
        .filter(Favorite.user_id == current_user.id, Favorite.city_id == fav_in.city_id)
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail="City is already in your favorites")

    new_fav = Favorite(user_id=current_user.id, city_id=fav_in.city_id)
    db.add(new_fav)
    db.commit()
    db.refresh(new_fav)
    return new_fav

@router.get("", response_model=List[FavoriteResponse])
def get_user_favorites(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-05: List my favorite cities
    """
    favorites = (
        db.query(Favorite)
        .filter(Favorite.user_id == current_user.id)
        .order_by(Favorite.created_at.desc())
        .all()
    )
    return favorites

@router.delete("/{favorite_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_favorite(
    favorite_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user)
):
    """
    CRUD C-06: Delete favorite city
    """
    favorite = (
        db.query(Favorite)
        .filter(Favorite.id == favorite_id, Favorite.user_id == current_user.id)
        .first()
    )
    if not favorite:
        raise HTTPException(status_code=404, detail="Favorite not found or unauthorized")

    db.delete(favorite)
    db.commit()
    return None
