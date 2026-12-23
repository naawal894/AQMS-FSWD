from sqlalchemy import and_, select, true
from sqlalchemy.orm import Session
from app.models import User, City, Region


def region_scope(user: User):
    """Return the region restriction for a query that includes Region."""
    if not user.is_active:
        raise PermissionError("Inactive account")
    if user.role in {"citizen", "super_admin"}:
        return true()
    if user.role == "provincial_admin":
        if user.province_id is None:
            raise PermissionError("Province not assigned")
        return Region.province_id == user.province_id
    if user.role == "regional_officer":
        if user.region_id is None:
            raise PermissionError("Region not assigned")
        restriction = Region.id == user.region_id
        if user.province_id is not None:
            restriction = and_(restriction, Region.province_id == user.province_id)
        return restriction
    raise PermissionError("Invalid role")


def accessible_city_query(user: User):
    return select(City).join(Region, City.region_id == Region.id).where(region_scope(user))


def get_accessible_cities(db: Session, user_id):

    user = db.get(User, user_id)

    if user is None:
        raise ValueError("User not found")

    cities = db.scalars(accessible_city_query(user).order_by(City.name, City.id)).all()

    return [
        {
            "id": city.id,
            "name": city.name,
            "region_id": city.region_id,
            "latitude": city.latitude,
            "longitude": city.longitude
        }
        for city in cities
    ]
