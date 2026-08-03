import { GridshellViewer } from "./viewer.js";
import { ObjectiveChart } from "./chartPanel.js";

const API_BASE = window.API_BASE || "";

const form = document.getElementById("controlForm");
const btnGenerate = document.getElementById("btnGenerate");
const btnOptimize = document.getElementById("btnOptimize");
const objectiveSelect = document.getElementById("objectiveSelect");
const algorithmSelect = document.getElementById("algorithmSelect");
const hillClimbingParams = document.getElementById("hillClimbingParams");
const psoParams = document.getElementById("psoParams");
const loadParams = document.getElementById("loadParams");
const costHint = document.getElementById("costHint");

const btnPlay = document.getElementById("btnPlay");
const btnRestart = document.getElementById("btnRestart");
const scrub = document.getElementById("scrub");
const speedSelect = document.getElementById("speedSelect");
const btnToggleChart = document.getElementById("btnToggleChart");
const btnCloseChart = document.getElementById("btnCloseChart");
const chartDrawer = document.getElementById("chartDrawer");

const sidebar = document.getElementById("sidebar");
const sidebarToggle = document.getElementById("sidebarToggle");

const errorToast = document.getElementById("errorToast");

const tb = {
  span: document.getElementById("tbSpan"),
  rise: document.getElementById("tbRise"),
  grid: document.getElementById("tbGrid"),
  objective: document.getElementById("tbObjective"),
  iteration: document.getElementById("tbIteration"),
  value: document.getElementById("tbValue"),
  delta: document.getElementById("tbDelta"),
};

const viewer = new GridshellViewer(document.getElementById("canvasHost"));
const chart = new ObjectiveChart(document.getElementById("objectiveChart"));

let optResult = null; // last /api/optimize response
let playing = false;
let playTimer = null;
let currentFrame = 0;

const OBJECTIVE_LABELS = {
  total_length: "total member length (m)",
  max_displacement: "peak displacement (m)",
};

// ---------- form helpers ----------

function readGrid() {
  const fd = new FormData(form);
  return {
    span_x: Number(fd.get("span_x")),
    span_y: Number(fd.get("span_y")),
    rise: Number(fd.get("rise")),
    nx: Number(fd.get("nx")),
    ny: Number(fd.get("ny")),
    shape: fd.get("shape"),
  };
}

function readOptimizeRequest() {
  const fd = new FormData(form);
  const seedRaw = fd.get("seed");
  const req = {
    grid: readGrid(),
    objective: fd.get("objective"),
    algorithm: fd.get("algorithm"),
    iterations: Number(fd.get("iterations")),
    step_size: Number(fd.get("step_size")),
    n_particles: Number(fd.get("n_particles")),
    inertia: Number(fd.get("inertia")),
    cognitive: Number(fd.get("cognitive")),
    social: Number(fd.get("social")),
    load: Number(fd.get("load")),
    member_area: Number(fd.get("member_area")),
    youngs_modulus: 210000.0,
  };
  if (seedRaw !== null && seedRaw !== "") req.seed = Number(seedRaw);
  return req;
}

function syncFieldVisibility() {
  const algo = algorithmSelect.value;
  hillClimbingParams.classList.toggle("is-hidden", algo !== "hill_climbing");
  psoParams.classList.toggle("is-hidden", algo !== "pso");

  const objective = objectiveSelect.value;
  loadParams.classList.toggle("is-hidden", objective !== "max_displacement");

  const grid = readGrid();
  const heavy =
    objective === "max_displacement" &&
    algo === "pso" &&
    grid.nx * grid.ny > 200;
  costHint.hidden = !heavy;
}

algorithmSelect.addEventListener("change", syncFieldVisibility);
objectiveSelect.addEventListener("change", syncFieldVisibility);
form.addEventListener("input", syncFieldVisibility);
syncFieldVisibility();

// ---------- networking ----------

async function apiPost(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const j = await res.json();
      if (Array.isArray(j.detail)) {
        // FastAPI/Pydantic validation error format: [{msg, loc, ...}, ...]
        detail = j.detail.map((d) => d.msg || JSON.stringify(d)).join("; ");
      } else if (typeof j.detail === "string") {
        detail = j.detail;
      } else if (j.detail) {
        detail = JSON.stringify(j.detail);
      }
    } catch (_) {
      /* ignore parse failure, fall back to statusText */
    }
    throw new Error(detail);
  }
  return res.json();
}

function showError(message) {
  errorToast.textContent = message;
  errorToast.classList.remove("is-hidden");
  clearTimeout(showError._t);
  showError._t = setTimeout(() => errorToast.classList.add("is-hidden"), 6000);
}

// ---------- title block ----------

function fmt(n, digits = 2) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

function updateTitleBlockStatic(grid) {
  tb.span.textContent = `${fmt(grid.span_x, 1)} × ${fmt(grid.span_y, 1)} m`;
  tb.rise.textContent = `${fmt(grid.rise, 1)} m`;
  tb.grid.textContent = `${grid.nx} × ${grid.ny}`;
}

