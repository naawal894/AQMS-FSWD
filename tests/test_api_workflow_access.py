from datetime import datetime, timezone

from sqlalchemy.orm import Session

from api_access_fixtures import api, register_and_login, set_role

def test_incident_and_requisition_role_boundaries(api):
    client, engine = api
    _, citizen = register_and_login(client, "reporter@example.com")
    regional_id, regional = register_and_login(client, "regional@example.com")
    wrong_id, wrong = register_and_login(client, "unrelated@example.com")
    provincial_id, provincial = register_and_login(client, "provincial@example.com")
    admin_id, admin = register_and_login(client, "admin@example.com")
    set_role(engine, regional_id, "regional_officer", region=1)
    set_role(engine, wrong_id, "regional_officer", region=2)
    set_role(engine, provincial_id, "provincial_admin", province=1)
    set_role(engine, admin_id, "super_admin")

    incident = client.post("/api/v1/incidents", headers=citizen, json={
        "city_id": 1, "description": "Smoke observed near the test site",
        "latitude": 31.5, "longitude": 74.3,
    })
    assert incident.status_code == 201, incident.text
    path = f"/api/v1/incidents/{incident.json()['id']}/status"
    detail = path.removesuffix("/status")
    assert client.get(detail, headers=citizen).status_code == 200
    assert client.get(detail, headers=regional).status_code == 200
    assert client.get(detail, headers=wrong).status_code == 404
    assert client.get(detail, headers=provincial).status_code == 200
    assert client.patch(path, headers=wrong, json={"status": "investigating"}).status_code == 404
    assert client.patch(path, headers=provincial, json={"status": "investigating"}).status_code == 403
    assert client.patch(path, headers=regional, json={"status": "resolved"}).status_code == 409
    assert client.patch(path, headers=regional, json={"status": "investigating"}).status_code == 200
    assert client.get("/api/v1/incidents", headers=citizen).json()[0]["status"] == "investigating"

    requisition = client.post("/api/v1/requisitions", headers=regional, json={
        "resource_type": "Inspection team", "quantity": 1,
        "justification": "Investigate the reported smoke",
    })
    assert requisition.status_code == 201, requisition.text
    path = f"/api/v1/requisitions/{requisition.json()['id']}/decision"
    detail = path.removesuffix("/decision")
    decision = {"status": "approved", "reason": "Inspection authorized for test workflow"}
    assert client.get("/api/v1/requisitions", headers=wrong).json() == []
    assert len(client.get("/api/v1/requisitions", headers=provincial).json()) == 1
    assert client.get(detail, headers=wrong).status_code == 404
    assert client.get(detail, headers=provincial).status_code == 200
    assert client.get(detail, headers=citizen).status_code == 403
    assert client.patch(path, headers=regional, json=decision).status_code == 403
    assert client.patch(path, headers=citizen, json=decision).status_code == 403
    # Out-of-scope provincial admin cannot decide
    other_prov_id, other_prov = register_and_login(client, "other-prov@example.com")
    set_role(engine, other_prov_id, "provincial_admin", province=2)
    assert client.patch(path, headers=other_prov, json=decision).status_code == 404
    # In-scope provincial admin can approve
    result = client.patch(path, headers=provincial, json=decision)
    assert result.status_code == 200, result.text
    assert result.json()["reviewed_by"] == provincial_id
    assert client.patch(path, headers=provincial, json=decision).status_code == 409
    assert client.patch(path, headers=admin, json=decision).status_code == 409
    assert client.get("/api/v1/requisitions?status=pending", headers=admin).json() == []
    assert client.get("/api/v1/requisitions?status=approved", headers=admin).json()[0]["id"] == requisition.json()["id"]
    # Super admin can also decide a pending requisition
    req2 = client.post("/api/v1/requisitions", headers=regional, json={
        "resource_type": "Air purifier", "quantity": 2,
        "justification": "Emergency school deployment",
    })
    assert req2.status_code == 201, req2.text
    res2 = client.patch(f"/api/v1/requisitions/{req2.json()['id']}/decision", headers=admin, json=decision)
    assert res2.status_code == 200 and res2.json()["reviewed_by"] == admin_id


