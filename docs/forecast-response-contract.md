
# AQMS Forecast Response Contract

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