function updateTitleBlockFrame(iteration, total, value, initial, objectiveKey) {
  tb.objective.textContent = objectiveKey === "max_displacement" ? "max displacement" : "total length";
  tb.iteration.textContent = `${iteration} / ${total}`;
  tb.value.textContent = fmt(value, 3);
  if (initial !== null && initial !== undefined && initial !== 0) {
    const pct = ((value - initial) / initial) * 100;
    tb.delta.textContent = `${pct >= 0 ? "+" : ""}${fmt(pct, 1)}%`;
    tb.delta.classList.toggle("is-good", pct < -0.01);
  } else {
    tb.delta.textContent = "—";
    tb.delta.classList.remove("is-good");
  }
}

// ---------- generate ----------

async function generate() {
  btnGenerate.disabled = true;
  btnGenerate.textContent = "Generating…";
  try {
    const grid = readGrid();
    const data = await apiPost("/api/generate", { grid });
    viewer.setGeometry(data.nodes, data.edges, data.fixed);
    updateTitleBlockStatic(grid);
    tb.objective.textContent = "—";
    tb.iteration.textContent = "— / —";
    tb.value.textContent = fmt(data.total_length, 2) + " m";
    tb.delta.textContent = "—";
    stopPlayback();
    optResult = null;
    scrub.max = 0;
    scrub.value = 0;
    scrub.disabled = true;
    btnPlay.disabled = true;
    btnToggleChart.disabled = true;
  } catch (err) {
    showError(`Couldn't generate the gridshell: ${err.message}`);
  } finally {
    btnGenerate.disabled = false;
    btnGenerate.textContent = "Generate gridshell";
  }
}

// ---------- optimize ----------

async function optimize() {
  btnOptimize.disabled = true;
  btnOptimize.textContent = "Running…";
  stopPlayback();
  try {
    const req = readOptimizeRequest();
    const data = await apiPost("/api/optimize", req);
    optResult = data;

    viewer.setGeometry(data.nodes0, data.edges, data.fixed);
    updateTitleBlockStatic(req.grid);

    chart.setHistory(data.history, OBJECTIVE_LABELS[data.objective] || data.objective);

    scrub.max = data.history.length - 1;
    scrub.value = 0;
    scrub.disabled = false;
    btnPlay.disabled = false;
    btnToggleChart.disabled = false;

    currentFrame = 0;
    renderFrame(0);
    startPlayback();
  } catch (err) {
    showError(`Optimization failed: ${err.message}`);
  } finally {
    btnOptimize.disabled = false;
    btnOptimize.textContent = "Run optimization";
  }
}

// ---------- playback ----------

function renderFrame(idx) {
  if (!optResult) return;
  const frame = optResult.history[idx];
  viewer.updateZ(frame.z);
  updateTitleBlockFrame(
    frame.iteration,
    optResult.history[optResult.history.length - 1].iteration,
    frame.objective_value,
    optResult.initial_objective,
    optResult.objective
  );
  chart.setMarker(frame.iteration, frame.objective_value);
  scrub.value = idx;
}

function startPlayback() {
  if (!optResult || optResult.history.length < 2) return;
  playing = true;
  btnPlay.textContent = "⏸";
  clearInterval(playTimer);
  playTimer = setInterval(() => {
    currentFrame += 1;
    if (currentFrame >= optResult.history.length) {
      stopPlayback();
      currentFrame = optResult.history.length - 1;
      return;
    }
    renderFrame(currentFrame);
  }, Number(speedSelect.value));
}

function stopPlayback() {
  playing = false;
  btnPlay.textContent = "▶";
  clearInterval(playTimer);
  playTimer = null;
}

btnPlay.addEventListener("click", () => {
  if (!optResult) return;
  if (playing) {
    stopPlayback();
  } else {
    if (currentFrame >= optResult.history.length - 1) currentFrame = 0;
    startPlayback();
  }
});

btnRestart.addEventListener("click", () => {
  if (!optResult) return;
  stopPlayback();
  currentFrame = 0;
  renderFrame(0);
});

scrub.addEventListener("input", () => {
  if (!optResult) return;
  stopPlayback();
  currentFrame = Number(scrub.value);
  renderFrame(currentFrame);
});

speedSelect.addEventListener("change", () => {
  if (playing) startPlayback();
});

// ---------- chart drawer ----------

btnToggleChart.addEventListener("click", () => {
  const opening = !chartDrawer.classList.contains("is-open");
  chartDrawer.classList.toggle("is-open", opening);
  btnToggleChart.textContent = opening ? "Hide objective plot" : "Show objective plot";
  if (opening) requestAnimationFrame(() => chart.resize());
});

btnCloseChart.addEventListener("click", () => {
  chartDrawer.classList.remove("is-open");
  btnToggleChart.textContent = "Show objective plot";
});

// ---------- sidebar toggle (mobile) ----------

sidebarToggle.addEventListener("click", () => {
  const open = sidebar.classList.toggle("is-open");
  sidebarToggle.setAttribute("aria-expanded", String(open));
});

// ---------- wire buttons + initial load ----------

btnGenerate.addEventListener("click", generate);
btnOptimize.addEventListener("click", optimize);

generate();
