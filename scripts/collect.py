"""Build the public CSVs from the owner's legacy forms and versioned GitHub Issues."""

import csv
import json
import os
import re
import sys
from datetime import date, datetime, timedelta, timezone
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
MARKER = "<!-- life-log:v1 -->"
TASK_FIELDS = ("id", "date", "title", "status", "closed_date")
JOURNAL_FIELDS = ("id", "date", "text")
SHANGHAI = timezone(timedelta(hours=8))


def valid_field_id(key):
    return (isinstance(key, str) and re.fullmatch(r"[a-z][a-z0-9_]*", key)
            and key not in {"date", "id", "constructor", "prototype"})


def load_fields(path):
    definitions = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(definitions, list):
        raise ValueError("fields.json 应为字段数组")
    fields = {}
    for item in definitions:
        if not isinstance(item, dict):
            raise ValueError("字段定义应为对象")
        key = item.get("id")
        if not valid_field_id(key) or key in fields:
            raise ValueError("字段 ID 无效或重复")
        if not isinstance(item.get("label"), str) or not item["label"].strip():
            raise ValueError(f"{key} 缺少名称")
        kind = item.get("type")
        if kind not in ("time", "number", "integer", "choice", "text"):
            raise ValueError(f"{key} 的字段类型无效")
        if kind == "choice" and (not isinstance(item.get("options"), list) or not item["options"]
                                 or not all(isinstance(v, str) and v.strip() for v in item["options"])):
            raise ValueError(f"{key} 需要非空字符串选项")
        if "active" in item and not isinstance(item["active"], bool):
            raise ValueError(f"{key} 的 active 应为布尔值")
        if "aggregate" in item and (kind not in ("integer", "number")
                                    or item["aggregate"] not in ("sum", "mean")):
            raise ValueError(f"{key} 的 aggregate 仅支持数值字段的 sum 或 mean")
        for bound in ("min", "max"):
            if bound in item and (type(item[bound]) not in (int, float)
                                  or not Decimal(str(item[bound])).is_finite()):
                raise ValueError(f"{key} 的范围无效")
        if "min" in item and "max" in item and item["min"] > item["max"]:
            raise ValueError(f"{key} 的最小值大于最大值")
        fields[key] = item
    return fields


def safe_text(value):
    if len(value) > 2000:
        raise ValueError("文字超过 2000 字")
    if "\x00" in value or re.search(r"[\ud800-\udfff]", value):
        raise ValueError("文字包含无效字符")
    # CSV quoting protects delimiters; a leading formula needs its own escape.
    if value.lstrip()[:1] in ("=", "+", "-", "@", "＝", "＋", "－", "＠"):
        return "'" + value
    return value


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
        return safe_text(value)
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


def field_value(definition, raw):
    if type(raw) not in (str, int, float):
        raise ValueError("字段值应为文字或数字")
    value = str(raw).strip()
    kind = definition["type"] if definition else None
    if kind == "time":
        return validated("wake_time", value)
    if kind == "choice" and value not in definition["options"]:
        raise ValueError("请使用配置中的选项")
    if kind in ("integer", "number"):
        pattern = r"-?[0-9]+" if kind == "integer" else r"-?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)"
        if len(value) > 32 or not re.fullmatch(pattern, value):
            raise ValueError("数字格式无效")
        number = Decimal(value)
        if ("min" in definition and number < Decimal(str(definition["min"]))) or (
                "max" in definition and number > Decimal(str(definition["max"]))):
            raise ValueError("数值超出范围")
        # Decimal.normalize uses the current precision and can round long inputs.
        canonical = format(number, "f")
        return canonical.rstrip("0").rstrip(".") if "." in canonical else canonical
    # Removed fields keep their historical columns and values, including negative numbers.
    if not definition and re.fullmatch(r"-[0-9]+(?:\.[0-9]+)?", value):
        return value
    return safe_text(value)


