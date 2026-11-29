# Air Quality and Smog Monitoring System (AQMS) - Backend

**Course:** CS-301L: Full Stack Web Development Lab  
**Course Instructor:** Hafiz Obaid Ullah  
**Deliverable:** 03 - Complete Backend with Connected Database & Jira Integration  

## 👥 Group Members
1. **Warda Aslam** (242441) - *Database Schemas, SQLAlchemy ORM, ML Forecasting Pipeline,Curd Testing,historical AQI data *
2. **Samra Kalwar** (241942) - *FastAPI Endpoints, JWT Authentication, WAQI Client, Workflows,REST API contracts ,alerts,role based authorization*
3. **Nawal Fateh** (242211) - *Frontend Integration Contracts, API Schemas, UI State Data Flow,dashboards, maps charts *

---

## 🚀 Key Features Implemented
- **FastAPI Framework** with asynchronous REST endpoints and auto-generated Swagger documentation at `/docs`.
- **Relational Database (SQLAlchemy ORM)** supporting SQLite for out-of-the-box local execution and PostgreSQL for production.
- **JWT Authentication & Role-Based Access Control (RBAC)** across 4 user tiers:
  - `super_admin` (National director scope)
  - `provincial_admin` (Province EPA secretary)
  - `regional_officer` (District level enforcement officer)
  - `citizen` (Public reporting & personalized alerts)
- **15 Explicit Database CRUD Operations** fully implemented matching Deliverable 2 Design Document Table 6.
- **Live WAQI External API Integration** with smart caching and local historical fallback.
- **Warda Aslam's ML Forecasting Module**: Time-series feature engineering and `scikit-learn` Ridge regression baseline predicting 24–48-hour AQI with MAE/RMSE evaluation metrics.

---

## 🛠️ Quick Start Instructions

### 1. Install Dependencies
```bash
pip install -r requirements.txt
```

### 2. Seed Database (Creates tables, users, and 30-day historical data)
```bash
python seed_data.py
```

### 3. Run Automated Comprehensive Verification
```bash
python verify_backend.py
```

### 4. Start Development Server
```bash
uvicorn app.main:app --reload --port 8000
```
- Open Swagger API Documentation: **http://127.0.0.1:8000/docs**
- Open Alternative Redoc: **http://127.0.0.1:8000/redoc**

---

## 🔑 Pre-seeded Test Accounts
| Role | Email | Password | Scope |
| :--- | :--- | :--- | :--- |
| **Super Admin** | `superadmin@aqms.pk` | `Admin@123` | National Pakistan Scope |
| **Provincial Admin** | `punjab.admin@aqms.pk` | `Punjab@123` | Punjab Province Scope |
| **Regional Officer** | `lahore.officer@aqms.pk` | `Officer@123` | Lahore District Scope |
| **Citizen** | `citizen@aqms.pk` | `Citizen@123` | General Public Scope |

Team member testing logins:
- `warda@aqms.pk` / `Warda@123`
- `samra@aqms.pk` / `Samra@123`
- `nawal@aqms.pk` / `Nawal@123`
