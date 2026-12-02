"use strict";

const desk = { role: "", mode: "queue", left: "", right: "", request: 0 };

function reviewQueue(role) {
  const reviewed = new Set(state.workspace.reviewedIds);
  return state.workspace.applications.filter((app) =>
    (!role || app.job_id === role) && !reviewed.has(app.id) && !stageFor(app.stage_id).terminal
    && criteriaFor(app.job_id).length > 0).reverse();
}

function criteriaFor(role) {
  return state.workspace.rubricCriteria.filter((criterion) => criterion.job_id === role);
}

function renderReviewEntry() {
  const count = reviewQueue().length;
  $("#review-entry-count").textContent = count
    ? `${count} open application${count === 1 ? "" : "s"} awaiting a scorecard.`
    : "All open applications with a rubric have a scorecard.";
  $("#review-entry").hidden = false;
}

function renderReviewDesk() {
  const { jobs, reviewedIds, applications } = state.workspace;
  if (!desk.role) desk.role = String(jobs[0]?.id ?? "");
  const role = Number(desk.role);
  const pending = reviewQueue(role);
  const reviewed = applications.filter((app) => app.job_id === role && reviewedIds.includes(app.id));
  $("#review-job").innerHTML = options(jobs.map((job) => [job.id, job.title]), "", desk.role);
  const total = reviewed.length + pending.length;
  $("#review-progress").innerHTML = `
    <h2>Review coverage</h2><strong class="progress-value">${reviewed.length}<span> / ${total}</span></strong>
    <progress aria-label="Scorecards completed" max="${Math.max(total, 1)}" value="${reviewed.length}"></progress>`;
  $("#review-side-counts").innerHTML = `<p><span>Awaiting review</span><strong>${pending.length}</strong></p>
    <p><span>Scorecards saved</span><strong>${reviewed.length}</strong></p>`;
  document.querySelectorAll("[data-review-mode]").forEach((button) =>
    button.setAttribute("aria-pressed", String(button.dataset.reviewMode === desk.mode)));
  const body = $("#review-body");
  if (desk.mode === "compare") {
    renderComparison(reviewed);
    return;
  }
  body.innerHTML = `<div class="review-heading"><div><h2>Awaiting review</h2><p>Oldest applications first</p></div>
    ${pending.length ? `<button class="button primary" data-review-open="${pending[0].id}">Review next</button>` : ""}</div>
    ${pending.length ? reviewList(pending, "Open scorecard") : '<p class="empty review-empty">No open applications awaiting review for this role.</p>'}
    <div class="review-heading completed-heading"><div><h2>Completed scorecards</h2><p>Reopen a scorecard to read or revise it.</p></div></div>
    ${reviewed.length ? reviewList(reviewed, "View scorecard") : '<p class="empty review-empty">No scorecards completed for this role yet.</p>'}`;
}

function reviewList(apps, action) {
  return `<ul class="review-list">${apps.map((app) => `
    <li><div class="review-person">${avatar(app)}<div><strong>${escape(app.name)}</strong>
      <small>Applied ${shortDate.format(new Date(app.applied_at))}</small></div></div>
      ${badge(stageFor(app.stage_id))}
      <button class="button secondary" data-review-open="${app.id}" aria-label="${action} for ${escape(app.name)}">${action}</button></li>`).join("")}</ul>`;
}

function renderComparison(reviewed) {
  const body = $("#review-body");
  if (reviewed.length < 2) {
    body.innerHTML = '<h2>Compare scorecards</h2><p class="empty review-empty">Save two scorecards for this role to compare them side by side.</p>';
    return;
  }
  if (!reviewed.some((app) => String(app.id) === desk.left)) desk.left = String(reviewed[0].id);
  if (!reviewed.some((app) => String(app.id) === desk.right) || desk.left === desk.right) {
    desk.right = String(reviewed.find((app) => String(app.id) !== desk.left).id);
  }
  body.innerHTML = `<div class="review-heading"><div><h2>Compare scorecards</h2>
    <p>See the evidence recorded under the same criteria.</p></div></div>
    <div class="compare-pickers">
      <label for="compare-left">First application<select id="compare-left">${compareOptions(reviewed, desk.left, desk.right)}</select></label>
      <label for="compare-right">Second application<select id="compare-right">${compareOptions(reviewed, desk.right, desk.left)}</select></label>
    </div><div id="compare-result" aria-live="polite"></div>`;
  renderComparisonResult();
}

function compareOptions(reviewed, current, other) {
  return options(reviewed.filter((app) => String(app.id) !== other).map((app) => [app.id, app.name]), "", current);
}

