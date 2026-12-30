import csv
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt


OUTPUT = Path("results")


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
