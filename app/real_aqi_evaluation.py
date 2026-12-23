
import csv
import io
import json
import math
import urllib.request

from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

import numpy as np
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error

from app.forecasting import make_features


# Public historical Lahore AQI dataset
SOURCE = (
    "https://raw.githubusercontent.com/"
    "ManoFayyaz/Lahore_Aqi_Repo/"
    "a7610cb7287f4712abff8f4e69065ac47ade6916/"
    "lahore_aqi_data.csv"
)

# The source timestamps have no timezone.
# We assume Pakistan local time.
PKT = ZoneInfo("Asia/Karachi")

OUTPUT = Path("results")


# STEP 1: Read and clean real historical data
def load_data(csv_text):

    reader = csv.DictReader(io.StringIO(csv_text))

    required = {"timestamp", "aqius"}

    if not required.issubset(reader.fieldnames or []):
        raise ValueError("Required CSV columns are missing")

    hourly = {}
    valid_rows = 0

    for row in reader:
        try:
            date = datetime.fromisoformat(
                row["timestamp"].strip()
            )

            if date.tzinfo is None:
                date = date.replace(tzinfo=PKT)

            date = date.astimezone(timezone.utc)

            aqi = float(row["aqius"])

            if not math.isfinite(aqi):
                continue

            if not 0 <= aqi <= 500:
                continue

            date = date.replace(
                minute=0,
                second=0,
                microsecond=0
            )

            hourly[date] = aqi
            valid_rows += 1

        except (ValueError, TypeError, KeyError):
            continue

    if not hourly:
        raise ValueError("No valid AQI observations found")

    return sorted(hourly.items()), valid_rows


# STEP 2: Handle small missing-hour gaps
def longest_segment(observed):

    segments = []
    current = []

    for hour, aqi in observed:

        if current:
            gap = int(
                (hour - current[-1][0]).total_seconds()
                / 3600
            )

            if gap == 2:
                # Fill one missing hour using past value
                missing_hour = (
                    current[-1][0] + timedelta(hours=1)
                )

                current.append((
                    missing_hour,
                    current[-1][1],
                    False
                ))

            elif gap != 1:
                segments.append(current)
                current = []

        current.append((hour, aqi, True))

    if current:
        segments.append(current)

    longest = max(segments, key=len)

    if len(longest) < 120:
        raise ValueError(
            "Not enough continuous hourly data"
        )

    return longest


# STEP 3: Train Ridge Regression and evaluate
def evaluate(csv_text):

    observations, raw_valid = load_data(csv_text)

    series = longest_segment(observations)

    hours = [row[0] for row in series]
    values = [row[1] for row in series]
    observed = [row[2] for row in series]

    X = []
    y = []
    baseline = []

    for i in range(24, len(series)):

        # Never evaluate against a filled target
        if not observed[i]:
            continue

        features = make_features(
            values[:i],
            hours[i].hour
        )

        X.append(features)
        y.append(values[i])
        baseline.append(values[i - 1])

    X = np.asarray(X, dtype=float)
    y = np.asarray(y, dtype=float)
    baseline = np.asarray(baseline, dtype=float)

    if len(y) < 50:
        raise ValueError("Insufficient training samples")

    # Chronological 80/20 split
    split = int(len(y) * 0.8)

    X_train = X[:split]
    X_test = X[split:]

    y_train = y[:split]
    y_test = y[split:]

    # Scikit-learn Ridge Regression
    model = Ridge(alpha=1.0)

    model.fit(X_train, y_train)

    predictions = model.predict(X_test)
    predictions = np.maximum(predictions, 0)

    # Calculate actual test errors
    mae = mean_absolute_error(
        y_test,
        predictions
    )

    rmse = np.sqrt(
        mean_squared_error(
            y_test,
            predictions
        )
    )

    # Compare with a simple persistence baseline
    baseline_mae = mean_absolute_error(
        y_test,
        baseline[split:]
    )

    baseline_rmse = np.sqrt(
        mean_squared_error(
            y_test,
            baseline[split:]
        )
    )

    metrics = {
        "source": SOURCE,
        "city": "Lahore",
        "target": "US AQI (aqius)",
        "algorithm": "Scikit-learn Ridge Regression",
        "timestamp_timezone_assumption": "Asia/Karachi",
        "valid_source_rows": raw_valid,
        "distinct_observed_hours": len(observations),
        "selected_segment_hours": len(series),
        "training_samples": len(y_train),
        "testing_samples": len(y_test),
        "mae": round(float(mae), 3),
        "rmse": round(float(rmse), 3),
        "baseline_mae": round(float(baseline_mae), 3),
        "baseline_rmse": round(float(baseline_rmse), 3),
        "evaluation": "One-hour-ahead chronological test",
        "note": "Third-party historical data, not live AQI"
    }

    # Train using all historical data
    # for an illustrative future prediction
    model.fit(X, y)

    history = values.copy()
    last_hour = hours[-1]

    future = []

    for step in range(1, 49):

        next_hour = last_hour + timedelta(hours=step)

        features = make_features(
            history,
            next_hour.hour
        )

        predicted_aqi = float(
            model.predict([features])[0]
        )

        predicted_aqi = max(0.0, predicted_aqi)

        history.append(predicted_aqi)

        future.append((
            next_hour,
            predicted_aqi
        ))

    return metrics, series, future


