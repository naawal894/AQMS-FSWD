from typing import Annotated

from fastapi import HTTPException, Query
from pydantic import StringConstraints

from app.geography_scope import region_scope
from app.models import User

PageSize = Annotated[int, Query(ge=1, le=100)]
BeforeID = Annotated[int | None, Query(gt=0, le=2_147_483_647, description="Return items with IDs below this cursor.")]
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]


def regional_access(user: User):
    try:
        return region_scope(user)
    except PermissionError:
        raise HTTPException(403, "This account has no geographic scope") from None
