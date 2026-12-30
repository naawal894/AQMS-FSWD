import urllib.request

from app.real_aqi_analysis import PKT, SOURCE, evaluate, load_data, longest_segment
from app.real_aqi_reporting import OUTPUT, save_results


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