async function renderComparisonResult() {
  const container = $("#compare-result");
  const current = ++desk.request;
  const ids = [Number(desk.left), Number(desk.right)];
  container.innerHTML = '<p class="subtle compare-message">Loading scorecards…</p>';
  try {
    const details = await Promise.all(ids.map((id) => api(`/api/applications/${id}`)));
    if (current !== desk.request || !container.isConnected) return;
    const apps = ids.map(appFor);
    const scores = details.map((detail) => detail.scorecard);
    const criteria = criteriaFor(apps[0].job_id);
    container.innerHTML = `<div class="compare-table"><table>
      <thead><tr><th scope="col">Criteria</th>${apps.map((app) => `<th scope="col">${escape(app.name)}</th>`).join("")}</tr></thead>
      <tbody>${criteria.map((criterion) => `<tr><th scope="row">${escape(criterion.title)}</th>
        ${scores.map((score) => compareAnswer(score, criterion.id)).join("")}</tr>`).join("")}
      <tr><th scope="row">Recommendation</th>
        ${scores.map((score) => `<td><strong>${escape(score?.recommendation || "Unavailable")}</strong></td>`).join("")}</tr></tbody>
    </table></div>`;
  } catch (error) {
    if (current === desk.request && container.isConnected) {
      container.textContent = error.message;
    }
  }
}

function compareAnswer(score, criterionId) {
  const answer = score?.answers.find((item) => item.criterion_id === criterionId);
  if (!answer) return '<td class="subtle">No recorded evidence</td>';
  return `<td><span class="rating-label">${escape(answer.rating)}</span><p>${escape(answer.evidence)}</p></td>`;
}

function scorecardForm(app, detail) {
  const criteria = criteriaFor(app.job_id);
  if (!criteria.length) return '<p class="empty">This role has no review rubric.</p>';
  const saved = detail.scorecard;
  if (!saved && stageFor(app.stage_id).terminal) {
    return '<p class="empty">Reopen the application to start a scorecard.</p>';
  }
  const draft = state.scoreDraft;
  const draftAnswers = draft?.answers.map((item) => ({ ...item, criterion_id: item.criterionId }));
  const answers = new Map((draftAnswers ?? saved?.answers ?? []).map((item) => [item.criterion_id, item]));
  const allowed = (values) => values.map((value) => [value, value]);
  const disabled = state.busy ? " disabled" : "";
  const resume = `/api/applications/${app.id}/resume`;
  return `<div class="scorecard-grid">
    <aside class="scorecard-context detail-section">
      <h3>Application materials</h3>
      <a href="${resume}" target="_blank" rel="noopener" class="button secondary">Open résumé</a>
      <h3 class="cover-title">Cover letter</h3>
      <p>${escape(detail.coverLetter || "No cover letter provided.")}</p>
    </aside>
    <form class="scorecard-form" data-action="review">
      <div class="review-heading"><div><h3>Role scorecard</h3>
        <p>${saved ? `Revision ${saved.revision} · ${fullDate.format(new Date(saved.saved_at))}` : "Cite an example or note what is missing for each criterion."}</p></div></div>
      <fieldset${disabled}>
      ${criteria.map((criterion) => {
        const answer = answers.get(criterion.id);
        return `<section class="score-item">
          <h4>${escape(criterion.title)}</h4><p>${escape(criterion.prompt)}</p>
          <label>Rating<select name="rating-${criterion.id}" aria-label="${escape(criterion.title)} rating" required>${options(allowed(state.workspace.reviewRatings), "Choose rating", answer?.rating)}</select></label>
          <label>Evidence<textarea name="evidence-${criterion.id}" aria-label="${escape(criterion.title)} evidence" maxlength="1000" required placeholder="Record what supports your rating…">${escape(answer?.evidence)}</textarea></label>
        </section>`;
      }).join("")}
      <div class="scorecard-submit">
        <label>Recommendation<select name="recommendation" required>${options(allowed(state.workspace.reviewRecommendations), "Choose recommendation", draft?.recommendation ?? saved?.recommendation)}</select></label>
        <button class="button primary">Save scorecard</button>
      </div>
      <p class="subtle scorecard-help">You can update the hiring stage separately in Overview.</p>
      </fieldset>
    </form>
  </div>`;
}

function readScorecard(data) {
  const criteria = criteriaFor(appFor(state.applicationId).job_id);
  return {
    revision: state.detail.scorecard?.revision ?? 0,
    recommendation: data.get("recommendation"),
    answers: criteria.map(({ id }) => ({
      criterionId: id,
      rating: data.get(`rating-${id}`),
      evidence: data.get(`evidence-${id}`),
    })),
  };
}

function saveScorecard(id, data) {
  mutate(`/api/applications/${id}/review`, readScorecard(data), "Scorecard saved", { closeOnSave: true });
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.reviewOpen) openApplication(Number(button.dataset.reviewOpen), "scorecard");
  if (button.dataset.reviewMode && desk.mode !== button.dataset.reviewMode) {
    desk.mode = button.dataset.reviewMode;
    renderReviewDesk();
  }
});

$("#review-job").addEventListener("change", (event) => {
  desk.role = event.target.value;
  desk.left = desk.right = "";
  renderReviewDesk();
});

$("#review-body").addEventListener("change", (event) => {
  const side = { "compare-left": "left", "compare-right": "right" }[event.target.id];
  if (!side) return;
  desk[side] = event.target.value;
  const reviewed = state.workspace.applications.filter((app) =>
    app.job_id === Number(desk.role) && state.workspace.reviewedIds.includes(app.id));
  $("#compare-left").innerHTML = compareOptions(reviewed, desk.left, desk.right);
  $("#compare-right").innerHTML = compareOptions(reviewed, desk.right, desk.left);
  renderComparisonResult();
});

initialize();
