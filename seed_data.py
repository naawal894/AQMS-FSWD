import os
import random
from datetime import datetime, timezone, timedelta
from app.db.session import engine, SessionLocal, Base
from app.core.security import hash_password
from app.models.entities import (
    Province,
    Region,
    City,
    User,
    UserRole,
    AQIReading,
    Incident,
    IncidentStatus,
    Requisition,
    RequisitionStatus,
    Favorite,
    AlertRule,
    AlertLog,
    Feedback
)

def seed_database():
    print("Starting database seeding...")
    # Create all tables if not already present
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()

    try:
        # Check if already seeded
        if db.query(Province).count() > 0:
            print("Database already contains data. Skipping re-seed.")
            return

        print("1. Seeding Provinces...")
        punjab = Province(name="Punjab", code="PUN")
        sindh = Province(name="Sindh", code="SND")
        kpk = Province(name="Khyber Pakhtunkhwa", code="KPK")
        ict = Province(name="Islamabad Capital Territory", code="ICT")
        db.add_all([punjab, sindh, kpk, ict])
        db.commit()

        print("2. Seeding Regions...")
        reg_lhr = Region(province_id=punjab.id, name="Lahore District", code="LHR-DIST")
        reg_rwp = Region(province_id=punjab.id, name="Rawalpindi District", code="RWP-DIST")
        reg_fsd = Region(province_id=punjab.id, name="Faisalabad District", code="FSD-DIST")
        reg_guj = Region(province_id=punjab.id, name="Gujranwala District", code="GUJ-DIST")
        reg_mul = Region(province_id=punjab.id, name="Multan District", code="MUL-DIST")
        reg_isb = Region(province_id=ict.id, name="Islamabad Metropolitan", code="ISB-METRO")
        db.add_all([reg_lhr, reg_rwp, reg_fsd, reg_guj, reg_mul, reg_isb])
        db.commit()

        print("3. Seeding Monitored Cities...")
        city_lhr = City(name="Lahore", province_id=punjab.id, region_id=reg_lhr.id, latitude=31.5204, longitude=74.3587, station_id="lahore")
        city_rwp = City(name="Rawalpindi", province_id=punjab.id, region_id=reg_rwp.id, latitude=33.5651, longitude=73.0169, station_id="rawalpindi")
        city_isb = City(name="Islamabad", province_id=ict.id, region_id=reg_isb.id, latitude=33.6844, longitude=73.0479, station_id="islamabad")
        city_fsd = City(name="Faisalabad", province_id=punjab.id, region_id=reg_fsd.id, latitude=31.4504, longitude=73.1350, station_id="faisalabad")
        city_guj = City(name="Gujranwala", province_id=punjab.id, region_id=reg_guj.id, latitude=32.1877, longitude=74.1945, station_id="gujranwala")
        city_mul = City(name="Multan", province_id=punjab.id, region_id=reg_mul.id, latitude=30.1575, longitude=71.5249, station_id="multan")
        db.add_all([city_lhr, city_rwp, city_isb, city_fsd, city_guj, city_mul])
        db.commit()

        print("4. Seeding Test Users for All 4 Roles...")
        # 1. Super Admin
        super_admin = User(
            email="superadmin@aqms.pk",
            full_name="National Director Hafiz",
            password_hash=hash_password("Admin@123"),
            role=UserRole.SUPER_ADMIN.value,
            is_active=True
        )
        # 2. Provincial Admin
        prov_admin = User(
            email="punjab.admin@aqms.pk",
            full_name="Punjab EPA Secretary",
            password_hash=hash_password("Punjab@123"),
            role=UserRole.PROVINCIAL_ADMIN.value,
            province_id=punjab.id,
            is_active=True
        )
        # 3. Regional Officer
        reg_officer = User(
            email="lahore.officer@aqms.pk",
            full_name="Lahore Environment Officer",
            password_hash=hash_password("Officer@123"),
            role=UserRole.REGIONAL_OFFICER.value,
            province_id=punjab.id,
            region_id=reg_lhr.id,
            is_active=True
        )
        # 4. Citizen
        citizen = User(
            email="citizen@aqms.pk",
            full_name="Concerned Citizen Ali",
            password_hash=hash_password("Citizen@123"),
            role=UserRole.CITIZEN.value,
            is_active=True
        )
        # 5. Team Members (Warda, Samra, Nawal)
        member_warda = User(
            email="warda@aqms.pk",
            full_name="Warda Aslam (242441)",
            password_hash=hash_password("Warda@123"),
            role=UserRole.SUPER_ADMIN.value,
            is_active=True
        )
        member_samra = User(
            email="samra@aqms.pk",
            full_name="Samra Kalwar (241942)",
            password_hash=hash_password("Samra@123"),
            role=UserRole.PROVINCIAL_ADMIN.value,
            province_id=punjab.id,
            is_active=True
        )
        member_nawal = User(
            email="nawal@aqms.pk",
            full_name="Nawal Fateh (242211)",
            password_hash=hash_password("Nawal@123"),
            role=UserRole.CITIZEN.value,
            is_active=True
        )
        db.add_all([super_admin, prov_admin, reg_officer, citizen, member_warda, member_samra, member_nawal])
        db.commit()

        print("5. Seeding Historical AQI Readings (30 Days of Hourly Observations)...")
        now = datetime.now(timezone.utc)
        cities = [city_lhr, city_fsd, city_guj, city_rwp, city_isb, city_mul]
        city_bases = {
            city_lhr.id: 260,
            city_fsd.id: 215,
            city_guj.id: 225,
            city_rwp.id: 130,
            city_isb.id: 85,
            city_mul.id: 195
        }

        readings_to_add = []
        for city in cities:
            base_aqi = city_bases[city.id]
            # 30 days * 4 reading points per day = 120 historical readings per city
            for step in range(120, 0, -1):
                obs_time = now - timedelta(hours=step * 6)
                hour = obs_time.hour
                # Diurnal variation: smog peaks at 6-9am and 9-11pm
                diurnal = 35 if (6 <= hour <= 9 or 21 <= hour <= 23) else -20
                jitter = random.randint(-15, 15)
                aqi = int(max(35, min(480, base_aqi + diurnal + jitter)))

                readings_to_add.append(AQIReading(
                    city_id=city.id,
                    aqi=aqi,
                    pm25=round(aqi * 0.48, 1),
                    pm10=round(aqi * 0.78, 1),
                    o3=round(random.uniform(20.0, 45.0), 1),
                    no2=round(random.uniform(35.0, 60.0), 1),
                    so2=round(random.uniform(12.0, 28.0), 1),
                    co=round(random.uniform(6.0, 14.0), 1),
                    temperature=round(random.uniform(17.0, 25.0), 1),
                    humidity=round(random.uniform(55.0, 85.0), 1),
                    source="HISTORICAL_ARCHIVE",
                    is_cached=True,
                    observed_at=obs_time
                ))

        db.bulk_save_objects(readings_to_add)
        db.commit()

        print("6. Seeding Incidents...")
        inc1 = Incident(
            reporter_id=citizen.id,
            city_id=city_lhr.id,
            title="Dense smoke from brick kiln near Ring Road",
            description="Continuous thick black smoke emerging from non-zigzag brick kilns observed since 7 AM.",
            latitude=31.5400,
            longitude=74.3800,
            incident_type="industrial_emission",
            status=IncidentStatus.PENDING.value
        )
        inc2 = Incident(
            reporter_id=citizen.id,
            city_id=city_fsd.id,
            title="Agricultural stubble burning along canal road",
            description="Farming residue open burning causing heavy smoke and zero visibility across the highway.",
            latitude=31.4700,
            longitude=73.1500,
            incident_type="crop_burning",
            status=IncidentStatus.UNDER_INVESTIGATION.value,
            officer_id=reg_officer.id,
            officer_notes="Field squad dispatched to extinguish and issue fine."
        )
        inc3 = Incident(
            reporter_id=citizen.id,
            city_id=city_guj.id,
            title="Factory emissions without electrostatic precipitator",
            description="Steel mill releasing unfiltered exhaust during nighttime hours.",
            latitude=32.1900,
            longitude=74.2000,
            incident_type="industrial_emission",
            status=IncidentStatus.RESOLVED.value,
            officer_id=reg_officer.id,
            officer_notes="Factory sealed under Punjab Environmental Protection Act."
        )
        db.add_all([inc1, inc2, inc3])
        db.commit()

        print("7. Seeding Administrative Requisitions...")
        req1 = Requisition(
            officer_id=reg_officer.id,
            region_id=reg_lhr.id,
            resource_type="anti_smog_water_cannons",
            quantity=4,
            justification="Required for artificial misting on high-traffic corridors along Mall Road and Gulberg during smog spike.",
            status=RequisitionStatus.PENDING.value
        )
        req2 = Requisition(
            officer_id=reg_officer.id,
            region_id=reg_fsd.id,
            resource_type="n95_protective_masks",
            quantity=15000,
            justification="Immediate distribution to school children and traffic wardens in Faisalabad.",
            status=RequisitionStatus.APPROVED.value,
            admin_remarks="Approved by Super Admin. Dispatched from provincial relief warehouse.",
            reviewed_by=super_admin.id
        )
        db.add_all([req1, req2])
        db.commit()

        print("8. Seeding Citizen Favorites & Alert Rules...")
        fav1 = Favorite(user_id=citizen.id, city_id=city_lhr.id)
        fav2 = Favorite(user_id=citizen.id, city_id=city_isb.id)
        rule1 = AlertRule(user_id=citizen.id, city_id=city_lhr.id, threshold_aqi=150, notification_channel="email", is_active=True)
        db.add_all([fav1, fav2, rule1])
        db.commit()

        log1 = AlertLog(rule_id=rule1.id, observed_aqi=245, message="Warning: Lahore AQI has reached 245 (Unhealthy). Wear masks.", status="SENT")
        fb1 = Feedback(user_id=citizen.id, region_id=reg_lhr.id, rating=4, comment="Quick response by local EPA team on Ring Road smoke report.")
        db.add_all([log1, fb1])
        db.commit()

        print("Database seeded successfully with all entities, realistic history, test users, and CRUD records!")
    finally:
        db.close()

if __name__ == "__main__":
    seed_database()
