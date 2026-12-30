import urllib.request

from app.real_aqi_analysis import PKT, evaluate, load_data, longest_segment
from app.real_aqi_reporting import OUTPUT, save_results


# Public historical Lahore AQI dataset
SOURCE = (
    "https://raw.githubusercontent.com/"
    "ManoFayyaz/Lahore_Aqi_Repo/"
    "a7610cb7287f4712abff8f4e69065ac47ade6916/"
    "lahore_aqi_data.csv"
)

# The source timestamps have no timezone.
# We assume Pakistan local time.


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
