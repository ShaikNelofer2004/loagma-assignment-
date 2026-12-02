import argparse
from contextlib import closing, contextmanager
from datetime import date
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import urlsplit

import reviews
from seed import seed, timestamp

ROOT = Path(__file__).resolve().parent
ACTOR = "Local recruiter"
ASSETS = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/review-desk.js": ("review-desk.js", "text/javascript; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/styles.css": ("styles.css", "text/css; charset=utf-8"),
}


class RequestError(ValueError):
    def __init__(self, message, status=HTTPStatus.BAD_REQUEST):
        super().__init__(message)
        self.status = status


@contextmanager
def connect(path):
    with closing(sqlite3.connect(path, timeout=5)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        yield db


def rows(db, sql, args=()):
    return [dict(row) for row in db.execute(sql, args)]


def workspace(db):
    return {
        **reviews.payload(db),
        "jobs": rows(db, "SELECT * FROM jobs ORDER BY id"),
        "stages": rows(db, "SELECT * FROM stages ORDER BY job_id, position"),
        "tags": rows(db, "SELECT * FROM tags ORDER BY id"),
        "applicationTags": rows(db, "SELECT * FROM application_tags ORDER BY tag_id"),
        "applications": rows(db, """
            SELECT a.id, a.job_id, a.stage_id, a.applied_at, a.follow_up,
                   p.name, p.email, p.phone, r.filename
              FROM applications a
              JOIN applicants p ON p.id = a.applicant_id
              JOIN resumes r ON r.application_id = a.id
             ORDER BY a.applied_at DESC, a.id DESC
        """),
    }


def require_application(db, application_id):
    application = db.execute("SELECT * FROM applications WHERE id = ?", (application_id,)).fetchone()
    if application is None:
        raise RequestError("Application not found.", HTTPStatus.NOT_FOUND)
    return application


def detail(db, application_id):
    application = require_application(db, application_id)
    return {
        "id": application_id,
        "coverLetter": application["cover_letter"],
        "scorecard": reviews.scorecard(db, application_id),
        "activity": rows(db, """
            SELECT e.id, e.occurred_at, e.actor, e.kind, e.body,
                   old.name AS from_stage, new.name AS to_stage
              FROM activity e
              LEFT JOIN stages old ON old.id = e.from_stage
              LEFT JOIN stages new ON new.id = e.to_stage
             WHERE e.application_id = ?
             ORDER BY e.occurred_at DESC, e.id DESC
        """, (application_id,)),
    }


def record(db, application_id, kind, body=None, from_stage=None, to_stage=None):
    db.execute("""
        INSERT INTO activity (application_id, occurred_at, actor, kind, body, from_stage, to_stage)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (application_id, timestamp(), ACTOR, kind, body, from_stage, to_stage))


def move(db, data):
    ids = data.get("ids")
    stage_id = data.get("stageId")
    if (not isinstance(ids, list) or not 1 <= len(ids) <= 200
            or any(type(value) is not int for value in ids) or type(stage_id) is not int):
        raise RequestError("Select applications and a destination stage.")
    stage = db.execute("SELECT * FROM stages WHERE id = ?", (stage_id,)).fetchone()
    if stage is None:
        raise RequestError("Destination stage not found.")
    applications = [require_application(db, item) for item in dict.fromkeys(ids)]
    if any(app["job_id"] != stage["job_id"] for app in applications):
        raise RequestError("Select applications from the same role to change stages.")
    changed = 0
    for app in applications:
        if app["stage_id"] != stage_id:
            db.execute("UPDATE applications SET stage_id = ? WHERE id = ?", (stage_id, app["id"]))
            record(db, app["id"], "stage", from_stage=app["stage_id"], to_stage=stage_id)
            changed += 1
    return {"changed": changed}


def update(db, application_id, action, data):
    app = require_application(db, application_id)
    if action == "review":
        try:
            revision = reviews.save(db, app, data, timestamp())
        except reviews.StaleReview as error:
            raise RequestError(str(error), HTTPStatus.CONFLICT) from error
        except reviews.ReviewError as error:
            raise RequestError(str(error)) from error
        if revision is not None:
            record(db, application_id, "review", f'{data["recommendation"]} · Revision {revision}')
    elif action == "notes":
        note = data.get("text")
        if not isinstance(note, str) or not 1 <= len(note.strip()) <= 2000:
            raise RequestError("Enter a note between 1 and 2,000 characters.")
        record(db, application_id, "note", note.strip())
    elif action == "follow-up":
        value = data.get("date")
        if value is not None:
            if not isinstance(value, str) or re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value) is None:
                raise RequestError("Enter a date in YYYY-MM-DD format.")
            try:
                date.fromisoformat(value)
            except ValueError as error:
                raise RequestError("Enter a valid follow-up date.") from error
        if app["follow_up"] != value:
            db.execute("UPDATE applications SET follow_up = ? WHERE id = ?", (value, application_id))
            record(db, application_id, "follow-up", value)
    elif action == "tags":
        tag_id = data.get("tagId")
        active = data.get("active")
        if type(tag_id) is not int or type(active) is not bool:
            raise RequestError("Select a tag.")
        tag = db.execute("SELECT name FROM tags WHERE id = ?", (tag_id,)).fetchone()
        if tag is None:
            raise RequestError("Tag not found.")
        if active:
            result = db.execute("INSERT OR IGNORE INTO application_tags VALUES (?, ?)", (application_id, tag_id))
        else:
            result = db.execute("DELETE FROM application_tags WHERE application_id = ? AND tag_id = ?", (application_id, tag_id))
        if result.rowcount:
            record(db, application_id, "tag-added" if active else "tag-removed", tag["name"])
    return detail(db, application_id)


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, body, content_type, disposition=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; frame-ancestors 'self'; base-uri 'none'")
        if disposition:
            self.send_header("Content-Disposition", disposition)
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, body, status=200):
        self.respond(status, json.dumps(body).encode(), "application/json; charset=utf-8")

    def json_body(self):
        if self.headers.get_content_type() != "application/json":
            raise RequestError("Send an application/json request.")
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 1 <= length <= 65536:
                raise ValueError
            data = json.loads(self.rfile.read(length))
        except (ValueError, UnicodeError) as error:
            raise RequestError("Invalid request body.") from error
        if not isinstance(data, dict):
            raise RequestError("Expected a JSON object.")
        return data

    def do_GET(self):
        self.dispatch()

    def do_POST(self):
        self.dispatch()

    def dispatch(self):
        try:
            path = urlsplit(self.path).path
            if self.command == "GET" and path in ASSETS:
                filename, content_type = ASSETS[path]
                self.respond(200, (ROOT / "static" / filename).read_bytes(), content_type)
                return
            with connect(self.server.database) as db:
                if self.command == "GET":
                    self.read_api(db, path)
                else:
                    result = self.write_api(db, path)
            if self.command == "POST":
                self.send_json(result)
        except RequestError as error:
            self.send_json({"error": str(error)}, error.status)
        except sqlite3.OperationalError:
            self.log_error("SQLite operation failed")
            self.send_json({"error": "The workspace could not complete the request. Try again."}, 503)

    def read_api(self, db, path):
        if path == "/api/workspace":
            db.execute("BEGIN")
            self.send_json(workspace(db))
            return
        match = re.fullmatch(r"/api/applications/([0-9]{1,16})(/resume)?", path)
        if match:
            application_id = int(match[1])
            if match[2]:
                resume = db.execute("SELECT * FROM resumes WHERE application_id = ?", (application_id,)).fetchone()
                if resume:
                    self.respond(200, resume["pdf"], "application/pdf", f'inline; filename="{resume["filename"]}"')
                    return
            else:
                db.execute("BEGIN")
                self.send_json(detail(db, application_id))
                return
        raise RequestError("This page could not be found.", HTTPStatus.NOT_FOUND)

    def write_api(self, db, path):
        match = re.fullmatch(r"/api/applications/([0-9]{1,16})/(notes|follow-up|tags|review)", path)
        if path != "/api/stage" and not match:
            raise RequestError("This action could not be found.", HTTPStatus.NOT_FOUND)
        data = self.json_body()
        db.execute("BEGIN IMMEDIATE")
        if path == "/api/stage":
            return move(db, data)
        return update(db, int(match[1]), match[2], data)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--database", type=Path, default=ROOT / "data" / "hiring.sqlite3")
    args = parser.parse_args()
    args.database.parent.mkdir(parents=True, exist_ok=True)
    with connect(args.database) as db:
        db.executescript((ROOT / "schema.sql").read_text(encoding="utf-8"))
        db.execute("BEGIN IMMEDIATE")
        fresh = db.execute("SELECT id FROM jobs LIMIT 1").fetchone() is None
        if fresh:
            seed(db)
        reviews.seed_rubrics(db)
        if fresh:
            reviews.seed_examples(db)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.database = args.database
        print(f"Loagma Hiring is ready at http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