def test_advisory_alerts_feedback_and_admin_role_contracts(api, monkeypatch):
    from datetime import datetime, timezone
    from app.aqi_provider_data import HAWANAMA_SOURCE
    from app.models import AQIReading

    client, engine = api
    _, citizen = register_and_login(client, "citizen-flow@example.com")
    officer_id, officer = register_and_login(client, "officer-flow@example.com")
    other_officer_id, other_officer = register_and_login(client, "other-officer@example.com")
    admin_id, admin = register_and_login(client, "super-flow@example.com")
    candidate_id, _ = register_and_login(client, "candidate@example.com")

    set_role(engine, officer_id, "regional_officer", province=1, region=1)
    set_role(engine, other_officer_id, "regional_officer", province=1, region=2)
    set_role(engine, admin_id, "super_admin")

    # Dynamic advisory threshold config & generation
    monkeypatch.setenv("AQMS_ADVISORY_MIN_AQI", "220")
    assert client.get("/api/v1/advisories/config", headers=citizen).status_code == 403
    cfg = client.get("/api/v1/advisories/config", headers=officer)
    assert cfg.status_code == 200 and cfg.json()["min_aqi"] == 220.0

    with Session(engine) as db:
        db.add(AQIReading(
            city_id=1, aqi=180, source=HAWANAMA_SOURCE,
            recorded_at=datetime.now(timezone.utc),
        ))
        db.commit()

    below = client.post("/api/v1/advisories/generate", headers=officer, json={"city_id": 1})
    assert below.status_code == 409 and "220" in below.json()["detail"]
    assert client.post("/api/v1/advisories/generate", headers=other_officer, json={"city_id": 1}).status_code == 404

    with Session(engine) as db:
        db.add(AQIReading(
            city_id=1, aqi=220, source=HAWANAMA_SOURCE,
            recorded_at=datetime.now(timezone.utc),
        ))
        db.commit()

    draft = client.post("/api/v1/advisories/generate", headers=officer, json={"city_id": 1})
    assert draft.status_code == 201, draft.text
    assert draft.json()["aqi"] == 220 and draft.json()["review_required"] is True
    assert "PAQI Hawanama" in draft.json()["checklist"][0]

    # Alert rules owner-scoped CRUD
    created_rule = client.post("/api/v1/alerts/rules", headers=citizen, json={
        "city_id": 1, "threshold_aqi": 150, "is_active": True,
    })
    assert created_rule.status_code == 201
    rule_id = created_rule.json()["id"]
    patched_rule = client.patch(f"/api/v1/alerts/rules/{rule_id}", headers=citizen, json={
        "city_id": 1, "threshold_aqi": 175, "is_active": False,
    })
    assert patched_rule.status_code == 200 and patched_rule.json()["threshold_aqi"] == 175
    assert client.get("/api/v1/alerts/history", headers=citizen).json() == []
    assert client.delete(f"/api/v1/alerts/rules/{rule_id}", headers=citizen).status_code == 204
    assert client.get("/api/v1/alerts/rules", headers=citizen).json() == []

    # Citizen feedback & privacy-preserving Super Admin summary
    assert client.post("/api/v1/feedback", headers=citizen, json={"region_id": 1, "rating": 6}).status_code == 422
    assert client.post("/api/v1/feedback", headers=citizen, json={"region_id": 1, "rating": 4, "comment": "Good"}).status_code == 201
    assert client.get("/api/v1/feedback/summary", headers=citizen).status_code == 403
    fb_summary = client.get("/api/v1/feedback/summary", headers=admin)
    assert fb_summary.status_code == 200
    assert fb_summary.json() == [{"region_id": 1, "count": 1, "average_rating": 4.0}]

    # Super Admin role assignment & protection of existing super_admin
    assert client.patch(f"/api/v1/admin/users/{admin_id}/role", headers=admin, json={"role": "citizen"}).status_code == 403
    assigned = client.patch(f"/api/v1/admin/users/{candidate_id}/role", headers=admin, json={
        "role": "regional_officer", "region_id": 2, "province_id": None,
    })
    assert assigned.status_code == 200
    assert assigned.json()["role"] == "regional_officer" and assigned.json()["province_id"] == 1