def parse_issue(issue, fields, previous=None):
    body = (issue.get("body") or "").strip()
    if not body.startswith(MARKER):
        return parse_form(body)
    try:
        entry = json.loads(body[len(MARKER):])
    except (ValueError, RecursionError):
        raise ValueError("记录正文的 JSON 格式无效") from None
    if not isinstance(entry, dict) or not isinstance(entry.get("date"), str):
        raise ValueError("需要记录对象和日期")
    values = {"date": validated("date", entry["date"])}
    kind = entry.get("type")
    record = {"type": kind, "values": values}
    if kind == "daily":
        if not isinstance(entry.get("values"), dict):
            raise ValueError("缺少每日记录项")
        historical_types = (previous or {}).get("field_types", {})
        field_types = {}
        for key, raw in entry["values"].items():
            if not valid_field_id(key):
                raise ValueError("记录项 ID 无效")
            if raw is None or (isinstance(raw, str) and not raw.strip()):
                continue
            definition = fields.get(key)
            if definition:
                field_types[key] = definition["type"]
            elif key in historical_types:
                # Keep the original normalization even if its definition was removed.
                kind_before = historical_types[key]
                field_types[key] = kind_before
                definition = {"type": "text" if kind_before == "choice" else kind_before}
            try:
                values[key] = field_value(definition, raw)
            except ValueError as error:
                raise ValueError(f"{key}：{error}") from None
        if len(values) == 1:
            raise ValueError("至少填写一项")
        if field_types:
            record["field_types"] = field_types
    elif kind == "journal":
        text = entry.get("text")
        if not isinstance(text, str) or not text.strip():
            raise ValueError("请填写日记内容")
        values["text"] = safe_text(text.strip())
    elif kind == "task":
        title = (issue.get("title") or "").strip()
        if not title:
            raise ValueError("请填写任务标题")
        values["title"] = safe_text(title)
    else:
        raise ValueError("记录类型无效")
    return record


def task_status(issue):
    if issue.get("state") != "closed":
        return {"status": "open", "closed_date": ""}
    closed_at = issue.get("closed_at")
    day = ""
    if closed_at:
        timestamp = datetime.fromisoformat(closed_at.replace("Z", "+00:00"))
        day = timestamp.astimezone(SHANGHAI).date().isoformat()
    status = "cancelled" if issue.get("state_reason") in ("not_planned", "duplicate") else "done"
    return {"status": status, "closed_date": day}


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


def rebuild(issues, owner_id, previous, fields=None):
    if fields is None:
        fields = load_fields(Path(__file__).resolve().parents[1] / "fields.json")
    records = {}
    warnings = []
    for issue in issues:
        if "pull_request" in issue or str(issue["user"]["id"]) != str(owner_id):
            continue
        number = str(int(issue["number"]))
        try:
            record = parse_issue(issue, fields, previous.get(number))
            if not record and number in previous:
                raise ValueError("原记录的表单标题已更改")
        except ValueError as error:
            # Preserve the last valid version when an edit is temporarily incomplete.
            warnings.append(f"#{number}：{error}")
            record = previous.get(number)
        if record:
            if record["type"] == "task":
                # Closing/reopening an Issue still applies during an invalid body edit.
                record = {**record, "values": {**record["values"], **task_status(issue)}}
            records[number] = record
    days = {}
    for number in sorted(records, key=int):
        record = records[number]
        values = record["values"]
        if record["type"] == "daily":
            days.setdefault(values["date"], {}).update(values)
    return records, [days[key] for key in sorted(days)], event_rows(records, "run"), warnings


def event_rows(records, kind):
    rows = [{"id": number, **record["values"]} for number, record in records.items()
            if record["type"] == kind]
    return sorted(rows, key=lambda row: (row["date"], int(row["id"])))


def daily_columns(fields, days):
    known = list(dict.fromkeys([*DAILY.values(), *fields]))
    historical = {key for day in days for key in day}.difference(known)
    return known + sorted(historical)


def write_csv(path, fields, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main():
    destination = Path("data")
    cache = Path(".github/record-state.json")
    previous = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
    fields = load_fields(Path("fields.json"))
    issues = owner_issues(os.environ["GITHUB_REPOSITORY"], os.environ["GH_TOKEN"])
    records, days, runs, warnings = rebuild(issues, os.environ["LOG_OWNER_ID"], previous, fields)
    tasks = event_rows(records, "task")
    journal = event_rows(records, "journal")
    write_csv(destination / "daily.csv", daily_columns(fields, days), days)
    write_csv(destination / "runs.csv", ["id", *RUN.values()], runs)
    write_csv(destination / "tasks.csv", TASK_FIELDS, tasks)
    write_csv(destination / "journal.csv", JOURNAL_FIELDS, journal)
    cache.write_text(json.dumps(records, sort_keys=True, ensure_ascii=False, indent=2) + "\n",
                     encoding="utf-8", newline="\n")
    for warning in warnings:
        print(f"::warning::{warning}", file=sys.stderr)
    summary = f"已汇总 {len(days)} 个日期、{len(runs)} 次跑步、{len(tasks)} 个任务、{len(journal)} 篇日记。"
    if warnings:
        summary += "\n\n以下记录需要修正；已有有效版本会暂时保留。\n\n"
        summary += "\n".join("- " + warning for warning in warnings)
    print(summary)
    if summary_path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary_path, "a", encoding="utf-8") as output:
            print(summary, file=output)


if __name__ == "__main__":
    main()
