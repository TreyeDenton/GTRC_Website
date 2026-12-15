import { measureCourse, drawProfile, createPlanMap } from "./course-view.js";
import { createRoadbook, stemEnd } from "./roadbook.js";

const $ = (id) => document.getElementById(id);
const sceneCanvas = $("landscape"),
  planCanvas = $("plan-map"),
  scrub = $("scrub");
const poster = document.querySelector(".poster"),
  buttons = [...document.querySelectorAll(".lap-action")];
const roundel = document.querySelector(".roundel"),
  tripmeter = $("tripmeter"),
  drums = tripmeter.querySelectorAll("use");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
let reduceMotion = reduced.matches;
let route,
  scene,
  plan,
  roadbook,
  reversed = false,
  view = "orbit",
  playing = false,
  progress = 0;
let lastTime = 0,
  frame = 0,
  initialized = false;
let roundelTimer;
const lapDuration = 27000;
const miles = (meters) => (meters / 1609.344).toFixed(2);

function hasTerrain() {
  return Boolean(scene) && !reduceMotion;
}

function chooseView(next) {
  const terrainAvailable = hasTerrain();
  if (next === "orbit" && !terrainAvailable && playing) pause();
  view = next;
  $("hill").classList.toggle("overhead-view", view === "overhead");
  $("orbit").setAttribute("aria-pressed", String(view === "orbit"));
  $("overhead").setAttribute("aria-pressed", String(view === "overhead"));
  $("orbit").textContent = terrainAvailable ? "3D" : "Still";
  sceneCanvas.hidden = view !== "orbit" || !terrainAvailable;
  sceneCanvas.tabIndex = sceneCanvas.hidden ? -1 : 0;
  poster.hidden = view === "overhead" || terrainAvailable;
  planCanvas.hidden = view !== "overhead";
  $("view-hint").textContent =
    view === "overhead" ? "North-up · Schematic map" : terrainAvailable ? "Drag to rotate" : "Still view";
  scene?.setView(view);
  if (view === "overhead") {
    plan.refresh();
    plan.draw(progress, route);
  } else if (terrainAvailable) {
    scene.render();
  }
}

function showTripmeter(visible) {
  clearTimeout(roundelTimer);
  roundel.hidden = visible;
  tripmeter.hidden = !visible;
}

function drawTripmeter(feet) {
  const label = Math.round(feet) + " feet above the course low point";
  if (tripmeter.getAttribute("aria-label") !== label) tripmeter.setAttribute("aria-label", label);
  // A higher drum engages only as the lower one rolls from 9 to 0.
  // Limit the rollover at the summit to the highest whole-foot reading.
  const top = Math.round((route.high - route.low) * 3.28084);
  const reading = Math.min(feet, top) + 0.5;
  drums.forEach((drum, i) => {
    const place = 10 ** (drums.length - 1 - i);
    const whole = Math.floor(reading / place);
    const untilNext = (whole + 1) * place - reading;
    const roll = reduceMotion ? 0 : Math.max(0, 1 - untilNext / 0.4);
    const offset = -34 * (whole % 10 + roll);
    drum.setAttribute("transform", "translate(0 " + offset + ")");
  });
}

