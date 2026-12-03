"use strict";

const $ = (selector) => document.querySelector(selector);
const state = {
  workspace: null,
  view: "applications",
  queue: "all",
  query: "",
  role: "",
  stage: "",
  tag: "",
  pipelineJob: "",
  newestFirst: true,
  page: 1,
  selected: new Set(),
  applicationId: null,
  detail: null,
  detailTab: "overview",
  noteDraft: "",
  scoreDraft: null,
  busy: false,
};
const pageSize = 8;
const views = {
  applications: ["Applications", "Review incoming candidates and manage your hiring pipeline."],
  review: ["Review Desk", "Assess applications against a consistent rubric for each role."],
  pipeline: ["Pipeline", "See where each candidate stands for a role."],
  jobs: ["Jobs", "Open the application queue or pipeline for each role."],
};
const viewStorageKey = "loagma-view";
const queues = [
  ["all", "All applications", "Total applications"],
  ["new", "New", "Awaiting review"],
  ["active", "In progress", "In progress"],
  ["due", "Follow-ups", "Follow-ups due"],
];
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => entities[character]);
const jobFor = (id) => state.workspace.jobs.find((job) => job.id === id);
const stageFor = (id) => state.workspace.stages.find((stage) => stage.id === id);
const stagesFor = (id) => state.workspace.stages.filter((stage) => stage.job_id === id);
const appFor = (id) => state.workspace.applications.find((app) => app.id === id);
const options = (items, label = "", value = "") => [
  ...(label ? [`<option value="">${escape(label)}</option>`] : []),
  ...items.map(([id, title]) => `<option value="${escape(id)}"${String(id) === String(value) ? " selected" : ""}>${escape(title)}</option>`),
].join("");
const stageOptions = (stages, label, value) => options(stages.map(({ id, name }) => [id, name]), label, value);
const badge = (stage) => `<span class="badge ${escape(stage.tone)}">${escape(stage.name)}</span>`;
const avatar = (app) => {
  const letters = app.name.split(" ").map((part) => part[0]).slice(0, 2).join("");
  const tone = ["", "peach", "mint", "blue"][Array.from(app.email).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 4];
  return `<span class="initials ${tone}" aria-hidden="true">${escape(letters)}</span>`;
};
let toastTimer;
let detailRequest = 0;