# STEP 4: Save results and graph
def save_results(metrics, series, future):

    OUTPUT.mkdir(
        parents=True,
        exist_ok=True
    )

    # Save MAE and RMSE
    metrics_path = OUTPUT / "real_lahore_metrics.json"

    metrics_path.write_text(
        json.dumps(metrics, indent=2),
        encoding="utf-8"
    )

    # Save real observations for database import
    actual_path = OUTPUT / "real_lahore_data.csv"

    with actual_path.open(
        "w", newline="", encoding="utf-8"
    ) as file:

        writer = csv.writer(file)

        writer.writerow([
            "city", "recorded_at", "aqi", "source"
        ])

        for hour, aqi, is_observed in series:
            if is_observed:
                writer.writerow([
                    "Lahore",
                    hour.isoformat(),
                    round(aqi, 3),
                    "PUBLIC_THIRD_PARTY_AQIUS"
                ])

    # Save 48-hour historical demonstration
    forecast_path = OUTPUT / "real_lahore_forecast.csv"

    with forecast_path.open(
        "w", newline="", encoding="utf-8"
    ) as file:

        writer = csv.writer(file)

        writer.writerow([
            "forecast_for",
            "predicted_aqi"
        ])

        for hour, aqi in future:
            writer.writerow([
                hour.isoformat(),
                round(aqi, 2)
            ])

    # Create graph
    plt.figure(figsize=(11, 5))

    recent = series[-72:]

    plt.plot(
        [row[0] for row in recent],
        [row[1] for row in recent],
        label="Historical AQI"
    )

    plt.plot(
        [row[0] for row in future],
        [row[1] for row in future],
        label="Ridge Forecast (Historical Demo)"
    )

    plt.title(
        "Lahore Historical AQI Forecast Demonstration"
    )

    plt.xlabel("Date and Time")
    plt.ylabel("US AQI")
    plt.legend()
    plt.grid(alpha=0.3)
    plt.xticks(rotation=30)
    plt.tight_layout()

    plt.savefig(
        OUTPUT / "real_lahore_forecast.png",
        dpi=150
    )

    plt.close()

    print("REAL AQI EVALUATION COMPLETED")
    print(json.dumps(metrics, indent=2))


# STEP 5: Main execution
def main():

    request = urllib.request.Request(
        SOURCE,
        headers={
            "User-Agent": "AQMS-academic-project/1.0"
        }
    )

    with urllib.request.urlopen(
        request, timeout=90
    ) as response:

        csv_text = response.read().decode(
            "utf-8-sig"
        )

    metrics, series, future = evaluate(csv_text)

    save_results(
        metrics,
        series,
        future
    )


if __name__ == "__main__":
    main()
