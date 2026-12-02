# Loagma Hiring

A local recruiting workspace for Loagma’s Founding Engineer take-home. Start in Applications to triage submissions, open a candidate to review their documents, and move them through the pipeline for their role.

## Run locally

Requires Python 3.10+ and a current browser. No packages or credentials are needed.

```sh
python3 server.py
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). On Windows, use `py -3 server.py` if the command is `py`. The first launch creates `data/hiring.sqlite3` with sample records and PDFs. Changes persist across restarts. For a separate demo database without touching your existing data, run `python3 server.py --port 8001 --database data/demo.sqlite3`.

## Review flow

1. Filter for **Founding Engineer** or press **/** to search. The tabs open New, In progress, and Follow-ups queues. Role, stage, and tag filters combine with the active queue.
2. Open **Aarav Mehta** or **Kabir Sharma**. Review the PDF and cover letter, add an internal note or tag, and set a follow-up date.
3. Update the stage and look in **Activity** for the previous stage, new stage, actor, and time.
4. Select applications from one role to move them together. Export the current filtered list to CSV, including matching rows on later pages.
5. Open **Pipeline** to see the role’s stages laid out as columns. Switch from Engineering to Design to see how the review stage differs.

## Data model

- **Applicant → application.** Contact fields belong to the applicant. Cover letter, résumé, stage, and follow-up belong to the application so two applications from the same person can progress independently.
- **Job → stage.** Ordered stages belong to the job. A composite foreign key prevents an application from using a stage from another job.
- **Application → activity and tags.** Activity is append-only and records stage changes, notes, follow-ups, and tag changes. Stage changes and activity entries commit in a single SQLite transaction. Bulk moves validate the full selection before any record changes.

`schema.sql` defines the relationships. `seed.py` provides fictional submissions and their sample PDFs. `server.py` implements the local JSON API. `static/` contains the browser UI. [ASSUMPTIONS.md](ASSUMPTIONS.md) records the boundaries of the demo.

## With more time

Connect a validated intake endpoint to the careers form. A stable submission ID would let the server safely handle form retries while preserving separate applications to different roles.

## Structured review

Open **Review Desk** from the inbox. Choose a role and open **Review next** to start its oldest unreviewed application. A scorecard asks for a rating and supporting evidence per criterion, then records the recruiter's recommendation. Save it to refresh the queue and add a revision entry to Activity. **Compare scorecards** aligns two newly saved or seeded scorecards for one role. Fresh workspaces include two examples under Founding Engineer.

The review tables are additive. Existing local databases pick up the role rubrics on startup. The API validates answers against the application's role and commits the scorecard, evidence, and activity entry together. A revision check rejects stale saves.