def test_role_application_workflow(api):
    client, engine = api
    applicant1_id, applicant1 = register_and_login(client, "apply-regional@example.org")
    applicant2_id, applicant2 = register_and_login(client, "apply-provincial@example.org")
    admin_id, admin = register_and_login(client, "apply-admin@example.org")
    set_role(engine, admin_id, "super_admin")

    # Cannot apply for super_admin
    bad = client.post("/api/v1/role-applications", headers=applicant1, json={
        "requested_role": "super_admin", "reason": "Want operator privileges",
    })
    assert bad.status_code == 422

    # Valid regional_officer application
    created = client.post("/api/v1/role-applications", headers=applicant1, json={
        "requested_role": "regional_officer", "region_id": 1,
        "reason": "Assigned environmental monitoring officer for Lahore Division",
    })
    assert created.status_code == 201, created.text
    app1_id = created.json()["id"]
    assert created.json()["province_id"] == 1
    assert created.json()["status"] == "pending"

    # Duplicate pending application blocked
    dup = client.post("/api/v1/role-applications", headers=applicant1, json={
        "requested_role": "provincial_admin", "province_id": 1,
        "reason": "Submitting a second pending application",
    })
    assert dup.status_code == 409

    # Valid provincial_admin application
    created2 = client.post("/api/v1/role-applications", headers=applicant2, json={
        "requested_role": "provincial_admin", "province_id": 2,
        "reason": "Provincial air-quality coordinator for Sindh",
    })
    assert created2.status_code == 201, created2.text
    app2_id = created2.json()["id"]

    # Citizens see only their own applications; super_admin sees both
    assert [r["id"] for r in client.get("/api/v1/role-applications", headers=applicant1).json()] == [app1_id]
    assert len(client.get("/api/v1/role-applications", headers=admin).json()) == 2

    # Non-admin cannot decide
    assert client.patch(
        f"/api/v1/role-applications/{app1_id}/decision", headers=applicant2,
        json={"status": "approved", "reason": "Unauthorized self-approval attempt"},
    ).status_code == 403

    # Approve applicant1 -> promoted to regional_officer in region 1
    approved = client.patch(
        f"/api/v1/role-applications/{app1_id}/decision", headers=admin,
        json={"status": "approved", "reason": "Verified regional credentials"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    assert client.get("/api/v1/auth/me", headers=applicant1).json()["role"] == "regional_officer"
    assert client.get("/api/v1/auth/me", headers=applicant1).json()["region_id"] == 1

    # Already-decided application cannot be decided again
    assert client.patch(
        f"/api/v1/role-applications/{app1_id}/decision", headers=admin,
        json={"status": "denied", "reason": "Attempted reversal after approval"},
    ).status_code == 409

    # Staff cannot submit role applications
    assert client.post("/api/v1/role-applications", headers=applicant1, json={
        "requested_role": "provincial_admin", "province_id": 1,
        "reason": "Already staff member trying to apply again",
    }).status_code == 403

    # Deny applicant2 -> stays citizen
    denied = client.patch(
        f"/api/v1/role-applications/{app2_id}/decision", headers=admin,
        json={"status": "denied", "reason": "Missing verification details"},
    )
    assert denied.status_code == 200, denied.text
    assert client.get("/api/v1/auth/me", headers=applicant2).json()["role"] == "citizen"