async function api(path, body) {
  const response = await fetch(path, body === undefined ? {} : {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request failed.");
  return data;
}

function todayKey() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((value) => String(value).padStart(2, "0")).join("-");
}

function inQueue(app, queue) {
  const stage = stageFor(app.stage_id);
  if (queue === "new") return stage.position === 0;
  if (queue === "active") return stage.position > 0 && !stage.terminal;
  if (queue === "due") return Boolean(!stage.terminal && app.follow_up && app.follow_up <= todayKey());
  return true;
}

function matchingApps() {
  const query = state.query.trim().toLowerCase();
  const tagged = new Set(state.workspace.applicationTags
    .filter((item) => item.tag_id === Number(state.tag))
    .map((item) => item.application_id));
  const apps = state.workspace.applications.filter((app) =>
    inQueue(app, state.queue)
    && (!state.role || app.job_id === Number(state.role))
    && (!state.stage || stageFor(app.stage_id).name === state.stage)
    && (!state.tag || tagged.has(app.id))
    && [app.name, app.email, app.phone, jobFor(app.job_id).title].some((value) => value.toLowerCase().includes(query)));
  return state.newestFirst ? apps : apps.reverse();
}

function renderQueues() {
  const counts = Object.fromEntries(queues.map(([key]) => [
    key, state.workspace.applications.filter((app) => inQueue(app, key)).length,
  ]));
  const pressed = (key) => state.queue === key;
  $("#metrics").innerHTML = queues.map(([key, , label]) => `
    <button class="metric metric-${key}" data-queue="${key}" aria-pressed="${pressed(key)}">
      <span class="metric-dot" aria-hidden="true"></span>${label}<strong>${counts[key]}</strong>
    </button>`).join("");
  $("#queue-tabs").innerHTML = queues.map(([key, label]) => `
    <button data-queue="${key}" aria-pressed="${pressed(key)}">${label} <span class="count">${counts[key]}</span></button>`).join("");
}

function renderFilters() {
  const { jobs, stages, tags } = state.workspace;
  const stageNames = [...new Set((state.role ? stagesFor(Number(state.role)) : stages).map((stage) => stage.name))];
  $("#role-filter").innerHTML = options(jobs.map(({ id, title }) => [id, title]), "All roles", state.role);
  $("#stage-filter").innerHTML = options(stageNames.map((name) => [name, name]), "All stages", state.stage);
  $("#tag-filter").innerHTML = options(tags.map(({ id, name }) => [id, name]), "All tags", state.tag);
}

function visiblePage(apps) {
  return apps.slice((state.page - 1) * pageSize, state.page * pageSize);
}

function renderTable() {
  const apps = matchingApps();
  const lastPage = Math.max(1, Math.ceil(apps.length / pageSize));
  state.page = Math.min(state.page, lastPage);
  const visible = visiblePage(apps);
  const visibleIds = new Set(visible.map((app) => app.id));
  state.selected = new Set([...state.selected].filter((id) => visibleIds.has(id)));
  const selectedVisible = state.selected.size;
  const check = $("#select-page");
  check.checked = Boolean(visible.length && selectedVisible === visible.length);
  check.indeterminate = selectedVisible > 0 && selectedVisible < visible.length;
  check.disabled = visible.length === 0 || state.busy;
  $("#date-th").setAttribute("aria-sort", state.newestFirst ? "descending" : "ascending");
  $("#sort-indicator").textContent = state.newestFirst ? "↓" : "↑";
  $("#rows").innerHTML = visible.map((app) => `
    <tr class="${state.selected.has(app.id) ? "selected" : ""}">
      <td class="check-cell"><input type="checkbox" data-select="${app.id}" aria-label="Select ${escape(app.name)} for ${escape(jobFor(app.job_id).title)}"${state.selected.has(app.id) ? " checked" : ""}${state.busy ? " disabled" : ""}></td>
      <td><button class="candidate" data-open="${app.id}">${avatar(app)}<span><strong>${escape(app.name)}</strong><small>${escape(app.email)}</small></span></button></td>
      <td>${escape(jobFor(app.job_id).title)}</td>
      <td>${badge(stageFor(app.stage_id))}</td>
      <td class="date-cell"><time datetime="${escape(app.applied_at)}">${shortDate.format(new Date(app.applied_at))}</time></td>
      <td><button class="icon-button" data-open="${app.id}" aria-label="Open application for ${escape(app.name)}">›</button></td>
    </tr>`).join("") || '<tr><td class="empty" colspan="6">No applications match this view.</td></tr>';
  $("#result-count").textContent = apps.length
    ? `Showing ${(state.page - 1) * pageSize + 1}–${(state.page - 1) * pageSize + visible.length} of ${apps.length} applications`
    : "0 applications";
  $("#previous").disabled = state.page === 1;
  $("#next").disabled = state.page === lastPage;
  $("#export").disabled = apps.length === 0;
  $("#reset").hidden = !(state.query || state.role || state.stage || state.tag);
  renderBulk();
}

function renderBulk() {
  const roles = new Set([...state.selected].map((id) => appFor(id).job_id));
  const stageSelect = $("#bulk-stage");
  const saved = stageSelect.value;
  $("#bulk").hidden = state.selected.size === 0;
  $("#selected-label").textContent = roles.size > 1
    ? `${state.selected.size} selected · Select one role to move`
    : `${state.selected.size} selected`;
  stageSelect.innerHTML = stageOptions(roles.size === 1 ? stagesFor([...roles][0]) : [], "Choose stage", saved);
  stageSelect.disabled = roles.size !== 1 || state.busy;
  $("#bulk-move").disabled = stageSelect.disabled || !stageSelect.value;
  $("#clear-selection").disabled = state.busy;
}

function renderBoard() {
  const { jobs, applications } = state.workspace;
  $("#pipeline-job").innerHTML = options(jobs.map(({ id, title }) => [id, title]), "", state.pipelineJob);
  const role = Number(state.pipelineJob || jobs[0].id);
  $("#board").innerHTML = stagesFor(role).map((stage) => {
    const apps = applications.filter((app) => app.stage_id === stage.id);
    const cards = apps.map((app) => `
      <article class="pipeline-card">
        <button data-open="${app.id}">${escape(app.name)}</button>
        <small>Applied ${shortDate.format(new Date(app.applied_at))}</small>
        ${inQueue(app, "due") ? '<small class="due-label">Follow-up due</small>' : ""}
      </article>`).join("");
    return `<section class="lane"><h2>${badge(stage)} <span class="count">${apps.length}</span></h2>${cards || '<p class="empty">No applications</p>'}</section>`;
  }).join("");
}

function renderJobs() {
  $("#job-grid").innerHTML = state.workspace.jobs.map((job) => {
    const apps = state.workspace.applications.filter((app) => app.job_id === job.id);
    const fresh = apps.filter((app) => inQueue(app, "new")).length;
    return `<article class="job-card">
      <p>${escape(job.team)}</p><h2>${escape(job.title)}</h2>
      <p>${apps.length} applications · ${fresh} new</p>
      <div class="job-actions"><button class="button primary" data-job="${job.id}">Applications</button>
        <button class="button secondary" data-pipeline="${job.id}">Pipeline</button></div>
    </article>`;
  }).join("");
}

function navigateTo(view) {
  state.view = view;
  try {
    sessionStorage.setItem(viewStorageKey, view);
  } catch {
    // Navigation still works when browser storage is blocked.
  }
  renderView();
}

function restoreView() {
  try {
    const savedView = sessionStorage.getItem(viewStorageKey);
    if (Object.hasOwn(views, savedView)) state.view = savedView;
  } catch {
    // Use the initial view when browser storage is blocked.
  }
}

function renderView() {
  const [title, description] = views[state.view];
  $("#headline").textContent = title;
  $("#crumb").textContent = title;
  $("#subhead").textContent = description;
  document.title = `${title} · Loagma Hiring`;
  document.querySelectorAll(".nav [data-view]").forEach((button) => {
    if (button.dataset.view === state.view) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  Object.keys(views).forEach((key) => { $(`#${key}-view`).hidden = key !== state.view; });
  $("#export").hidden = state.view !== "applications";
  if (!state.workspace) return;
  if (state.view === "applications") {
    renderQueues();
    renderFilters();
    renderTable();
    renderReviewEntry();
  } else if (state.view === "review") renderReviewDesk();
  else if (state.view === "pipeline") renderBoard();
  else renderJobs();
}

function resetPage() {
  state.page = 1;
  state.selected.clear();
}

function setQueue(key) {
  state.queue = key;
  resetPage();
  renderQueues();
  renderTable();
}

function clearFilters() {
  state.query = state.role = state.stage = state.tag = "";
  $("#search").value = "";
  resetPage();
  renderFilters();
  renderTable();
}

function notify(text) {
  $("#toast").textContent = text;
  $("#toast").hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { $("#toast").hidden = true; }, 4200);
}

function showError(selector, message = "") {
  $(selector).textContent = message;
  $(selector).hidden = !message;
}

function describeActivity(item) {
  if (item.kind === "stage") return `Moved from ${item.from_stage} to ${item.to_stage}`;
  if (item.kind === "submitted") return "Application submitted";
  if (item.kind === "note") return "Internal note added";
  if (item.kind === "review") return `Scorecard saved · ${item.body}`;
  if (item.kind === "tag-added") return `Tag added · ${item.body}`;
  if (item.kind === "tag-removed") return `Tag removed · ${item.body}`;
  if (item.body) return `Follow-up set for ${day.format(new Date(`${item.body}T00:00:00`))}`;
  return "Follow-up cleared";
}

function timeline(items) {
  return `<ol class="timeline">${items.map((item) => `
    <li><strong>${escape(describeActivity(item))}</strong>
      ${item.kind === "note" ? `<p>${escape(item.body)}</p>` : ""}
      <p class="activity-meta">${escape(item.actor)} · <time datetime="${escape(item.occurred_at)}">${fullDate.format(new Date(item.occurred_at))}</time></p></li>
  `).join("")}</ol>`;
}

function overview(app, detail) {
  const attached = new Set(state.workspace.applicationTags
    .filter((item) => item.application_id === app.id).map((item) => item.tag_id));
  const resume = `/api/applications/${app.id}/resume`;
  const disabled = state.busy ? " disabled" : "";
  return `
    <section class="detail-section"><h3>Contact</h3><dl class="contact">
      <div><dt>Email</dt><dd><a href="mailto:${escape(encodeURIComponent(app.email))}">${escape(app.email)}</a></dd></div>
      <div><dt>Phone</dt><dd><a href="tel:${escape(app.phone.replace(/[^+0-9]/g, ""))}">${escape(app.phone)}</a></dd></div>
    </dl></section>
    <section class="detail-section"><h3>Hiring stage</h3>
      <form class="detail-form" data-action="stage"><select name="stage" aria-label="Hiring stage"${disabled}>${stageOptions(stagesFor(app.job_id), "", app.stage_id)}</select><button class="button primary"${disabled}>Update stage</button></form>
    </section>
    <section class="detail-section"><h3>Documents</h3><p class="subtle">${escape(app.filename)}</p>
      <div class="resume-row"><a class="button secondary" href="${resume}" target="_blank" rel="noopener">Open résumé</a>
        <a class="button text" href="${resume}" download="${escape(app.filename)}">Download</a></div>
      <h3 class="cover-title">Cover letter</h3><p${detail.coverLetter ? '' : ' class="subtle"'}>${escape(detail.coverLetter || "No cover letter provided.")}</p>
    </section>
    <section class="detail-section"><h3>Follow-up${inQueue(app, "due") ? ' <span class="count">Due</span>' : ""}</h3>
      <form class="detail-form" data-action="follow-up"><input type="date" name="date" value="${escape(app.follow_up)}" aria-label="Follow-up date" required${disabled}>
        <button class="button secondary"${disabled}>Save date</button>
        ${app.follow_up ? `<button type="button" class="button text" data-clear-date${disabled}>Clear date</button>` : ""}</form>
    </section>
    <section class="detail-section"><h3>Tags</h3><div class="detail-form">
      ${state.workspace.tags.map((tag) => `<button class="pill" data-tag="${tag.id}" aria-pressed="${attached.has(tag.id)}"${disabled}>${escape(tag.name)}</button>`).join("")}
    </div></section>`;
}

function renderDetail() {
  const app = appFor(state.applicationId);
  if (!app) return;
  $("#profile").innerHTML = `${avatar(app)}<div><h2 id="detail-name">${escape(app.name)}</h2>
    <p>${escape(jobFor(app.job_id).title)} · Applied ${shortDate.format(new Date(app.applied_at))}</p></div>`;
  $("#detail").classList.toggle("scorecard-drawer", state.detailTab === "scorecard");
  const detail = state.detail;
  const notes = detail?.activity.filter((item) => item.kind === "note") || [];
  $("#note-count").textContent = detail ? notes.length : "";
  document.querySelectorAll("[data-detail]").forEach((button) =>
    button.setAttribute("aria-pressed", String(button.dataset.detail === state.detailTab)));
  if (!detail) {
    $("#detail-content").innerHTML = $("#detail-error").hidden ? '<p class="subtle">Loading application…</p>' : "";
    return;
  }
  if (state.detailTab === "overview") $("#detail-content").innerHTML = overview(app, detail);
  if (state.detailTab === "scorecard") $("#detail-content").innerHTML = scorecardForm(app, detail);
  if (state.detailTab === "activity") $("#detail-content").innerHTML = `<h3>Application activity</h3>${timeline(detail.activity)}`;
  if (state.detailTab === "notes") {
    const disabled = state.busy ? " disabled" : "";
    $("#detail-content").innerHTML = `<form data-action="notes">
      <h3><label for="note-input">Internal note</label></h3>
      <textarea id="note-input" name="text" maxlength="2000" placeholder="Add feedback for the hiring team…" required${disabled}>${escape(state.noteDraft)}</textarea>
      <button class="button primary"${disabled}>Save note</button></form>
      ${notes.length ? timeline(notes) : '<p class="empty">No internal notes yet.</p>'}`;
  }
}

async function openApplication(id, tab = "overview") {
  if (state.busy) return;
  const request = ++detailRequest;
  state.applicationId = id;
  state.detailTab = tab;
  state.detail = null;
  state.noteDraft = "";
  state.scoreDraft = null;
  showError("#detail-error");
  renderDetail();
  $("#detail").showModal();
  $("#close-detail").focus();
  try {
    const detail = await api(`/api/applications/${id}`);
    if (request !== detailRequest) return;
    state.detail = detail;
    renderDetail();
  } catch (error) {
    if (request !== detailRequest) return;
    showError("#detail-error", error.message);
    renderDetail();
  }
}

async function mutate(path, body, success, { refresh = true, closeOnSave = false } = {}) {
  if (state.busy) return;
  const id = state.applicationId;
  const errorSelector = id ? "#detail-error" : "#load-error";
  state.busy = true;
  showError(errorSelector);
  renderBulk();
  // Preserve the user's form values while the request is running.
  const controls = id ? [...$("#detail-content").querySelectorAll("button, select, input, textarea")].filter((el) => !el.disabled) : [];
  controls.forEach((el) => { el.disabled = true; });
  let saved = false;
  try {
    const result = await api(path, body);
    saved = true;
    if (path === "/api/stage") state.selected.clear();
    if (path.endsWith("/notes")) state.noteDraft = "";
    if (path.endsWith("/review")) state.scoreDraft = null;
    if (result.activity && state.applicationId === id) state.detail = result;
    if (refresh) state.workspace = await api("/api/workspace");
    if (id && path === "/api/stage") {
      const detail = await api(`/api/applications/${id}`);
      if (state.applicationId === id) state.detail = detail;
    }
    notify(typeof success === "function" ? success(result) : success);
  } catch (error) {
    showError(state.applicationId === id && !(saved && closeOnSave) ? errorSelector : "#load-error",
      saved ? "The change was saved. Reload to refresh the workspace." : error.message);
  } finally {
    state.busy = false;
    controls.forEach((el) => { el.disabled = false; });
    const currentDrawer = id && state.applicationId === id && $("#detail").open;
    if (saved && closeOnSave && currentDrawer) $("#detail").close();
    if (saved && refresh) renderView();
    else renderBulk();
    if (saved && currentDrawer && !closeOnSave) renderDetail();
  }
}

function exportCsv() {
  const fields = [["Candidate", "Email", "Phone", "Role", "Stage", "Applied at", "Follow-up"]];
  for (const app of matchingApps()) {
    fields.push([app.name, app.email, app.phone, jobFor(app.job_id).title, stageFor(app.stage_id).name, app.applied_at, app.follow_up]);
  }
  const cell = (value) => {
    const text = String(value ?? "");
    const safe = /^[\s]*[=+@-]|^[\r\n\t]/.test(text) ? "'" + text : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const url = URL.createObjectURL(new Blob(["\uFEFF", fields.map((row) => row.map(cell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const download = document.createElement("a");
  download.href = url;
  download.download = "loagma-applications.csv";
  download.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify("Applications exported");
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button || !state.workspace) return;
  const { view, queue, open, job, pipeline, detail, tag } = button.dataset;
  if (view && Object.hasOwn(views, view)) navigateTo(view);
  if (queue) {
    const group = button.parentElement.id;
    setQueue(queue);
    $(`#${group} [data-queue="${queue}"]`)?.focus();
  }
  if (open) openApplication(Number(open));
  if (job) {
    state.queue = "all";
    state.query = state.stage = state.tag = "";
    $("#search").value = "";
    state.role = job;
    resetPage();
    navigateTo("applications");
  }
  if (pipeline) {
    state.pipelineJob = pipeline;
    navigateTo("pipeline");
  }
  if (detail) {
    state.detailTab = detail;
    renderDetail();
  }
  if (tag) {
    const active = button.getAttribute("aria-pressed") !== "true";
    mutate(`/api/applications/${state.applicationId}/tags`, { tagId: Number(tag), active }, active ? "Tag added" : "Tag removed");
  }
  if ("clearDate" in button.dataset) {
    mutate(`/api/applications/${state.applicationId}/follow-up`, { date: null }, "Follow-up cleared");
  }
});

$("#search").addEventListener("input", (event) => {
  if (!state.workspace) return;
  state.query = event.target.value;
  resetPage();
  renderTable();
});

for (const key of ["role", "stage", "tag"]) {
  $(`#${key}-filter`).addEventListener("change", (event) => {
    state[key] = event.target.value;
    if (key === "role" && state.role && !stagesFor(Number(state.role)).some((stage) => stage.name === state.stage)) state.stage = "";
    resetPage();
    renderFilters();
    renderTable();
  });
}

$("#pipeline-job").addEventListener("change", (event) => {
  state.pipelineJob = event.target.value;
  renderBoard();
});
$("#rows").addEventListener("change", (event) => {
  const id = Number(event.target.dataset.select);
  if (!id) return;
  if (event.target.checked) state.selected.add(id);
  else state.selected.delete(id);
  renderTable();
  $(`[data-select="${id}"]`)?.focus();
});
$("#select-page").addEventListener("change", (event) => {
  state.selected = new Set(event.target.checked ? visiblePage(matchingApps()).map((app) => app.id) : []);
  renderTable();
});
$("#bulk-stage").addEventListener("change", renderBulk);
$("#bulk-move").addEventListener("click", () => {
  mutate("/api/stage", { ids: [...state.selected], stageId: Number($("#bulk-stage").value) }, stageMessage);
});
$("#clear-selection").addEventListener("click", () => {
  state.selected.clear();
  renderTable();
  $("#select-page").focus();
});
$("#reset").addEventListener("click", () => { clearFilters(); $("#search").focus(); });
$("#sort").addEventListener("click", () => {
  if (!state.workspace) return;
  state.newestFirst = !state.newestFirst;
  resetPage();
  renderTable();
});
for (const [selector, step] of [["#previous", -1], ["#next", 1]]) {
  $(selector).addEventListener("click", () => {
    state.page += step;
    state.selected.clear();
    renderTable();
  });
}
$("#export").addEventListener("click", () => { if (state.workspace) exportCsv(); });

const stageMessage = ({ changed }) => changed ? `${changed} application${changed === 1 ? "" : "s"} moved` : "Already in this stage";
$("#detail").addEventListener("submit", (event) => {
  event.preventDefault();
  if (state.busy) return;
  const form = event.target;
  const data = new FormData(form);
  const id = state.applicationId;
  if (form.dataset.action === "stage") mutate("/api/stage", { ids: [id], stageId: Number(data.get("stage")) }, stageMessage);
  if (form.dataset.action === "review") saveScorecard(id, data);
  if (form.dataset.action === "notes") mutate(`/api/applications/${id}/notes`, { text: data.get("text") }, "Note saved", { refresh: false });
  if (form.dataset.action === "follow-up") mutate(`/api/applications/${id}/follow-up`, { date: data.get("date") }, "Follow-up saved");
});
$("#detail").addEventListener("input", (event) => {
  if (event.target.id === "note-input") state.noteDraft = event.target.value;
  if (event.target.form?.dataset.action === "review") {
    state.scoreDraft = readScorecard(new FormData(event.target.form));
  }
});
$("#close-detail").addEventListener("click", () => $("#detail").close());
$("#detail").addEventListener("close", () => {
  detailRequest++;
  state.applicationId = null;
});
$("#detail").addEventListener("click", (event) => {
  const dialog = $("#detail");
  if (event.target !== dialog) return;
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "/" && state.view === "applications" && !$("#detail").open
    && !event.target.closest("input, textarea, select, [contenteditable]")) {
    event.preventDefault();
    $("#search").focus();
  }
});

async function initialize() {
  restoreView();
  $("#export").disabled = true;
  $("#select-page").disabled = true;
  $("#previous").disabled = true;
  $("#next").disabled = true;
  $("#rows").innerHTML = '<tr><td class="empty" colspan="6">Loading applications…</td></tr>';
  renderView();
  try {
    state.workspace = await api("/api/workspace");
    renderView();
  } catch (error) {
    $("#rows").innerHTML = '<tr><td class="empty" colspan="6">Applications could not be loaded.</td></tr>';
    showError("#load-error", `${error.message} Reload the page to try again.`);
  }
}
