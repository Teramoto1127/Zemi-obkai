#!/usr/bin/env python3
"""石橋研 OB・OG会 幹事支援アプリ - SQLite版サーバー

Python標準ライブラリのみで動作します（追加インストール不要・課金なし）。
起動:  python3 server.py          -> http://127.0.0.1:8000
環境変数: HOST (既定 127.0.0.1), PORT (既定 8000), KANJI_DB (DBファイルの場所)
データは SQLite ファイル (既定: このファイルと同じ場所の data.db) に保存されます。
"""
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

BASE = Path(__file__).resolve().parent
STATIC = BASE / "static"
DB_PATH = Path(os.environ.get("KANJI_DB", BASE / "data.db"))
PBKDF2_ROUNDS = 120_000
SESSION_DAYS = 30

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  grad_year INTEGER NOT NULL,
  group_no INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event TEXT NOT NULL,
  title TEXT NOT NULL,
  due TEXT,
  assignee TEXT,
  done INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  name TEXT NOT NULL,
  grad_year INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  ob TEXT NOT NULL,
  party TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  author_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS roster (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  grad_year INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
"""

SEED_TASKS = [
    ("懇親会", "ロハスカフェの予約", "2026-11-20", "幹事年"),
    ("懇親会", "案内の送付", "2026-11-25", "幹事年"),
    ("懇親会", "出欠締切・未回答者へ再通知", "2026-12-05", "幹事年"),
    ("懇親会", "役割分担（設営・司会・会計）を決める", "2026-12-10", "永久幹事"),
    ("懇親会", "当日：受付・進行（19:00〜21:00）", "2026-12-19", "幹事年"),
    ("懇親会", "会計報告と反省会で引き継ぎ入力", "2026-12-26", "幹事年"),
    ("OB会", "ロハスカフェの予約", "2027-07-20", "幹事年"),
    ("OB会", "案内の送付", "2027-07-25", "幹事年"),
    ("OB会", "出欠締切・未回答者へ再通知", "2027-09-01", "幹事年"),
    ("OB会", "当日運営と会計報告", "2027-09-15", "幹事年"),
]
SEED_NOTES = [
    ("会場情報", "ロハスカフェ", "予約方法・連絡先・注意点はここに記録する（試作では実在の連絡先は入れていません）。前回は早めの予約が安心でした。"),
    ("案内文テンプレート", "懇親会の案内文", "OB・OGの皆さまへ。今年度の懇親会を12月に開催します。出欠はリンクからご回答ください。締切：○月○日"),
    ("反省点", "記入例", "懇親会の反省会で入力すると、そのまま次年度の幹事への引き継ぎになります。"),
]
SEED_ROSTER = [("サンプル 一郎", 2015), ("サンプル 花", 2020), ("サンプル 健", 2025)]


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db():
    with db() as c:
        c.executescript(SCHEMA)
        # 旧形式（入学年＋修業年数で登録）からの移行：卒業年とグループはそのまま引き継ぐ
        cols = [r["name"] for r in c.execute("PRAGMA table_info(users)")]
        if "enroll_year" in cols:
            c.execute("PRAGMA foreign_keys=OFF")
            c.execute("CREATE TABLE users_new (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL,"
                      " email TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL,"
                      " grad_year INTEGER NOT NULL, group_no INTEGER NOT NULL,"
                      " role TEXT NOT NULL DEFAULT 'member', created_at TEXT NOT NULL)")
            c.execute("INSERT INTO users_new(id,name,email,pass_hash,salt,grad_year,group_no,role,created_at)"
                      " SELECT id,name,email,pass_hash,salt,grad_year,group_no,role,created_at FROM users")
            c.execute("DROP TABLE users")
            c.execute("ALTER TABLE users_new RENAME TO users")
            c.execute("PRAGMA foreign_keys=ON")
        if c.execute("SELECT COUNT(*) FROM tasks").fetchone()[0] == 0:
            c.executemany("INSERT INTO tasks(event,title,due,assignee) VALUES (?,?,?,?)", SEED_TASKS)
        if c.execute("SELECT COUNT(*) FROM notes").fetchone()[0] == 0:
            now = datetime.now(timezone.utc).isoformat()
            c.executemany("INSERT INTO notes(category,title,body,created_at) VALUES (?,?,?,?)",
                          [(a, b, d, now) for a, b, d in SEED_NOTES])
        if c.execute("SELECT COUNT(*) FROM roster").fetchone()[0] == 0:
            c.executemany("INSERT INTO roster(name,grad_year) VALUES (?,?)", SEED_ROSTER)
        c.execute("INSERT OR IGNORE INTO settings(key,value) VALUES ('anchor_year','2027')")
        c.execute("INSERT OR IGNORE INTO settings(key,value) VALUES ('anchor_remainder','0')")


def hash_password(password: str, salt_hex: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt_hex), PBKDF2_ROUNDS).hex()


def public_user(row):
    return {"id": row["id"], "name": row["name"], "gradYear": row["grad_year"],
            "group": row["group_no"], "role": row["role"]}


class Handler(BaseHTTPRequestHandler):
    server_version = "KanjiApp/1.0"

    # ---------- helpers ----------
    def send_json(self, obj, status=200, cookie=None):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length == 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def session_user(self):
        cookie = SimpleCookie(self.headers.get("Cookie") or "")
        if "session" not in cookie:
            return None
        token = cookie["session"].value
        with db() as c:
            row = c.execute(
                "SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id "
                "WHERE s.token=? AND s.expires_at>?", (token, datetime.now(timezone.utc).isoformat())).fetchone()
        return row

    def make_session(self, user_id):
        token = secrets.token_urlsafe(32)
        expires = datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)
        with db() as c:
            c.execute("INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,?)",
                      (token, user_id, expires.isoformat()))
        return f"session={token}; Path=/; HttpOnly; SameSite=Lax; Max-Age={SESSION_DAYS*86400}"

    def require_login(self):
        user = self.session_user()
        if user is None:
            self.send_json({"error": "ログインが必要です"}, 401)
        return user

    # ---------- routing ----------
    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/state":
            return self.api_state()
        if path == "/api/me":
            user = self.session_user()
            return self.send_json({"user": public_user(user) if user else None})
        return self.serve_static(path)

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            data = self.read_json()
        except Exception:
            return self.send_json({"error": "JSONが不正です"}, 400)
        routes = {
            "/api/register": self.api_register,
            "/api/login": self.api_login,
            "/api/logout": self.api_logout,
            "/api/tasks": self.api_task_add,
            "/api/tasks/toggle": self.api_task_toggle,
            "/api/tasks/delete": self.api_task_delete,
            "/api/responses": self.api_response_add,
            "/api/notes": self.api_note_add,
            "/api/settings": self.api_settings,
        }
        handler = routes.get(path)
        if handler is None:
            return self.send_json({"error": "not found"}, 404)
        return handler(data)

    def serve_static(self, path):
        if path == "/":
            path = "/index.html"
        target = (STATIC / path.lstrip("/")).resolve()
        if not str(target).startswith(str(STATIC.resolve())) or not target.is_file():
            return self.send_json({"error": "not found"}, 404)
        types = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
                 ".js": "text/javascript; charset=utf-8"}
        body = target.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", types.get(target.suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    # ---------- API ----------
    def api_state(self):
        with db() as c:
            tasks = [dict(r) | {"done": bool(r["done"])} for r in c.execute("SELECT * FROM tasks ORDER BY due, id")]
            responses = [{"id": r["id"], "name": r["name"], "gradYear": r["grad_year"], "count": r["count"],
                          "ob": r["ob"], "party": r["party"]} for r in c.execute("SELECT * FROM responses ORDER BY id")]
            notes = [dict(r) for r in c.execute("SELECT id,category,title,body FROM notes ORDER BY id")]
            roster = [{"name": r["name"], "gradYear": r["grad_year"]} for r in c.execute("SELECT * FROM roster ORDER BY grad_year")]
            users = [public_user(r) for r in c.execute("SELECT * FROM users ORDER BY grad_year")]
            settings = {r["key"]: r["value"] for r in c.execute("SELECT * FROM settings")}
        me = self.session_user()
        self.send_json({
            "tasks": tasks, "responses": responses, "notes": notes, "roster": roster,
            "users": [{"name": u["name"], "gradYear": u["gradYear"], "group": u["group"]} for u in users],
            "anchor": {"year": int(settings.get("anchor_year", 2027)),
                       "remainder": int(settings.get("anchor_remainder", 0))},
            "me": public_user(me) if me else None,
        })

    def api_register(self, data):
        name = str(data.get("name", "")).strip()
        email = str(data.get("email", "")).strip().lower()
        password = str(data.get("password", ""))
        try:
            grad_year = int(data.get("gradYear"))
        except (TypeError, ValueError):
            return self.send_json({"error": "卒業年を入力してください"}, 400)
        if not name or not email or len(password) < 6:
            return self.send_json({"error": "名前・メール・6文字以上のパスワードが必要です"}, 400)
        group_no = ((grad_year % 5) + 5) % 5     # グループ = 卒業年を5で割った余り
        salt = secrets.token_hex(16)
        with db() as c:
            if c.execute("SELECT 1 FROM users WHERE email=?", (email,)).fetchone():
                return self.send_json({"error": "そのメールアドレスは登録済みです"}, 409)
            cur = c.execute(
                "INSERT INTO users(name,email,pass_hash,salt,grad_year,group_no,created_at)"
                " VALUES (?,?,?,?,?,?,?)",
                (name, email, hash_password(password, salt), salt,
                 grad_year, group_no, datetime.now(timezone.utc).isoformat()))
            user_id = cur.lastrowid
        cookie = self.make_session(user_id)
        self.send_json({"user": {"id": user_id, "name": name,
                                 "gradYear": grad_year, "group": group_no, "role": "member"}}, 201, cookie)

    def api_login(self, data):
        email = str(data.get("email", "")).strip().lower()
        password = str(data.get("password", ""))
        with db() as c:
            row = c.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        if row is None or not hmac.compare_digest(hash_password(password, row["salt"]), row["pass_hash"]):
            return self.send_json({"error": "メールアドレスかパスワードが違います"}, 401)
        cookie = self.make_session(row["id"])
        self.send_json({"user": public_user(row)}, 200, cookie)

    def api_logout(self, data):
        cookie = SimpleCookie(self.headers.get("Cookie") or "")
        if "session" in cookie:
            with db() as c:
                c.execute("DELETE FROM sessions WHERE token=?", (cookie["session"].value,))
        self.send_json({"ok": True}, 200, "session=; Path=/; HttpOnly; Max-Age=0")

    def api_task_add(self, data):
        if self.require_login() is None:
            return
        with db() as c:
            cur = c.execute("INSERT INTO tasks(event,title,due,assignee) VALUES (?,?,?,?)",
                            (str(data.get("event", "懇親会")), str(data.get("title", "")).strip(),
                             str(data.get("due", "")), str(data.get("assignee", ""))))
        self.send_json({"id": cur.lastrowid}, 201)

    def api_task_toggle(self, data):
        if self.require_login() is None:
            return
        with db() as c:
            c.execute("UPDATE tasks SET done=? WHERE id=?", (1 if data.get("done") else 0, int(data.get("id"))))
        self.send_json({"ok": True})

    def api_task_delete(self, data):
        if self.require_login() is None:
            return
        with db() as c:
            c.execute("DELETE FROM tasks WHERE id=?", (int(data.get("id")),))
        self.send_json({"ok": True})

    def api_response_add(self, data):  # 出欠はログイン不要（案内リンクから回答）
        name = str(data.get("name", "")).strip()
        if not name:
            return self.send_json({"error": "名前が必要です"}, 400)
        me = self.session_user()
        with db() as c:
            cur = c.execute(
                "INSERT INTO responses(user_id,name,grad_year,count,ob,party,created_at) VALUES (?,?,?,?,?,?,?)",
                (me["id"] if me else None, name, int(data.get("gradYear") or 0),
                 int(data.get("count") or 1), str(data.get("ob", "未定")), str(data.get("party", "未定")),
                 datetime.now(timezone.utc).isoformat()))
        self.send_json({"id": cur.lastrowid}, 201)

    def api_note_add(self, data):
        user = self.require_login()
        if user is None:
            return
        with db() as c:
            cur = c.execute("INSERT INTO notes(category,title,body,author_id,created_at) VALUES (?,?,?,?,?)",
                            (str(data.get("category", "その他")), str(data.get("title", "")).strip(),
                             str(data.get("body", "")).strip(), user["id"],
                             datetime.now(timezone.utc).isoformat()))
        self.send_json({"id": cur.lastrowid}, 201)

    def api_settings(self, data):
        if self.require_login() is None:
            return
        with db() as c:
            c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('anchor_year',?)", (str(int(data["anchorYear"])),))
            c.execute("INSERT OR REPLACE INTO settings(key,value) VALUES ('anchor_remainder',?)", (str(int(data["anchorRemainder"])),))
        self.send_json({"ok": True})

    def log_message(self, fmt, *args):
        pass  # 静かにする


if __name__ == "__main__":
    init_db()
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8000"))
    print(f"幹事支援アプリ（SQLite版）: http://{host}:{port}  DB: {DB_PATH}")
    ThreadingHTTPServer((host, port), Handler).serve_forever()
