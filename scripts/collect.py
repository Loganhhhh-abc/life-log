"""Build the public CSVs from the repository owner's GitHub Issue Forms."""

import csv
import json
import os
import re
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen


DAILY = {
    "记录日期": "date",
    "入睡时间": "sleep_time",
    "起床时间": "wake_time",
    "心情": "mood",
    "手机": "phone",
    "复习满 15 分钟": "review",
    "背单词数": "words",
    "麦当劳": "mcdonalds",
    "备注": "notes",
}
RUN = {
    "跑步日期": "date",
    "距离（公里）": "distance_km",
    "运动总时长（分钟）": "total_min",
    "跑步时长（分钟）": "run_min",
    "跑前心情": "mood_before",
    "跑后心情": "mood_after",
    "开始明显疲劳的公里数": "tired_km",
    "身体信号": "symptom",
    "备注": "notes",
}
CHOICES = {
    "phone": ("玩日", "不玩日-守住", "不玩日-没守住"),
    "review": ("是", "否"),
    "mcdonalds": ("是", "否"),
    "symptom": ("无", "头晕", "发飘/差点倒下", "胸闷/心慌", "关节疼", "其他"),
}
for mood_column in ("mood", "mood_before", "mood_after"):
    CHOICES[mood_column] = ("1", "2", "3", "4", "5")

EMPTY_VALUES = {"", "_No response_", "未填写"}


def validated(field, value):
    if field == "date":
        if not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            raise ValueError("日期格式应为 YYYY-MM-DD")
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            raise ValueError("日期不存在") from None
    if field in ("sleep_time", "wake_time"):
        match = re.fullmatch(r"([0-9]{1,2})[:：]([0-9]{2})", value)
        if not match or int(match[1]) > 23 or int(match[2]) > 59:
            raise ValueError("时间应为 00:00 至 23:59")
        return f"{int(match[1]):02}:{match[2]}"
    if field in CHOICES:
        if value not in CHOICES[field]:
            raise ValueError("请使用表单中的选项")
        return value
    if field == "words":
        if not re.fullmatch(r"[0-9]{1,9}", value):
            raise ValueError("需要非负整数")
        return str(int(value))
    if field == "notes":
        if len(value) > 2000:
            raise ValueError("备注超过 2000 字")
        if "\x00" in value:
            raise ValueError("备注包含无效字符")
        # CSV quoting preserves delimiters but does not neutralize spreadsheet formulas.
        if value.lstrip()[:1] in ("=", "+", "-", "@", "＝", "＋", "－", "＠"):
            return "'" + value
        return value
    if not re.fullmatch(r"[0-9]{1,8}(?:\.[0-9]{1,4})?", value):
        raise ValueError("需要非负数，最多 4 位小数")
    return format(Decimal(value).normalize(), "f")


def parse_form(body):
    """Only known form headings delimit input; other Markdown headings remain in notes."""
    body = (body or "").replace("\r\n", "\n")
    headings = "|".join(re.escape(key) for key in dict.fromkeys((*DAILY, *RUN)))
    sections = re.split(rf"(?m)^### ({headings})[ \t]*$", body)
    if len(sections) < 3 or sections[1] not in ("记录日期", "跑步日期"):
        return None
    is_run = sections[1] == "跑步日期"
    labels = RUN if is_run else DAILY
    values = {}
    seen = set()
    for label, raw in zip(sections[1::2], sections[2::2]):
        if label not in labels or label in seen:
            raise ValueError("字段重复或属于其他表单")
        seen.add(label)
        value = raw.strip()
        if value in EMPTY_VALUES:
            continue
        field = labels[label]
        try:
            values[field] = validated(field, value)
        except ValueError as error:
            raise ValueError(f"{label}：{error}") from None
    if "date" not in values or len(values) == 1:
        raise ValueError("需要有效日期及至少一个记录项")
    if is_run:
        for part, whole, message in (
            ("run_min", "total_min", "跑步时长不能超过运动总时长"),
            ("tired_km", "distance_km", "出现疲劳的公里数不能超过总距离"),
        ):
            if part in values and whole in values and Decimal(values[part]) > Decimal(values[whole]):
                raise ValueError(message)
    return {"type": "run" if is_run else "daily", "values": values}


def owner_issues(repo, token):
    owner = repo.split("/")[0]
    page = 1
    while True:
        query = urlencode(dict(state="all", creator=owner, sort="created", direction="asc",
                               per_page=100, page=page))
        request = Request(
            f"https://api.github.com/repos/{repo}/issues?{query}",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                     "User-Agent": "life-log-collector"},
        )
        with urlopen(request, timeout=40) as response:
            items = json.load(response)
        yield from items
        if len(items) < 100:
            break
        page += 1


def rebuild(issues, owner_id, previous):
    records = {}
    warnings = []
    for issue in issues:
        if "pull_request" in issue or str(issue["user"]["id"]) != str(owner_id):
            continue
        number = str(int(issue["number"]))
        try:
            record = parse_form(issue.get("body"))
            if not record and number in previous:
                raise ValueError("原记录的表单标题已更改")
        except ValueError as error:
            # Preserve the last valid version when an edit is temporarily incomplete.
            warnings.append(f"#{number}：{error}")
            record = previous.get(number)
        if record:
            records[number] = record
    days = {}
    runs = []
    for number in sorted(records, key=int):
        record = records[number]
        values = record["values"]
        if record["type"] == "daily":
            days.setdefault(values["date"], {}).update(values)
        else:
            runs.append({"id": number, **values})
    return (records, [days[key] for key in sorted(days)],
            sorted(runs, key=lambda row: (row["date"], int(row["id"]))), warnings)


def write_csv(path, fields, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main():
    destination = Path("data")
    cache = Path(".github/record-state.json")
    previous = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
    issues = owner_issues(os.environ["GITHUB_REPOSITORY"], os.environ["GH_TOKEN"])
    records, days, runs, warnings = rebuild(issues, os.environ["LOG_OWNER_ID"], previous)
    write_csv(destination / "daily.csv", DAILY.values(), days)
    write_csv(destination / "runs.csv", ["id", *RUN.values()], runs)
    cache.write_text(json.dumps(records, sort_keys=True, ensure_ascii=False, indent=2) + "\n",
                     encoding="utf-8", newline="\n")
    for warning in warnings:
        print(f"::warning::{warning}", file=sys.stderr)
    summary = f"已汇总 {len(days)} 个日期、{len(runs)} 次跑步。"
    if warnings:
        summary += "\n\n以下记录需要修正；已有有效版本会暂时保留。\n\n"
        summary += "\n".join("- " + warning for warning in warnings)
    print(summary)
    if summary_path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary_path, "a", encoding="utf-8") as output:
            print(summary, file=output)


if __name__ == "__main__":
    main()
