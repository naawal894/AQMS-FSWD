
# AQMS Forecast Response Contract

## Published city forecasts

The signed-in monitor calls `GET /api/v1/cities/{id}/forecast?hours=24`
or `hours=48`. The worker in `app/forecast_job.py` fits a separate Ridge
regression for each eligible city, using at least 96 initial hours plus three to seven 48-hour
evaluation windows. It uses the most recent continuous hourly series from
one source. Source priority is WAQI, PAQI Hawanama, then Open-Meteo CAMS.
The CAMS backfill requests past estimates only and retries incomplete series.

- `predicted` includes source, model version, issue time, last input hour,
  horizon, evaluation and remaining future points. A run can have fewer
  remaining points than its original horizon. It expires three hours after
  its last input hour.
- `unavailable` includes a reason, source if known, available consecutive
  hours and required hours. Check the latest observation time, missing hours
  and worker status before retrying.
- MAE and RMSE use the same source as training. Persistence repeats the last
  known value. A smaller MAE beats this baseline on the selected evaluation
  windows only. When at least 12 observations overlap, the worker can also compare CAMS-based predictions with independent station or Hawanama data. CAMS validation does not establish accuracy against stations.

The Python function described below is the separate standalone evaluation path.

## Owner
Warda Aslam (242441)

## Purpose
Provide the database and ML forecast output
format to the backend and frontend teams.

## Python Function

Module: app/forecasting.py

Function:
forecast_aqi(db, city_name, hours=48)

Supported durations:
- 24 hours
- 48 hours

Requires at least 96 consecutive hourly
AQI observations.

## Response Structure

The function returns a Python dictionary
that can be serialized to JSON.

Fields:

- city: string
- last_observation: ISO datetime string
- model: string
- mae: number
- rmse: number
- evaluation: string
- forecast: list of hourly predictions

Each forecast item contains:

- forecast_for: ISO datetime string
- predicted_aqi: number

## Example Structure

{
  "city": "Lahore",
  "last_observation": "<ISO timestamp>",
  "model": "Ridge Regression",
  "mae": 0.0,
  "rmse": 0.0,
  "evaluation": "One-hour-ahead holdout",
  "forecast": [
    {
      "forecast_for": "<ISO timestamp>",
      "predicted_aqi": 0.0
    }
  ]
}

The numeric values above are placeholders,
not measured predictions or model scores.
The actual forecast contains 24 or 48 items.

## Database Storage

Module: app/forecast_storage.py

Function:
save_forecast(db, city_name, hours=48)

Returns:
(result, saved)

- result: forecast response dictionary
- saved: number of processed forecast points

Predictions are stored in the forecasts table.

## Error Handling

The ML module raises ValueError when:

- City is not found
- Forecast duration is invalid
- Sufficient continuous data is unavailable

## Team Responsibilities

Warda:
- Database schema
- Historical data preparation
- Ridge Regression model
- Prediction generation and storage
- Response contract and ML tests

Samra:
- Connect forecast function to FastAPI
- Handle HTTP errors
- Expose prediction endpoint

Nawal:
- Consume forecast JSON from backend
- Display predicted AQI on charts

## Verification

24-hour and 48-hour forecasting and
PostgreSQL persistence were tested.

Test evidence:
https://github.com/warda-git/AQMS-FSWD/actions

API and frontend integration must be
verified separately.
