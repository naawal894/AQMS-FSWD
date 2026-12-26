import pytest
from pydantic import ValidationError

from app.api_alerts import RuleInput
from app.api_auth import Credentials, EmailChallenge, ProfileUpdate, Registration
from app.api_workflows import FeedbackCreate, IncidentCreate, RequisitionCreate, RoleAssignment


@pytest.mark.parametrize("email", [
    "user@localhost", "a@-bad.com", "a@example..org", "a@foo.123", "Me <user@example.com>",
    "no spaces@example.com", "a..b@example.org", "a@x.c"
])
def test_invalid_email(email):
    with pytest.raises(ValidationError):
        Credentials(email=email, password="example")


@pytest.mark.parametrize("model,values", [
    (ProfileUpdate, dict(name="...")),
    (ProfileUpdate, dict(name="Ali42")),
    (Registration, dict(name="Ali", email="ali@example.org", password=" " * 12)),
    (EmailChallenge, dict(code="!" * 32)),
    (IncidentCreate, dict(city_id=True, description="Smoke", latitude=20, longitude=30)),
    (IncidentCreate, dict(city_id=1, description="...", latitude=20, longitude=30)),
    (IncidentCreate, dict(city_id=1, description="Smoke", latitude=False, longitude=30)),
    (RuleInput, dict(city_id=1, threshold_aqi=True)),
    (RuleInput, dict(city_id=1, threshold_aqi=50, is_active="false")),
    (FeedbackCreate, dict(region_id=1, rating=True)),
    (FeedbackCreate, dict(region_id=1, rating=3, comment="bad\x00value")),
    (RequisitionCreate, dict(resource_type="Masks", quantity=1.1, justification="Smoke")),
    (RoleAssignment, dict(role="regional_officer", region_id=2**31)),
])
def test_invalid_fields(model, values):
    with pytest.raises(ValidationError):
        model(**values)


def test_valid_international_name_and_subdomain():
    user = Registration(name="  علی O’Neil-Smith ", email="ali+qa@dept.example.edu.pk", password=" a long phrase ")
    assert user.name == "علی O’Neil-Smith"
    assert user.password == " a long phrase "
    assert FeedbackCreate(region_id=1, rating=5, comment="  ").comment == ""
