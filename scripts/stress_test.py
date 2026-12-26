"""Bounded loopback-only read workload for the disposable Compose lab."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from math import ceil
from time import perf_counter
import json
import httpx


def stage(client, concurrency: int, count: int):
    paths = ("auth/me", "cities", "regions", "admin/operations", "cities/1/history?series=estimated&hours=720")

    def read(index):
        start = perf_counter()
        try:
            response = client.get("/api/v1/" + paths[index % len(paths)])
            status = response.status_code
            if status == 200:
                data = response.json()
                if index % 5 == 1 and len(data) != 102 or index % 5 == 4 and len(data) != 720:
                    status = "unexpected-size"
        except (httpx.HTTPError, ValueError):
            status = "request-error"
        return str(status), 1000 * (perf_counter() - start)

    start = perf_counter()
    with ThreadPoolExecutor(max_workers=concurrency) as pool:
        samples = list(pool.map(read, range(count)))
    elapsed = perf_counter() - start
    times = sorted(t for _, t in samples)
    result = dict(concurrency=concurrency, n=count, rps=round(count / elapsed, 1),
                  status=Counter(s for s, _ in samples))
    for p in (50, 95, 99):
        result[f"p{p}"] = round(times[ceil(p * count / 100) - 1], 1)
    print(json.dumps(result), flush=True)
    return result


def run(client):
    assert client.base_url.host == "127.0.0.1"
    assert client.get("/api/v1/admin/operations").json()["total"] == 102
    assert client.get("/api/v1/cities/1/history?series=estimated&hours=720").json()
    return [stage(client, concurrency, n) for concurrency, n in ((1, 25), (5, 50), (12, 100), (24, 125))]


def main():
    """Create a unique Compose project and remove only that project's disposable volumes."""
    import os
    from pathlib import Path
    import secrets
    import socket
    import subprocess
    import tempfile
    import time

    root = Path(__file__).resolve().parents[1]
    project = "aqms-bench-" + secrets.token_hex(6)
    pw = secrets.token_hex(24)
    secret = secrets.token_hex(24)
    env = {key: value for key, value in os.environ.items() if not key.startswith(
        ("AQMS_", "POSTGRES_", "SMTP_", "COMPOSE_", "VITE_", "WAQI_"))}
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env.update(POSTGRES_DB="bench", POSTGRES_USER="aqms", POSTGRES_PASSWORD=pw,
               DATABASE_URL=f"postgresql+psycopg://aqms:{pw}@postgres:5432/bench",
               AQMS_JWT_SECRET=secrets.token_hex(40), AQMS_ADMIN_EMAIL="bench@example.org",
               AQMS_ADMIN_PASSWORD=secret, AQMS_HTTP_PORT=str(port), AQMS_HAWANAMA="false",
               AQMS_MODEL_ESTIMATES="false", AQMS_API_IMAGE="aqms-bench-api:local",
               AQMS_WEB_IMAGE="aqms-bench-web:local", AQMS_WORKER_INTERVAL_SECONDS="3600")
    with tempfile.TemporaryDirectory() as tmp:
        empty = Path(tmp) / "empty"
        empty.touch()

        def compose(*args):
            subprocess.run(["docker", "compose", "--env-file", str(empty), "-p", project,
                            "-f", "compose.yaml", *args], env=env, cwd=root, check=True)

        try:
            compose("up", "--build", "--wait", "--wait-timeout", "240", "-d")
            compose("exec", "-T", "postgres", "psql", "-U", "aqms", "-d", "bench",
                    "-v", "ON_ERROR_STOP=1", "-c", """
                INSERT INTO aqi_readings(city_id,recorded_at,fetched_at,aqi,source)
                SELECT id,date_trunc('hour',now())-n*interval '1 hour',now(),60+(n+id)%80,'OPEN_METEO_CAMS'
                FROM cities CROSS JOIN generate_series(0,719) n
            """)
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=20, trust_env=False) as client:
                login = client.post("/api/v1/auth/login", json={"email": env["AQMS_ADMIN_EMAIL"], "password": secret})
                login.raise_for_status()
                client.headers["Authorization"] = "Bearer " + login.json()["access_token"]
                print("One replica")
                results = run(client)
                compose("up", "-d", "--no-deps", "--wait", "--scale", "api=2", "api")
                time.sleep(6)
                print("Two replicas")
                results.extend(run(client))
                if any(sample["status"]["200"] != sample["n"] for sample in results):
                    raise RuntimeError("Review the unexpected responses above")
        finally:
            compose("down", "--volumes")


if __name__ == "__main__":
    main()
