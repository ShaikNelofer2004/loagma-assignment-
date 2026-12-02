CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL UNIQUE,
    team TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS stages (
    id INTEGER PRIMARY KEY,
    job_id INTEGER NOT NULL REFERENCES jobs(id),
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    tone TEXT NOT NULL,
    terminal INTEGER NOT NULL DEFAULT 0 CHECK (terminal IN (0, 1)),
    UNIQUE (job_id, position),
    UNIQUE (job_id, name),
    UNIQUE (job_id, id)
);
CREATE TABLE IF NOT EXISTS applicants (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    phone TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY,
    applicant_id INTEGER NOT NULL REFERENCES applicants(id),
    job_id INTEGER NOT NULL REFERENCES jobs(id),
    stage_id INTEGER NOT NULL,
    applied_at TEXT NOT NULL,
    cover_letter TEXT,
    follow_up TEXT,
    UNIQUE (applicant_id, job_id),
    FOREIGN KEY (job_id, stage_id) REFERENCES stages(job_id, id)
);
CREATE TABLE IF NOT EXISTS resumes (
    application_id INTEGER PRIMARY KEY REFERENCES applications(id),
    filename TEXT NOT NULL,
    pdf BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS application_tags (
    application_id INTEGER NOT NULL REFERENCES applications(id),
    tag_id INTEGER NOT NULL REFERENCES tags(id),
    PRIMARY KEY (application_id, tag_id)
);
CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id),
    occurred_at TEXT NOT NULL,
    actor TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT,
    from_stage INTEGER REFERENCES stages(id),
    to_stage INTEGER REFERENCES stages(id)
);
CREATE INDEX IF NOT EXISTS activity_by_application ON activity(application_id, id);

CREATE TABLE IF NOT EXISTS rubric_criteria (
    id INTEGER PRIMARY KEY,
    job_id INTEGER NOT NULL REFERENCES jobs(id),
    position INTEGER NOT NULL,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    UNIQUE (job_id, position)
);
CREATE TABLE IF NOT EXISTS reviews (
    application_id INTEGER PRIMARY KEY REFERENCES applications(id),
    recommendation TEXT NOT NULL CHECK (recommendation IN ('Advance', 'Discuss', 'Pass')),
    revision INTEGER NOT NULL CHECK (revision > 0),
    saved_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_answers (
    application_id INTEGER NOT NULL REFERENCES reviews(application_id),
    criterion_id INTEGER NOT NULL REFERENCES rubric_criteria(id),
    rating TEXT NOT NULL CHECK (rating IN ('Unclear', 'Some evidence', 'Strong evidence')),
    evidence TEXT NOT NULL,
    PRIMARY KEY (application_id, criterion_id)
);
