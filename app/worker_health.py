"""Check the worker heartbeat without loading the worker's runtime dependencies."""

from os import getenv
from pathlib import Path
from time import time


def poll_interval() -> int:
    interval = int(getenv("AQMS_WORKER_INTERVAL_SECONDS", "").strip() or "900")
    if interval < 60:
        raise RuntimeError("Set AQMS_WORKER_INTERVAL_SECONDS to at least 60")
    return interval


def heartbeat_status(heartbeat: str | None, interval: int) -> int:
    if not heartbeat or not Path(heartbeat).is_file():
        return 1
    return int(time() - Path(heartbeat).stat().st_mtime > interval + 600)


if __name__ == "__main__":
    raise SystemExit(heartbeat_status(getenv("AQMS_WORKER_HEARTBEAT"), poll_interval()))
