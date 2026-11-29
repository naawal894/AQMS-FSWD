import os
from typing import List
from dotenv import load_dotenv

load_dotenv()

class Settings:
    PROJECT_NAME: str = os.getenv("PROJECT_NAME", "Air Quality and Smog Monitoring System (AQMS)")
    PROJECT_VERSION: str = "1.0.0"
    API_V1_STR: str = "/api/v1"
    
    # Database (SQLite by default for zero-setup local dev, PostgreSQL ready for production)
    DATABASE_URL: str = os.getenv("DATABASE_URL", "sqlite:///./aqms.db")
    
    # JWT Security
    SECRET_KEY: str = os.getenv("SECRET_KEY", "super-secret-key-aqms-2026-cs301l-deliverable3-secure-token")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "1440"))  # 24 hours
    
    # External WAQI API
    WAQI_API_TOKEN: str = os.getenv("WAQI_API_TOKEN", "demo")
    WAQI_BASE_URL: str = "https://api.waqi.info/feed"
    
    # CORS
    CORS_ORIGINS: List[str] = ["*"]

settings = Settings()
