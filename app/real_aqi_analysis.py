import csv
import io
import math
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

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

# The source timestamps have no timezone. Assume Pakistan local time.
PKT = ZoneInfo("Asia/Karachi")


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
