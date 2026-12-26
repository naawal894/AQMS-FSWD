"""Short-lived monitoring cache and operational counters. No credentials or request bodies."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from datetime import datetime, timezone
from functools import lru_cache
from math import ceil
from os import getenv
from threading import BoundedSemaphore, Lock
from time import monotonic, time
import json

from redis import Redis, RedisError
from redis.backoff import NoBackoff
from redis.retry import Retry

_recent = deque(maxlen=1000)
_lock = Lock()
_retry_at = 0.0
# Socket deadlines exclude DNS. Bound both wall time and outstanding lookups.
_io = ThreadPoolExecutor(max_workers=8, thread_name_prefix="operations")
_slots = BoundedSemaphore(8)


@lru_cache(maxsize=1)
def client():
    url = getenv("AQMS_REDIS_URL")
    if url:
        return Redis.from_url(url, decode_responses=True, socket_timeout=.2,
                              socket_connect_timeout=.2, retry=Retry(NoBackoff(), 0))


def shared(action, default=None):
    global _retry_at
    if monotonic() < _retry_at:
        return default
    try:
        store = client()
        if store is None or not _slots.acquire(blocking=False):
            return default
        future = _io.submit(action, store)
        future.add_done_callback(lambda _: _slots.release())
        return future.result(timeout=.25)
    except (RedisError, TimeoutError):
        _retry_at = monotonic() + 5
        return default


def account_delay(key):
    # One atomic fixed window shared by every API instance.
    return shared(lambda r: r.eval("""
        local count = redis.call('INCR', KEYS[1])
        if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end
        if count > 8 then return redis.call('TTL', KEYS[1]) end
        return 0
    """, 1, "limit:" + key), 0)


def history_key(user, city, hours, series):
    generation = shared(lambda r: r.get("history-version") or "initial")
    if not generation:
        return None
    return ":".join(map(str, ("history-v1", generation, user.role, user.region_id,
                             user.province_id, city.id, city.waqi_station_id, hours, series)))


def worker_cycle(interval, stages):
    item = json.dumps(dict(at=time(), interval=interval, stages=stages))
    shared(lambda r: r.pipeline().lpush("cycles", item).ltrim("cycles", 0, 11)
           .expire("cycles", max(86400, interval * 4)).execute())


def record(elapsed, status, cache):
    row = [round(time()), round(elapsed, 1), status, cache]
    with _lock:
        _recent.appendleft(row)
    shared(lambda r: r.pipeline().lpush("requests", json.dumps(row)).ltrim("requests", 0, 999)
           .expire("requests", 600).execute())


def metrics():
    now = time()
    data = shared(lambda r: r.pipeline().lrange("requests", 0, 999).lrange("cycles", 0, 11).execute())
    with _lock:
        rows = list(_recent) if data is None else list(map(json.loads, data[0]))
    cycles = list(map(json.loads, data[1])) if data else []
    recent = [r for r in rows if r[0] >= now - 300]
    timings = sorted(r[1] for r in recent)
    last = cycles[0] if cycles else None
    return dict(
        redis="connected" if data else ("unavailable" if getenv("AQMS_REDIS_URL") else "disabled"),
        requests=len(recent), errors=sum(r[2] >= 500 for r in recent),
        p95=timings[ceil(.95 * len(timings)) - 1] if timings else None,
        hits=sum(r[3] == "HIT" for r in recent), misses=sum(r[3] == "MISS" for r in recent),
        bypass=sum(r[3] == "BYPASS" for r in recent),
        worker="unknown" if not last else (
            "late" if now - last["at"] > last["interval"] + 600 else
            "degraded" if "failed" in last["stages"].values() else "on schedule"),
        cycles=[dict(at=datetime.fromtimestamp(c["at"], timezone.utc), stages=c["stages"]) for c in cycles],
    )
