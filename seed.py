from datetime import date, datetime, timedelta, timezone


def timestamp():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sample_pdf(name, email, skills, role):
    lines = [
        ("Fictional sample resume", 12), (name, 26), (email, 12),
        (role, 16), ("Relevant experience", 15), (skills, 12),
        ("Provided for the Loagma hiring workspace demo.", 12),
    ]
    content = ["BT"]
    for index, (line, size) in enumerate(lines):
        escaped = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        content.append(f"/F1 {size} Tf 1 0 0 1 64 {725 - 39 * index} Tm ({escaped}) Tj")
    stream = ("\n".join([*content, "ET"]) + "\n").encode("ascii")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        f"<< /Length {len(stream)} >>\nstream\n".encode() + stream + b"endstream",
    ]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(f"{number} 0 obj\n".encode() + body + b"\nendobj\n")
    xref = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for offset in offsets:
        pdf.extend(f"{offset:010d} 00000 n \n".encode())
    pdf.extend(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(pdf)


def seed(db):
    jobs = [(1, "Founding Engineer", "Engineering"), (2, "Product Designer", "Design"), (3, "Growth Associate", "Growth")]
    db.executemany("INSERT INTO jobs VALUES (?, ?, ?)", jobs)
    for job_id, specialty in [(1, "Technical round"), (2, "Portfolio review"), (3, "Case study")]:
        stages = [
            ("New", "blue", 0), ("Shortlisted", "purple", 0), (specialty, "amber", 0),
            ("Interview", "teal", 0), ("Offer", "green", 0), ("Hired", "green", 1), ("Declined", "gray", 1),
        ]
        db.executemany(
            "INSERT INTO stages VALUES (?, ?, ?, ?, ?, ?)",
            [(job_id * 10 + order, job_id, label, order, tone, terminal)
             for order, (label, tone, terminal) in enumerate(stages)],
        )
    db.executemany("INSERT INTO tags VALUES (?, ?)", enumerate(["Priority", "Referred", "Strong portfolio", "Check availability", "Remote"], 1))
    people = [
        ("Aarav Mehta", 1, 0, "TypeScript, React, PostgreSQL", [1], 0),
        ("Isha Rao", 2, 1, "Product research, design systems, prototyping", [3], None),
        ("Kabir Sharma", 1, 2, "Python, FastAPI, distributed systems", [2], -1),
        ("Ananya Patel", 1, 0, "React, Node.js, accessibility", [5], None),
        ("Dev Kapoor", 3, 3, "Lifecycle marketing, analytics, experimentation", [], 2),
        ("Meera Iyer", 2, 0, "Interaction design, Figma, motion design", [3], None),
        ("Rohan Verma", 1, 1, "Go, APIs, observability", [1, 2], None),
        ("Naina Shah", 1, 0, "Next.js, TypeScript, testing infrastructure", [], None),
        ("Arjun Sen", 3, 0, "Growth strategy, content, SQL", [], None),
        ("Leela Das", 2, 3, "Prototyping, user interviews, service design", [4], 0),
        ("Vikram Joshi", 1, 4, "PostgreSQL, Python, data modeling", [], None),
        ("Tara Nair", 1, 6, "React, CSS, design tokens", [], None),
        ("Sana Khan", 3, 5, "Customer research, CRM, web analytics", [], None),
        ("Aarav Mehta", 3, 0, "TypeScript, React, PostgreSQL", [], None),
    ]
    for index, (name, job, stage, skills, tags, follow) in enumerate(people, 1):
        email = name.lower().replace(" ", ".") + "@example.com"
        phone = f"+1 202-555-{100 + next(i for i, p in enumerate(people, 1) if p[0] == name):04d}"
        db.execute("INSERT OR IGNORE INTO applicants (name,email,phone) VALUES (?,?,?)", (name,email,phone))
        person = db.execute("SELECT id FROM applicants WHERE email=?", (email,)).fetchone()[0]
        applied = (datetime.now(timezone.utc) - timedelta(hours=12 * index)).isoformat(timespec="seconds")
        due = (date.today() + timedelta(days=follow)).isoformat() if follow is not None else None
        role = jobs[job - 1][1]
        cover = f"I’m applying for {role}. My recent work involved {skills.lower()}. I’d like to share how I approach early product decisions and work with a small team." if index % 3 else None
        db.execute("INSERT INTO applications VALUES (?,?,?,?,?,?,?)", (index,person,job,job*10+stage,applied,cover,due))
        db.execute("INSERT INTO resumes VALUES (?,?,?)", (index, name.lower().replace(" ", "-")+"-resume.pdf", sample_pdf(name,email,skills,role)))
        db.execute("INSERT INTO activity (application_id,occurred_at,actor,kind) VALUES (?,?,?,?)", (index,applied,"Careers form","submitted"))
        if stage:
            moved = (datetime.fromisoformat(applied) + timedelta(hours=3)).isoformat(timespec="seconds")
            db.execute("INSERT INTO activity (application_id,occurred_at,actor,kind,from_stage,to_stage) VALUES (?,?,?,?,?,?)",
                       (index,moved,"Local recruiter","stage",job*10,job*10+stage))
        db.executemany("INSERT INTO application_tags VALUES (?,?)", [(index, tag) for tag in tags])
    db.execute("INSERT INTO activity (application_id,occurred_at,actor,kind,body) VALUES (?,?,?,?,?)",
               (3,timestamp(),"Local recruiter","note","Ask about the rollout and monitoring strategy in the technical round."))
