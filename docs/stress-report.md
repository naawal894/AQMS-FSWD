# AQMS stress test and recovery report

## Executive result

**1,200 of 1,200 measured HTTP reads succeeded across two final local runs.** At 12 simultaneous requests in the first run, moving from one API to two increased throughput from 77.8 to 135.2 requests per second. At 24 simultaneous requests the single API had lower p95 latency and slightly higher throughput. Keep one API by default on small machines. Use the overlay when measured traffic warrants it.

## Method

Windows Docker Desktop, Nginx, separate FastAPI containers, PostgreSQL 16 and Redis 8. The isolated database contained 102 seeded cities with 720 synthetic hourly readings each, or 73,440 total. These fixtures did not enter the development or production database. No production stress traffic or outbound alert delivery was used.

One authenticated operator session was reused across concurrent clients. Each stage divided reads equally among profile, city snapshots, regions, operations and a 720-hour estimated city history. This is a closed-loop workload with no artificial think time. It checks list sizes for cities and history. Latencies include client request, transfer and JSON decoding on loopback. Percentiles use nearest rank. Totals exclude setup, warmup, throttle probes, exploratory runs and outage tests. This measures concurrent requests, not 24 distinct logged-in people. The earlier separate in-process test used ten citizen sessions.

### Run A · isolated infrastructure drill

The two-replica pass ran first, then one replica. API logs in the two-replica phase showed 166 and 165 GET requests including setup and recovery traffic, confirming both containers served traffic.

| APIs | Concurrent requests | Reads | HTTP 200 | Requests/s | p50 ms | p95 ms | p99 ms |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 25 | 25 | 75.9 | 11.1 | 28.5 | 30.8 |
| 1 | 5 | 50 | 50 | 113.6 | 41.0 | 66.4 | 88.1 |
| 1 | 12 | 100 | 100 | 77.8 | 143.6 | 234.2 | 265.2 |
| 2 | 24 | 125 | 125 | 94.8 | 222.4 | 352.4 | 437.3 |
| 2 | 1 | 25 | 25 | 75.6 | 10.3 | 32.8 | 33.1 |
| 2 | 5 | 50 | 50 | 122.5 | 30.1 | 95.1 | 97.2 |
| 2 | 12 | 100 | 100 | 135.2 | 68.0 | 202.0 | 318.7 |
| 2 | 24 | 125 | 125 | 89.8 | 237.1 | 469.3 | 613.1 |

### Run B · independent reproducibility check

The submitted script started a new stack, first with one replica and then two. Other local test and build work shared the machine during this run. The slower results show why a laptop benchmark cannot establish a production service guarantee.

| APIs | Concurrent requests | Reads | HTTP 200 | Requests/s | p50 ms | p95 ms | p99 ms |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 25 | 25 | 33.8 | 21.6 | 71.4 | 94.8 |
| 1 | 5 | 50 | 50 | 25.4 | 116.1 | 582.5 | 807.7 |
| 1 | 12 | 100 | 100 | 32.9 | 302.9 | 742.9 | 815.6 |
| 2 | 24 | 125 | 125 | 39.3 | 515.8 | 1021.6 | 1160.3 |
| 2 | 1 | 25 | 25 | 19.8 | 42.1 | 121.5 | 136.7 |
| 2 | 5 | 50 | 50 | 46.1 | 82.9 | 213.9 | 233.7 |
| 2 | 12 | 100 | 100 | 37.9 | 272.1 | 724.5 | 823.0 |
| 2 | 24 | 125 | 125 | 47.7 | 409.5 | 1134.1 | 1389.4 |

## Failure and recovery tests

| Scenario | Result |
| --- | --- |
| Redis interruption | Both APIs served all 720 points from PostgreSQL. The original first fallback took 4.1 seconds on each replica. A bounded 250 ms cache wait reduced the two measured first fallback requests to 282 and 277 ms. |
| Warm cache | Twelve consecutive hits ranged from 12.7 to 20.1 ms. The next ten direct reads after the two initial outage requests ranged from 25.6 to 97.6 ms. These are short sequential samples. |
| Cache recovery | Redis restarted, then the API returned MISS and HIT. Worker status correctly became unknown until another cycle reported. |
| Authorization change | A cached city became inaccessible after reassignment outside its region. A subsequent request returned 404. |
| Nginx request budget | A burst of 14 empty login requests reached validation 11 times and returned HTTP 429 three times with Retry-After 4. Five seconds later the next empty request reached validation again. No real credentials were guessed. |
| Backup recovery | A 322,021-byte encrypted PostgreSQL archive restored into a new database. It contained schema 0012_code_attempts, 102 cities and 73,440 readings. The temporary restore database was removed. |
| Separate functional Compose test | The four-role journey and browser smoke checks passed. Automatic publication reached 102 locations without a manual backfill. |
| Controlled upstream failure | Backend tests exercised unavailable observations and continued processing of other worker stages. A failed refresh kept the last valid same-session dashboard data in the browser test. |

## Repeat the benchmark

With Docker Desktop running, activate the project environment and install requirements.txt. Run `python scripts/stress_test.py` from the repository root. It creates a unique Compose project, uses a fresh database volume and loopback port, excludes the project environment file, generates test credentials and supplies local synthetic observations. It checks one and two API replicas and prints per-stage JSON before removing the disposable stack. The stress harness does not accept a production target. See [operations](operations.md) for the separate backup and edge drills.

## Limitations and next decision

This is a bounded stress exercise, not a saturation or endurance test. Different warm-up order, host contention, connection reuse, Redis state and sample size affect tail latency. No inference about geographic CDN latency, concurrent write capacity, database failover or physical phone performance follows from these numbers. Next, run multiple alternating passes on staging, measure database wait time, memory and CPU, and add a sustained mixed read/write scenario with isolated accounts. Never scale the ingestion worker by copying the API replica setting.
