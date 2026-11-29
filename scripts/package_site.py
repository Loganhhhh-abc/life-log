"""Package the dashboard, its downloadable CSVs and browser-readable JSON."""

import argparse
import csv
import json
import os
from pathlib import Path
import re
import shutil


def package(source, output, repository):
    datasets = ("daily", "runs", "tasks", "journal")
    public_files = ["index.html", "styles.css", "app.js", "model.js", "fields.json",
                    "entry.js", "entry.css", "charts.js", "charts.css",
                    *(f"data/{name}.csv" for name in datasets)]
    if repository and not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise ValueError("Invalid GitHub repository name")
    output.mkdir(parents=True, exist_ok=True)
    public_paths = {*public_files, "data/records.json"}
    for path in output.rglob("*"):
        if path.is_file() and path.relative_to(output).as_posix() not in public_paths:
            raise ValueError("Use an empty output directory for the Pages artifact")
    for name in public_files:
        destination = output / name
        destination.parent.mkdir(parents=True, exist_ok=True)
        if name == "index.html":
            html = (source / name).read_text(encoding="utf-8")
            marker = '<meta name="github-repository" content="">'
            if html.count(marker) != 1:
                raise ValueError("Missing or duplicated repository meta tag in index.html")
            html = html.replace(marker, f'<meta name="github-repository" content="{repository}">')
            destination.write_text(html, encoding="utf-8")
        else:
            shutil.copyfile(source / name, destination)
    records = {}
    for name in datasets:
        with (output / "data" / f"{name}.csv").open(encoding="utf-8-sig", newline="") as stream:
            records[name] = list(csv.DictReader(stream))
    (output / "data/records.json").write_text(
        json.dumps(records, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=Path("_site"))
    args = parser.parse_args()
    package(Path(__file__).resolve().parents[1], args.output,
            os.environ.get("GITHUB_REPOSITORY", ""))
