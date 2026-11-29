import csv
import io
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from collect import CHOICES, DAILY, RUN, owner_issues, parse_form, rebuild, write_csv
from package_site import package


ROOT = Path(__file__).resolve().parents[1]


def issue(number, fields, owner=42, prefix="记录日期", day="2025-03-06"):
    blocks = [(prefix, day), *fields.items()]
    body = "\r\n\r\n".join(f"### {heading}\r\n\r\n{value}" for heading, value in blocks)
    return {"number": number, "body": body, "user": {"id": owner}}


class TrackerTests(unittest.TestCase):
    def test_github_paging_includes_all_issues_and_closures(self):
        batches = [list(range(100)), [100]]
        requested = []

        def fetch(request, timeout):
            requested.append(request.full_url)
            return io.BytesIO(json.dumps(batches[len(requested) - 1]).encode())

        with patch("collect.urlopen", side_effect=fetch):
            self.assertEqual(list(owner_issues("example/example", "test-only")), list(range(101)))
        self.assertIn("state=all", requested[0])
        self.assertIn("creator=example", requested[0])
        self.assertIn("page=2", requested[1])

    def test_independent_fields_owner_filter_retries_and_edits(self):
        first = issue(3, {"入睡时间": "23:15", "起床时间": "6：01", "心情": "_No response_"})
        later = issue(5, {"背单词数": "00", "心情": "5", "起床时间": "未填写"})
        stranger = issue(6, {"心情": "2"}, owner=7)
        pr = issue(9, {"心情": "1"}) | {"pull_request": {}}
        ignored = {"number": 1, "body": "ordinary issue", "user": {"id": 42}}
        items = [later, stranger, first, pr, ignored]
        result = rebuild(items, 42, {})
        self.assertEqual(result[1], [{"date": "2025-03-06", "sleep_time": "23:15",
                                      "wake_time": "06:01", "mood": "5", "words": "0"}])
        self.assertEqual(rebuild(reversed(items), 42, result[0]), result)
        corrected = issue(3, {"起床时间": "06:21", "心情": "3"})
        rows = rebuild([corrected, later], 42, result[0])[1]
        self.assertEqual((rows[0]["wake_time"], rows[0]["mood"]), ("06:21", "5"))
        self.assertNotIn("sleep_time", rows[0])
        self.assertEqual(rebuild([first], 42, result[0])[1][0].get("words"), None)

    def test_invalid_edits_keep_last_valid_version_and_allow_unrelated_submissions(self):
        old = issue(1, {"手机": "不玩日-守住", "麦当劳": "否"})
        cache = rebuild([old], 42, {})[0]
        broken = issue(1, {"手机": "拼错的选项"})
        fresh = issue(5, {"复习满 15 分钟": "是"})
        state, days, _, warnings = rebuild([broken, fresh], 42, cache)
        self.assertEqual(state["1"], cache["1"])
        self.assertEqual(days[0]["review"], "是")
        self.assertEqual(len(warnings), 1)
        self.assertIn("#1", warnings[0])

    def test_multiple_runs_and_incomplete_runs(self):
        first = issue(8, {"距离（公里）": "1.50", "运动总时长（分钟）": "30",
                          "跑步时长（分钟）": "16", "身体信号": "无"}, prefix="跑步日期")
        second = issue(10, {"跑后心情": "3", "备注": "后来补填"}, prefix="跑步日期")
        runs = rebuild([second, first], 42, {})[2]
        self.assertEqual([row["id"] for row in runs], ["8", "10"])
        self.assertEqual(runs[0]["distance_km"], "1.5")
        self.assertNotIn("distance_km", runs[1])
        with self.assertRaises(ValueError):
            parse_form(issue(11, {"运动总时长（分钟）": "12", "跑步时长（分钟）": "21"},
                             prefix="跑步日期")["body"])

    def test_dates_domains_and_csv_notes(self):
        for fields, day in [({"心情": "3"}, "2025-02-29"), ({"起床时间": "25:00"}, "2025-01-02"),
                            ({"心情": "0"}, "2025-01-02"), ({"背单词数": "-2"}, "2025-01-02"),
                            ({}, "2025-01-02")]:
            with self.assertRaises(ValueError):
                parse_form(issue(1, fields, day=day)["body"])
        note = '=1+1, "quoted"\nline two'
        _, rows, _, _ = rebuild([issue(3, {"备注": note})], 42, {})
        with TemporaryDirectory() as directory:
            path = Path(directory) / "out.csv"
            write_csv(path, DAILY.values(), rows)
            with path.open(encoding="utf-8-sig", newline="") as file:
                self.assertEqual(list(csv.DictReader(file))[0]["notes"], "'" + note)

    def test_templates_and_blank_csv_headers_match_validator(self):
        for filename, schema, csv_name in [("daily", DAILY, "daily"), ("run", RUN, "runs")]:
            template = (ROOT / ".github/ISSUE_TEMPLATE" / f"{filename}.yml").read_text("utf-8")
            labels = re.findall(r'^      label: "([^"]+)"$', template, re.M)
            self.assertEqual(labels, list(schema))
            ids = re.findall(r"^    id: (.+)$", template, re.M)
            self.assertEqual(ids, list(schema.values()))
            for block in template.split("  - type: dropdown\n")[1:]:
                section = block.split("  - type:", 1)[0]
                field = re.search(r"    id: (\w+)", section)[1]
                options = re.findall(r'^        - "(.+)"$', section, re.M)
                self.assertEqual(options, ["未填写", *CHOICES[field]])
            columns = (["id"] if filename == "run" else []) + list(schema.values())
            with (ROOT / "data" / f"{csv_name}.csv").open(encoding="utf-8-sig") as file:
                self.assertEqual(next(csv.reader(file)), columns)

    def test_only_site_assets_publish(self):
        with TemporaryDirectory() as directory:
            destination = Path(directory)
            package(ROOT, destination, "example/example")
            self.assertIn('content="example/example"', (destination / "index.html").read_text("utf-8"))
            self.assertFalse((destination / ".github").exists())
            self.assertTrue((destination / "data/runs.csv").is_file())

    def test_json_is_rebuilt_from_the_two_csv_files(self):
        with TemporaryDirectory() as directory:
            source, output = Path(directory) / "source", Path(directory) / "site"
            package(ROOT, source, "")
            write_csv(source / "data/daily.csv", DAILY.values(), [])
            write_csv(source / "data/runs.csv", ["id", *RUN.values()], [])
            package(source, output, "example/example")
            export = output / "data/records.json"
            self.assertEqual(json.loads(export.read_text("utf-8")), {"daily": [], "runs": []})
            daily = {"date": "2025-03-06", "words": "0", "notes": '第一行, "备注"\n第二行'}
            run = {"id": "17", "date": "2025-03-06", "distance_km": "1.5"}
            write_csv(source / "data/daily.csv", DAILY.values(), [daily])
            write_csv(source / "data/runs.csv", ["id", *RUN.values()], [run])
            package(source, output, "example/example")
            data = json.loads(export.read_text("utf-8"))
            self.assertEqual(data["daily"], [dict.fromkeys(DAILY.values(), "") | daily])
            self.assertEqual(data["runs"], [dict.fromkeys(["id", *RUN.values()], "") | run])


if __name__ == "__main__":
    unittest.main()
