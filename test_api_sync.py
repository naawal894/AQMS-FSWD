import sys
import os

sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

from app.db.session import SessionLocal
from app.api.v1 import auth, favorites, alerts, incidents, requisitions, feedback, aqi, forecast, dashboard
from app.schemas.schemas import (
    UserCreate, LoginRequest, UserUpdate,
    FavoriteCreate, AlertRuleCreate, AlertRuleUpdate,
    IncidentCreate, IncidentUpdateStatus,
    RequisitionCreate, RequisitionReview,
    FeedbackCreate
)
from app.models.entities import User, UserRole

def run_tests():
    print("=" * 65)
    print("AQMS BACKEND DIRECT ENDPOINT & DATABASE CRUD VERIFICATION")
    print("=" * 65)
    db = SessionLocal()

    # Fetch pre-seeded test users
    super_admin = db.query(User).filter(User.role == UserRole.SUPER_ADMIN.value).first()
    officer = db.query(User).filter(User.role == UserRole.REGIONAL_OFFICER.value).first()
    citizen = db.query(User).filter(User.email == "citizen@aqms.pk").first()

    assert super_admin and officer and citizen, "Test users missing"
    print("✓ Pre-seeded users verified: Super Admin, Regional Officer, Citizen.")

    # C-01: Register user
    new_user_in = UserCreate(email=f"verify.{os.getpid()}@aqms.pk", full_name="Verification User", password="Password@123")
    new_user = auth.register(new_user_in, db)
    assert new_user.id is not None
    print(f"✓ C-01 Create User (Register): Created user ID {new_user.id}")

    # Login check
    login_res = auth.login(LoginRequest(email=new_user.email, password="Password@123"), db)
    assert "access_token" in login_res
    print("✓ Auth Login: JWT generated successfully")

    # C-02: Read own profile
    profile = auth.get_current_user_profile(new_user)
    assert profile.email == new_user.email
    print(f"✓ C-02 Read User: Profile retrieved for {profile.full_name}")

    # C-03: Update own profile
    updated_profile = auth.update_current_user_profile(UserUpdate(full_name="Verified Name 2.0"), db, new_user)
    assert updated_profile.full_name == "Verified Name 2.0"
    print("✓ C-03 Update User: Profile updated successfully")

    # C-04: Create Favorite
    fav = favorites.add_favorite(FavoriteCreate(city_id=2), db, new_user)
    assert fav.id is not None
    print(f"✓ C-04 Create Favorite: Added City ID 2 to favorites (Fav ID {fav.id})")

    # C-05: Read Favorites
    my_favs = favorites.get_user_favorites(db, new_user)
    assert len(my_favs) >= 1
    print(f"✓ C-05 Read Favorites: Found {len(my_favs)} favorite cities for user")

    # C-06: Delete Favorite
    favorites.remove_favorite(fav.id, db, new_user)
    print("✓ C-06 Delete Favorite: Favorite deleted successfully")

    # C-07: Create Alert Rule
    rule = alerts.create_alert_rule(AlertRuleCreate(city_id=1, threshold_aqi=175), db, new_user)
    assert rule.id is not None
    print(f"✓ C-07 Create Alert Rule: Rule ID {rule.id} created with threshold {rule.threshold_aqi}")

    # C-08: Update Alert Rule
    updated_rule = alerts.update_alert_rule(rule.id, AlertRuleUpdate(threshold_aqi=210), db, new_user)
    assert updated_rule.threshold_aqi == 210
    print("✓ C-08 Update Alert Rule: Threshold updated to 210")

    # C-09: Delete Alert Rule
    alerts.delete_alert_rule(rule.id, db, new_user)
    print("✓ C-09 Delete Alert Rule: Alert rule deleted successfully")

    # C-10: Create Incident
    inc = incidents.report_incident(IncidentCreate(
        city_id=1,
        title="Industrial emission spike",
        description="Visible smog plumes near industrial estate sector 4."
    ), db, citizen)
    assert inc.id is not None
    print(f"✓ C-10 Create Incident: Reported incident ID {inc.id} with status '{inc.status}'")

    # C-11: Read Incidents
    inc_list = incidents.list_incidents(None, None, db, officer)
    assert len(inc_list) >= 1
    print(f"✓ C-11 Read Incidents: Regional officer retrieved {len(inc_list)} incidents")

    # C-12: Update Incident Status
    updated_inc = incidents.update_incident_status(inc.id, IncidentUpdateStatus(status="Under Investigation", officer_notes="Inspection team dispatched"), db, officer)
    assert updated_inc.status == "Under Investigation"
    print(f"✓ C-12 Update Incident: Status progressed to '{updated_inc.status}'")

    # C-13: Create Requisition
    req = requisitions.submit_requisition(RequisitionCreate(
        region_id=1,
        resource_type="anti_smog_spray_trucks",
        quantity=2,
        justification="Smog mitigation on high emission arteries."
    ), db, officer)
    assert req.id is not None
    print(f"✓ C-13 Create Requisition: Officer submitted requisition ID {req.id}")

    # C-14: Update Requisition (Super Admin Review)
    reviewed_req = requisitions.review_requisition(req.id, RequisitionReview(status="Approved", admin_remarks="Approved by Super Admin"), db, super_admin)
    assert reviewed_req.status == "Approved"
    print(f"✓ C-14 Update Requisition: Super Admin approved requisition ID {req.id}")

    # C-15: Create Feedback
    fb = feedback.submit_feedback(FeedbackCreate(region_id=1, rating=5, comment="Excellent coordination"), db, citizen)
    assert fb.id is not None
    print(f"✓ C-15 Create Feedback: Submitted rating {fb.rating}/5 (Feedback ID {fb.id})")

    # WAQI Live/Cached Check
    live_aqi = aqi.get_live_city_aqi(1, db)
    print(f"✓ WAQI Live/Cached Service: City {live_aqi['city_name']} AQI={live_aqi['aqi']} ({live_aqi['category']})")

    # Forecasting Intelligence Check
    fc = forecast.get_city_forecast(1, 48, db)
    print(f"✓ AI/ML Forecasting Service: {fc['city_name']} 48-Hour Forecast points={len(fc['forecast_points'])}, Model={fc['model_version']}")

    # Dashboard Statistics Check
    stats = dashboard.get_system_stats(db)
    print(f"✓ Dashboard Statistics: Total Cities={stats.total_cities}, Users={stats.total_users}, Incidents Active={stats.active_incidents}, National Avg AQI={stats.average_national_aqi}")

    print("=" * 65)
    print("ALL 15 CRUD OPERATIONS & CORE SERVICES PASSED 100%!")
    print("=" * 65)
    db.close()

if __name__ == "__main__":
    run_tests()