function paint() {
  if (!route) return;
  const position = route.position(progress);
  const feet = Math.max(0, (position.z - route.low) * 3.28084);
  if (!tripmeter.hidden) drawTripmeter(feet);
  const value = Math.round(progress * 1000);
  scrub.value = String(value);
  scrub.setAttribute(
    "aria-valuetext",
    Math.round(progress * 100) + "% of lap, " + miles(progress * route.total) + " miles",
  );
  if (!$("profile-panel").hidden) {
    drawProfile($("profile"), route, progress);
    roadbook.draw(progress, position);
  }
  const moved = progress > 0 && progress < 1;
  $("profile-caption").textContent = moved
    ? miles(progress * route.total) +
      " mi into lap · " +
      Math.round(feet) +
      " ft above low point"
    : progress === 1
      ? "Lap complete"
      : "Slide to explore the lap";
  scene?.setProgress(progress, reversed);
  if (view === "overhead") plan.draw(progress, route);
}
function updateButtons() {
  for (const button of buttons) {
    button.disabled = !initialized;
    button.classList.toggle("playing", playing);
    const text = playing
      ? "Pause lap"
      : progress === 1
        ? "Replay lap"
        : progress > 0
          ? "Resume lap"
          : button.classList.contains("primary")
            ? "Take one loaf"
            : "Play lap";
    button.querySelector(".action-text").textContent = text;
  }
}
function pause() {
  if (playing) $("course-status").textContent = "Lap paused.";
  playing = false;
  cancelAnimationFrame(frame);
  updateButtons();
}
function seek(value) {
  pause();
  progress = value;
  if (progress === 0 || progress === 1) showTripmeter(false);
  else clearTimeout(roundelTimer);
  if (view === "orbit" && !hasTerrain()) chooseView("overhead");
  updateButtons();
  paint();
}
function animate(time) {
  if (!playing) return;
  progress = Math.min(1, progress + (time - lastTime) / lapDuration);
  lastTime = time;
  if (progress >= 1) {
    pause();
    $("course-status").textContent = "One loaf complete.";
    roundelTimer = setTimeout(() => showTripmeter(false), 1100);
  }
  paint();
  if (playing) frame = requestAnimationFrame(animate);
}
function showDetails(open) {
  $("show-details").setAttribute("aria-expanded", String(open));
  $("profile-panel").hidden = !open;
  if (open && route) paint();
}
function toggleLap() {
  if (!initialized) return;
  if (playing) {
    pause();
    paint();
    return;
  }
  if (progress >= 1) progress = 0;
  if (view === "orbit" && !hasTerrain()) chooseView("overhead");
  showTripmeter(true);
  playing = true;
  lastTime = performance.now();
  $("course-status").textContent = "Lap playing.";
  updateButtons();
  paint();
  frame = requestAnimationFrame(animate);
}

async function jsonFile(name) {
  const response = await fetch(new URL("./assets/" + name, import.meta.url));
  if (!response.ok) throw new Error("Missing " + name);
  return response.json();
}
async function start() {
  const [geo, course] = await Promise.all([jsonFile("geo.json"), jsonFile("course.json")]);
  // The measured lap travels clockwise around the summit.
  const clockwise = measureCourse(geo, course);
  const counterclockwise = measureCourse(geo, { points: [...course.points].reverse() });
  route = clockwise;
  const junction = stemEnd(course.points);
  const summitStart = route.distance[junction] / route.total;
  const summitEnd = route.distance[course.points.length - 1 - junction] / route.total;
  roadbook = createRoadbook(document.querySelector(".roadbook-legs"), junction, seek);
  roadbook.setRoute(route);
  plan = createPlanMap(planCanvas, geo, route);
  function useIllustration() {
    scene?.destroy();
    scene = null;
    chooseView(playing || progress > 0 ? "overhead" : view);
  }
  async function loadTerrain() {
    try {
      const { createScene } = await import("./terrain.js");
      scene = await createScene(sceneCanvas, geo, course, { onContextLost: useIllustration });
    } catch (error) {
      console.warn("Using illustrated course and overhead map.", error);
    }
  }
  let loading;
  async function applyMotionPreference() {
    reduceMotion = reduced.matches;
    if (reduceMotion) {
      pause();
    } else {
      loading ??= loadTerrain();
      await loading;
    }
    chooseView(view);
    paint();
  }
  reduced.addEventListener("change", applyMotionPreference);
  await applyMotionPreference();
  for (const id of ["orbit", "overhead"]) {
    const button = $(id);
    button.disabled = false;
    button.addEventListener("click", () => chooseView(id));
  }
  $("course-actions").hidden = false;
  $("show-details").addEventListener("click", () => showDetails($("profile-panel").hidden));
  $("distance").textContent = miles(route.total) + " mi";
  initialized = true;
  buttons.forEach((button) => button.addEventListener("click", toggleLap));
  scrub.addEventListener("input", () => seek(Number(scrub.value) / 1000));
  $("summit-direction").addEventListener("change", (event) => {
    const reverse = event.target.value === "counterclockwise";
    if (reverse === reversed) return;
    // Keep the runner at the same spot when changing direction on the loop.
    if (progress > summitStart && progress < summitEnd) progress = 1 - progress;
    reversed = reverse;
    route = reversed ? counterclockwise : clockwise;
    roadbook.setRoute(route, reversed);
    paint();
  });
  new ResizeObserver(() => {
    if (view === "overhead") plan.refresh();
    paint();
  }).observe($("stage"));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && playing) {
      pause();
      paint();
    }
  });
  updateButtons();
  paint();
}
start().catch((error) => {
  console.warn("Course data unavailable.", error);
  $("view-hint").textContent = "Course illustration";
  $("course-actions").hidden = true;
  $("profile-panel").hidden = true;
});
