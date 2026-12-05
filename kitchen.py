from contextlib import closing
from datetime import datetime
from pathlib import Path
import re
import sqlite3
from uuid import uuid4


def init_inventory(database: Path):
    with closing(sqlite3.connect(database)) as conn, conn:
        conn.execute(
            "CREATE TABLE IF NOT EXISTS inventory "
            "(id TEXT PRIMARY KEY, name TEXT, added_date TEXT, expiry TEXT, status TEXT)"
        )


def read_inventory(database: Path) -> list[dict]:
    with closing(sqlite3.connect(database)) as conn:
        rows = conn.execute("SELECT id, name, added_date FROM inventory ORDER BY added_date DESC, rowid").fetchall()
    return [{"id": item_id, "name": name, "date": date} for item_id, name, date in rows]


def write_inventory(database: Path, records: list[dict], expected_ids=None):
    with closing(sqlite3.connect(database)) as conn, conn:
        conn.execute("BEGIN IMMEDIATE")
        if expected_ids is not None:
            current_ids = {row[0] for row in conn.execute("SELECT id FROM inventory")}
            if current_ids != expected_ids:
                return False
        conn.execute("DELETE FROM inventory")
        conn.executemany(
            "INSERT INTO inventory (id, name, added_date, expiry, status) VALUES (?, ?, ?, '5天', 'good')",
            [(record["id"], record["name"], record["date"]) for record in records],
        )
        return True


def freshness(added_at: str) -> int:
    try:
        added = datetime.strptime(added_at, "%Y-%m-%d %H:%M")
    except (TypeError, ValueError):
        return 100
    age = (datetime.now().replace(second=0, microsecond=0) - added).total_seconds()
    return max(0, min(100, int(100 - age * 100 / (5 * 86400))))


def update_records(names, keep, current):
    date_by_name = {item["name"]: item["date"] for item in current if item["name"] in keep}
    now = datetime.now().strftime("%Y-%m-%d %H:%M")
    return [{"id": uuid4().hex, "name": name, "date": date_by_name.get(name, now)} for name in names]


def parse_ingredients(text: str) -> list[str]:
    if match := re.match(r"^\s*(?:食材(?:清单)?|识别结果|图中(?:的)?食材(?:有)?|图片中的食材(?:有)?)\s*[：:]", text):
        text = text[match.end():]
    names = (part.strip(" \t-•*。") for part in re.split(r"[,，、;；\r\n]+", text))
    return list(dict.fromkeys(name for name in names if name))[:40]


def parse_recipes(text: str) -> list[dict]:
    fields = re.compile(r"(?:^|\n)\s*(?:[-*#]+\s*)?\*{0,2}(菜名|理由|做法)\s*\*{0,2}[：:]\s*\*{0,2}")
    recipes = []
    for section in re.split(r"(?m)^\s*-{3,}\s*$", text):
        matches = list(fields.finditer(section))
        values = {
            match.group(1): section[match.end():matches[i + 1].start() if i + 1 < len(matches) else len(section)].strip(" \n*")
            for i, match in enumerate(matches)
        }
        title, method = values.get("菜名", ""), values.get("做法", "")
        if not title or not method:
            continue
        steps = [line.strip(" \t-*•") for line in re.split(r"\n+|(?=\s+\d+[.、)])", method)]
        steps = [re.sub(r"^\d+[.、)]\s*", "", line) for line in steps if line]
        recipes.append({"title": title.splitlines()[0][:60], "reason": values.get("理由", ""), "steps": steps})
    return recipes[:3]
