from datetime import datetime, timezone

RUBRICS = {
    "Founding Engineer": (
        ("Technical depth", "Look for a concrete system, technical trade-off, or debugging example."),
        ("Ownership", "Look for a decision the applicant led from problem to outcome."),
        ("Product judgment", "Look for a connection between an engineering choice and a user need."),
    ),
    "Product Designer": (
        ("Design craft", "Look for a considered interaction, design system, or accessible design decision."),
        ("Research practice", "Look for an example of evidence informing a design change."),
        ("Communication", "Look for a clear explanation of a choice and its constraints."),
    ),
    "Growth Associate": (
        ("Experiment design", "Look for a hypothesis and a measurable test."),
        ("Analytical reasoning", "Look for relevant metrics and how the applicant interpreted them."),
        ("Execution", "Look for a result the applicant helped deliver from idea to launch."),
    ),
}

RATINGS = ("Unclear", "Some evidence", "Strong evidence")
RECOMMENDATIONS = ("Advance", "Discuss", "Pass")


class ReviewError(ValueError):
    pass


class StaleReview(ReviewError):
    pass


def seed_rubrics(db):
    for job in db.execute("SELECT id, title FROM jobs"):
        for position, (title, prompt) in enumerate(RUBRICS.get(job["title"], ()), 1):
            db.execute("""
                INSERT INTO rubric_criteria (job_id, position, title, prompt)
                VALUES (?, ?, ?, ?) ON CONFLICT (job_id, position) DO NOTHING
            """, (job["id"], position, title, prompt))


def payload(db):
    return {
        "rubricCriteria": [dict(row) for row in db.execute(
            "SELECT * FROM rubric_criteria ORDER BY job_id, position")],
        "reviewedIds": [row[0] for row in db.execute("SELECT application_id FROM reviews")],
        "reviewRatings": RATINGS,
        "reviewRecommendations": RECOMMENDATIONS,
    }


def scorecard(db, application_id):
    row = db.execute("SELECT * FROM reviews WHERE application_id = ?", (application_id,)).fetchone()
    if row is None:
        return None
    return {
        **dict(row),
        "answers": [dict(answer) for answer in db.execute("""
            SELECT criterion_id, rating, evidence FROM review_answers
            WHERE application_id = ? ORDER BY criterion_id
        """, (application_id,))],
    }


def save(db, app, data, saved_at):
    criteria = {row[0] for row in db.execute(
        "SELECT id FROM rubric_criteria WHERE job_id = ?", (app["job_id"],))}
    recommendation = data.get("recommendation")
    answers = data.get("answers")
    revision = data.get("revision")
    if (not criteria or recommendation not in RECOMMENDATIONS or type(revision) is not int
            or not isinstance(answers, list) or len(answers) != len(criteria)):
        raise ReviewError("Complete all criteria and select a recommendation.")
    clean = {}
    for answer in answers:
        if not isinstance(answer, dict):
            raise ReviewError("Complete all criteria and select a recommendation.")
        criterion = answer.get("criterionId")
        rating = answer.get("rating")
        evidence = answer.get("evidence")
        if (type(criterion) is not int or criterion not in criteria or criterion in clean
                or rating not in RATINGS or not isinstance(evidence, str)
                or not 1 <= len(evidence.strip()) <= 1000):
            raise ReviewError("Provide a rating and up to 1,000 characters of evidence for every criterion.")
        clean[criterion] = (rating, evidence.strip())

    application_id = app["id"]
    existing = scorecard(db, application_id)
    if revision != (existing["revision"] if existing else 0):
        raise StaleReview("This review changed in another tab. Reopen the application to view the latest version.")
    if not existing and db.execute("SELECT terminal FROM stages WHERE id = ?", (app["stage_id"],)).fetchone()[0]:
        raise ReviewError("Reopen this application before starting a review.")
    if existing and recommendation == existing["recommendation"] and clean == {
        answer["criterion_id"]: (answer["rating"], answer["evidence"]) for answer in existing["answers"]
    }:
        return None
    new_revision = revision + 1
    db.execute("""
        INSERT INTO reviews VALUES (?, ?, ?, ?)
        ON CONFLICT (application_id) DO UPDATE SET
          recommendation = excluded.recommendation,
          revision = excluded.revision,
          saved_at = excluded.saved_at
    """, (application_id, recommendation, new_revision, saved_at))
    db.executemany("""
        INSERT INTO review_answers VALUES (?, ?, ?, ?)
        ON CONFLICT (application_id, criterion_id) DO UPDATE SET
          rating = excluded.rating, evidence = excluded.evidence
    """, [(application_id, criterion, rating, evidence)
          for criterion, (rating, evidence) in clean.items()])
    return new_revision


def seed_examples(db):
    examples = {
        3: ("Discuss", (
            ("Some evidence", "The résumé lists distributed systems experience. Ask for an architecture example and the trade-offs."),
            ("Unclear", "The sample résumé does not describe a decision they owned end to end."),
            ("Unclear", "Ask how they connected a technical decision to a user outcome."),
        )),
        7: ("Discuss", (
            ("Some evidence", "The résumé lists Go, APIs, and observability. Ask what they instrumented and what changed."),
            ("Unclear", "The materials do not specify scope of ownership."),
            ("Unclear", "Ask for a product constraint that changed their implementation."),
        )),
    }
    for application_id, (recommendation, answers) in examples.items():
        app = db.execute("SELECT * FROM applications WHERE id = ?", (application_id,)).fetchone()
        criteria = db.execute(
            "SELECT id FROM rubric_criteria WHERE job_id = ? ORDER BY position", (app["job_id"],)
        )
        data = {
            "revision": 0,
            "recommendation": recommendation,
            "answers": [{"criterionId": row[0], "rating": rating, "evidence": evidence}
                        for row, (rating, evidence) in zip(criteria, answers)],
        }
        saved_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
        revision = save(db, app, data, saved_at)
        db.execute("""
            INSERT INTO activity (application_id, occurred_at, actor, kind, body)
            VALUES (?, ?, ?, 'review', ?)
        """, (application_id, saved_at, "Sample review", f"{recommendation} · Revision {revision}"))
