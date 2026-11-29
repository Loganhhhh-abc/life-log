import csv
import io
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from collect import (CHOICES, DAILY, RUN, JOURNAL_FIELDS, MARKER, TASK_FIELDS, daily_columns,
                     event_rows, load_fields, owner_issues, parse_form, rebuild, write_csv)
from package_site import package


ROOT = Path(__file__).resolve().parents[1]


def issue(number, fields, owner=42, prefix="记录日期", day="2025-03-06"):
    blocks = [(prefix, day), *fields.items()]
    body = "\r\n\r\n".join(f"### {heading}\r\n\r\n{value}" for heading, value in blocks)
    return {"number": number, "body": body, "user": {"id": owner}}


def entry(number, kind, **values):
    payload = {"type": kind, "date": "2025-03-06", **values}
    return {"number": number, "body": MARKER + "\n" + json.dumps(payload),
            "title": "[任务] 示例", "user": {"id": 42}, "state": "open"}


def fixture_fields(*definitions):
    with TemporaryDirectory() as directory:
        path = Path(directory) / "fields.json"
        path.write_text(json.dumps(definitions), encoding="utf-8")
        return load_fields(path)


class TrackerTests(unittest.TestCase):
    def test_repository_field_config_is_valid(self):
        self.assertIsInstance(load_fields(ROOT / "fields.json"), dict)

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
        result = rebuild(items, 42, {}, fields={})
        self.assertEqual(result[1], [{"date": "2025-03-06", "sleep_time": "23:15",
                                      "wake_time": "06:01", "mood": "5", "words": "0"}])
        self.assertEqual(rebuild(reversed(items), 42, result[0], fields={}), result)
        corrected = issue(3, {"起床时间": "06:21", "心情": "3"})
        rows = rebuild([corrected, later], 42, result[0], fields={})[1]
        self.assertEqual((rows[0]["wake_time"], rows[0]["mood"]), ("06:21", "5"))
        self.assertNotIn("sleep_time", rows[0])
        self.assertEqual(rebuild([first], 42, result[0], fields={})[1][0].get("words"), None)

    def test_invalid_edits_keep_last_valid_version_and_allow_unrelated_submissions(self):
        old = issue(1, {"手机": "不玩日-守住", "麦当劳": "否"})
        cache = rebuild([old], 42, {}, fields={})[0]
        broken = issue(1, {"手机": "拼错的选项"})
        fresh = issue(5, {"复习满 15 分钟": "是"})
        state, days, _, warnings = rebuild([broken, fresh], 42, cache, fields={})
        self.assertEqual(state["1"], cache["1"])
        self.assertEqual(days[0]["review"], "是")
        self.assertEqual(len(warnings), 1)
        self.assertIn("#1", warnings[0])

    def test_multiple_runs_and_incomplete_runs(self):
        first = issue(8, {"距离（公里）": "1.50", "运动总时长（分钟）": "30",
                          "跑步时长（分钟）": "16", "身体信号": "无"}, prefix="跑步日期")
        second = issue(10, {"跑后心情": "3", "备注": "后来补填"}, prefix="跑步日期")
        runs = rebuild([second, first], 42, {}, fields={})[2]
        self.assertEqual([row["id"] for row in runs], ["8", "10"])
        self.assertEqual(runs[0]["distance_km"], "1.5")
        self.assertNotIn("distance_km", runs[1])
        with self.assertRaises(ValueError):
            parse_form(issue(11, {"运动总时长（分钟）": "12", "跑步时长（分钟）": "21"},
                             prefix="跑步日期")["body"])

    def test_fields_can_be_added_hidden_and_removed(self):
        fields = fixture_fields(
            {"id": "minutes", "label": "示例时长", "type": "number", "min": 0},
            {"id": "count", "label": "次数", "type": "integer", "min": 0},
            {"id": "memo", "label": "附记", "type": "text"},
        )
        first = entry(1, "daily", values={"minutes": "1.50", "count": "0", "memo": None})
        second = issue(2, {"入睡时间": "0:31", "背单词数": "_No response_"})
        state, days, _, warnings = rebuild([first, second], 42, {}, fields)
        self.assertEqual(warnings, [])
        self.assertEqual(days[0], {"date": "2025-03-06", "minutes": "1.5", "count": "0",
                                   "sleep_time": "00:31"})
        fields["minutes"].update(active=False, label="已更名")
        self.assertEqual(rebuild([first, second], 42, state, fields)[1], days)
        del fields["minutes"]
        again = rebuild([first, second], 42, state, fields)[1]
        self.assertEqual(again, days)
        self.assertEqual(again[0]["sleep_time"], "00:31")
        self.assertIn("minutes", daily_columns(fields, again))

    def test_numeric_aggregation_only_applies_to_numeric_fields(self):
        base = {"id": "extra", "label": "示例"}
        for kind, aggregate in [("integer", "sum"), ("number", "mean")]:
            fields = fixture_fields({**base, "type": kind, "aggregate": aggregate})
            self.assertEqual(fields["extra"]["aggregate"], aggregate)
        for kind, aggregate in [("integer", "median"), ("text", "mean")]:
            with self.assertRaises(ValueError):
                fixture_fields({**base, "type": kind, "aggregate": aggregate})

    def test_journals_accumulate_and_tasks_follow_actual_issue_state(self):
        journals = [entry(2, "journal", text="第一段"), entry(4, "journal", text="第二段")]
        task = entry(3, "task")
        state, days, runs, warnings = rebuild([task, *journals], 42, {}, fields={})
        self.assertEqual((days, runs, warnings), ([], [], []))
        self.assertEqual([row["text"] for row in event_rows(state, "journal")], ["第一段", "第二段"])
        row = event_rows(state, "task")[0]
        self.assertEqual((row["title"], row["status"], row["closed_date"]), ("[任务] 示例", "open", ""))
        for reason, expected in [("completed", "done"), (None, "done"),
                                 ("not_planned", "cancelled"), ("duplicate", "cancelled")]:
            closed = {**task, "state": "closed", "state_reason": reason, "closed_at": "2025-03-08T17:00:00Z"}
            changed = rebuild([closed], 42, state, fields={})[0]
            self.assertEqual(event_rows(changed, "task")[0], {**row, "status": expected, "closed_date": "2025-03-09"})
            reopened = rebuild([task], 42, changed, fields={})[0]
            self.assertEqual(event_rows(reopened, "task"), [row])
            broken = {**closed, "body": MARKER + "\n{"}
            fallback, _, _, errors = rebuild([broken], 42, state, fields={})
            self.assertEqual(len(errors), 1)
            self.assertEqual(fallback, changed)
        corrected = entry(2, "journal", text="=1+1")
        corrected_state = rebuild([corrected], 42, state, fields={})[0]
        self.assertEqual(event_rows(corrected_state, "journal")[0]["text"], "'=1+1")

    def test_invalid_versioned_records_cannot_overwrite_other_rows(self):
        fields = fixture_fields(
            {"id": "count", "type": "integer", "label": "次数", "min": 0, "max": 5},
            {"id": "start", "type": "time", "label": "开始"},
            {"id": "chosen", "type": "choice", "label": "类别", "options": ["示例"]},
            {"id": "memo", "type": "text", "label": "备注"},
        )
        invalid = [entry(1, "daily", values={"date": "2020-03-06"}), entry(2, "daily", values={}),
                   entry(3, "daily", values={"count": -1}), entry(4, "daily", values={"count": 6}),
                   entry(5, "daily", values={"start": "24:56"}), entry(6, "journal", text=" "),
                   entry(7, "unknown"), entry(8, "daily", values={"chosen": "其他"}),
                   entry(9, "daily", values={"memo": ["text"]})]
        valid = entry(10, "daily", values={"count": "3"})
        _, days, runs, warnings = rebuild([*invalid, valid], 42, {}, fields)
        self.assertEqual((days, runs), ([{"date": "2025-03-06", "count": "3"}], []))
        self.assertEqual(len(warnings), len(invalid))

    def test_dates_domains_and_csv_notes(self):
        for fields, day in [({"心情": "3"}, "2025-02-29"), ({"起床时间": "25:00"}, "2025-01-02"),
                            ({"心情": "0"}, "2025-01-02"), ({"背单词数": "-2"}, "2025-01-02"),
                            ({}, "2025-01-02")]:
            with self.assertRaises(ValueError):
                parse_form(issue(1, fields, day=day)["body"])
        note = '=1+1, "quoted"\nline two'
        _, rows, _, _ = rebuild([issue(3, {"备注": note})], 42, {}, fields={})
        with TemporaryDirectory() as directory:
            path = Path(directory) / "out.csv"
            write_csv(path, DAILY.values(), rows)
            with path.open(encoding="utf-8-sig", newline="") as file:
                self.assertEqual(list(csv.DictReader(file))[0]["notes"], "'" + note)

    def test_legacy_templates_and_csv_headers_match_validator(self):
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
                header = next(csv.reader(file))
                self.assertEqual(header[:len(columns)] if filename == "daily" else header, columns)

    def test_only_site_assets_publish(self):
        with TemporaryDirectory() as directory:
            destination = Path(directory)
            package(ROOT, destination, "example/example")
            self.assertIn('content="example/example"', (destination / "index.html").read_text("utf-8"))
            self.assertFalse((destination / ".github").exists())
            self.assertTrue((destination / "data/runs.csv").is_file())

    def test_json_is_rebuilt_from_the_csv_files(self):
        with TemporaryDirectory() as directory:
            source, output = Path(directory) / "source", Path(directory) / "site"
            package(ROOT, source, "")
            write_csv(source / "data/daily.csv", DAILY.values(), [])
            write_csv(source / "data/runs.csv", ["id", *RUN.values()], [])
            write_csv(source / "data/tasks.csv", TASK_FIELDS, [])
            write_csv(source / "data/journal.csv", JOURNAL_FIELDS, [])
            package(source, output, "example/example")
            export = output / "data/records.json"
            self.assertEqual(json.loads(export.read_text("utf-8")), {"daily": [], "runs": [], "tasks": [], "journal": []})
            daily = {"date": "2025-03-06", "words": "0", "notes": '第一行, "备注"\n第二行'}
            run = {"id": "17", "date": "2025-03-06", "distance_km": "1.5"}
            write_csv(source / "data/daily.csv", DAILY.values(), [daily])
            write_csv(source / "data/runs.csv", ["id", *RUN.values()], [run])
            task = {"id": "18", "date": "2025-03-06", "title": "示例", "status": "open", "closed_date": ""}
            note = {"id": "19", "date": "2025-03-06", "text": "第一行\n第二行"}
            write_csv(source / "data/tasks.csv", TASK_FIELDS, [task])
            write_csv(source / "data/journal.csv", JOURNAL_FIELDS, [note])
            package(source, output, "example/example")
            data = json.loads(export.read_text("utf-8"))
            self.assertEqual(data["daily"], [dict.fromkeys(DAILY.values(), "") | daily])
            self.assertEqual(data["runs"], [dict.fromkeys(["id", *RUN.values()], "") | run])
            self.assertEqual(data["tasks"], [task])
            self.assertEqual(data["journal"], [note])


if __name__ == "__main__":
    unittest.main()
