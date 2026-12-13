"use strict";

const plan = window.REVIEW_PLAN;
const tracks = window.REVIEW_TRACKS;
const timers = window.REVIEW_TIMER;
const iconPaths = {
  mark: '<path d="M4 5h10M4 10h14M4 15h8m1 4 3 3 6-7"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-12 6 2 2 4-5"/>',
  chart: '<path d="M4 3v17h17M8 15v-4m5 4V6m5 9V9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  play: '<path d="m9 5 11 7-11 7V5Z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M9 5v14m6-14v14" stroke-width="2.8"/>',
  settings: '<path d="M4 7h16M4 17h16M8 5v4m8 6v4"/>',
  expand: '<path d="M14 4h6v6m0-6-6 6M10 20H4v-6m0 6 6-6"/>',
  window: '<rect x="3" y="4" width="18" height="16" rx="3"/><rect x="11" y="11" width="6" height="5" rx="1"/>',
  collapse: '<path d="M20 4v6h-6m6-6-6 6M4 20v-6h6m-6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="m13 6 5 5M5 19l4-1L20 7l-4-4L5 14l-1 5Z"/>',
  trash: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5m4-5v5"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4 6h1m-1 6h1m-1 6h1"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
};

const content = document.querySelector("#content");
const dialog = document.querySelector("#task-dialog");
const taskForm = document.querySelector("#task-form");
const timerDialog = document.querySelector("#timer-dialog");
const timerForm = document.querySelector("#timer-form");
const timerMinutes = document.querySelector("#timer-minutes");
const maxRunningTimers = 3;
const DAY = 86400000;
const PREVIOUS_STORAGE_KEY = "study-desk:review-plan:2026-12:v1";
const BEFORE_TIMERS_KEY = "study-desk:review-plan:2026-12:v2";
const STORAGE_KEY = "study-desk:review-plan:2026-12:v3";
const ROUND_STORAGE_KEY = PREVIOUS_STORAGE_KEY + ":rounds";
const examMap = new Map(plan.exams.map(exam => [exam.date, exam]));
const courses = new Map(plan.courses.map(course => [course.id, course]));
const firstDate = plan.days[0].date;
const lastDate = plan.days.at(-1).date;
const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
const labels = { plan: "每日计划", progress: "复习进度", exams: "考试安排" };
const todayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
const roundDateFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", year: "numeric", month: "numeric", day: "numeric" });
const completionFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const carryFrom = "2026-12-08";
const carryTo = "2026-12-09";
const todayCourseOrder = ["ae", "fm", "jp", "ct", "brm", "mis", "other"];
const dateParts = todayFormat.formatToParts();
const datePart = key => dateParts.find(part => part.type === key).value;
const today = [datePart("year"), datePart("month"), datePart("day")].join("-");
let selectedDate = today >= firstDate && today <= lastDate ? today : firstDate;
let selectedCourse = "jp";
let view = "plan";
let listMode = "mine";
let filter = "all";
let storageAvailable = true;
let roundStorageAvailable = true;
let dialogContext = null;
let timerTaskId = null;
const runningClocks = [];
let dailyClock = null;
let toastTimer;
let undoToast;
const expandedRoundHistories = new Set();

const seedReference = plan.days.flatMap(day => day.tasks.map(task => ({ ...task, date: day.date })));
const seedById = new Map(seedReference.map(task => [task.id, task]));
const nextRevision = plan.nextRevision;
const calculatorRevision = plan.calculatorRevision;
const dayMap = new Map(plan.days.map(day => [day.date, {
  ...day, tasks: [],
}]));
const studyStages = buildStudyStages();

function seedTodo(task) {
  return { ...task, id: "todo-" + task.id, referenceId: task.id, done: false };
}

function seed() {
  return applyStudyUpdate({
    tasks: seedReference.map(seedTodo),
    suggestions: seedReference.map(task => ({ ...task })),
    checks: {},
    ...(nextRevision ? { replannedFrom: nextRevision.startDate, carriedWorkReconciled: nextRevision.startDate } : {}),
    ...(calculatorRevision ? { calculatorTasksAdded: true } : {}),
  });
}

function taskSnapshot(task) {
  return JSON.stringify([task.date, task.courseId, task.title, task.detail, task.minutes]);
}

function earlierSeed(id) {
  const snapshot = nextRevision?.previous[id];
  if (!snapshot) return seedById.get(id);
  const [date, courseId, title, detail, minutes] = JSON.parse(snapshot);
  return { id, date, courseId, title, detail, minutes };
}

function migrateTasks(items, isTodo) {
  const { previous, introduced, restDate, restartDate } = plan.revision;
  const result = [];
  for (const item of items) {
    const id = isTodo ? item.referenceId : item.id;
    if (isTodo && item.done) {
      result.push(item);
    } else if (previous[id] === taskSnapshot(item)) {
      const revised = earlierSeed(id);
      if (revised) result.push({ ...item, ...revised, id: item.id });
    } else {
      result.push(item.date === restDate ? { ...item, date: restartDate } : item);
    }
  }
  for (const id of introduced) {
    if (items.some(item => (isTodo ? item.referenceId : item.id) === id)) continue;
    const task = earlierSeed(id);
    result.push(isTodo ? seedTodo(task) : { ...task });
  }
  return result;
}

function revisePreviousState(value) {
  const checks = { ...value.checks };
  const activeVocabulary = rounds["jp-vocabulary"];
  const vocabularyChecks = activeVocabulary?.checks ?? checks;
  vocabularyChecks["jp-vocabulary-9"] = false;
  vocabularyChecks["jp-vocabulary-16"] = false;
  if (activeVocabulary) saveRounds();
  return { ...value, tasks: migrateTasks(value.tasks, true), suggestions: migrateTasks(value.suggestions, false), checks };
}

function readSavedState(key) {
  const value = JSON.parse(localStorage.getItem(key));
  if (value && Array.isArray(value.tasks) && Array.isArray(value.suggestions) && value.checks && typeof value.checks === "object") return value;
  return null;
}

function conciseTask(task, referenceId) {
  const original = plan.previousDetails?.[referenceId];
  const concise = earlierSeed(referenceId);
  if (!concise || task.detail !== original || !Object.hasOwn(plan.previousDetails ?? {}, referenceId)) return task;
  return { ...task, detail: concise.detail };
}

function updateTaskPlan(value) {
  return {
    ...value,
    tasks: value.tasks.map(item => {
      const task = conciseTask(item, item.referenceId);
      return task.date === carryFrom && !task.done ? { ...task, date: carryTo, carriedFrom: carryFrom } : task;
    }),
    suggestions: value.suggestions.map(item => conciseTask(item, item.id)),
  };
}

function matchesEarlierPlan(task, referenceId, originalDate = task.date) {
  return nextRevision.previous[referenceId] === taskSnapshot({ ...task, date: originalDate });
}

function carriedReplacements(tasks) {
  const replacements = new Map();
  for (const task of tasks) {
    const revised = seedById.get(nextRevision.carried[task.referenceId]);
    if (revised && task.date === revised.date && task.carriedFrom === carryFrom
        && matchesEarlierPlan(task, task.referenceId, task.carriedFrom)) {
      replacements.set(task.id, revised);
    }
  }
  return replacements;
}

function vocabularyScope(task) {
  return `${task.title} ${task.detail ?? ""}`.normalize("NFKC");
}

function alternateCarriedWork(tasks) {
  const carried = tasks.filter(task => task.date === nextRevision.startDate && task.carriedFrom === carryFrom);
  const ct = carried.filter(task => task.courseId === "ct").map(vocabularyScope);
  const formal = /\bformal\s*(?:&|and)\s*informal\b/i;
  const business = /\bbusiness\s*list\s*1\s*[-–—~至到]\s*50\b/i;
  const ctReference = seedById.get(nextRevision.startDate + "-ct");
  const ctScope = ctReference ? vocabularyScope(ctReference) : "";
  return {
    ctCovered: formal.test(ctScope) && business.test(ctScope) && ct.some(item => formal.test(item)) && ct.some(item => business.test(item)),
    jpVocabularyCovered: carried.some(task => task.courseId === "jp" && /第\s*9\s*课.{0,12}(?:单词|词汇)/u.test(task.title.normalize("NFKC"))),
  };
}

function replanList(items, isTodo) {
  const { startDate, previous } = nextRevision;
  const getReferenceId = item => isTodo ? item.referenceId : item.id;
  const replacements = isTodo ? carriedReplacements(items) : new Map();
  const covered = new Set([...replacements.values()].map(item => item.id));
  const existingIds = new Set(items.map(getReferenceId));
  const result = [];
  for (const item of items) {
    const referenceId = getReferenceId(item);
    const replacement = replacements.get(item.id);
    if (replacement && !item.done) {
      result.push({ ...item, ...replacement, id: item.id, referenceId: replacement.id });
      continue;
    }
    if (item.date < startDate || item.done || !matchesEarlierPlan(item, referenceId)) {
      result.push(item);
      continue;
    }
    const revised = seedById.get(referenceId);
    if (covered.has(referenceId) || !revised) {
      if (item.timer) result.push(item);
      continue;
    }
    result.push({ ...item, ...revised, id: item.id });
  }
  for (const revised of seedReference) {
    if (revised.date < startDate || Object.hasOwn(previous, revised.id) || existingIds.has(revised.id)) continue;
    result.push(isTodo ? seedTodo(revised) : { ...revised });
  }
  return result;
}

function reconcileCarriedWork(value) {
  const { startDate, withCarriedVocabulary } = nextRevision;
  if (value.carriedWorkReconciled === startDate) return value;
  const { ctCovered, jpVocabularyCovered } = alternateCarriedWork(value.tasks);
  const tasks = [];
  for (const item of value.tasks) {
    const stock = seedById.get(item.referenceId);
    const isUnchangedStock = item.date === startDate && !item.carriedFrom && !item.done && stock
      && taskSnapshot(item) === taskSnapshot(stock);
    if (isUnchangedStock && ctCovered && item.courseId === "ct" && !item.timer) continue;
    if (isUnchangedStock && jpVocabularyCovered && item.courseId === "jp") {
      tasks.push({ ...item, ...withCarriedVocabulary });
      continue;
    }
    tasks.push(item);
  }
  return { ...value, tasks, carriedWorkReconciled: startDate };
}

function applyPlanRevision(value) {
  if (!nextRevision) return value;
  if (value.replannedFrom === nextRevision.startDate) return reconcileCarriedWork(value);
  return reconcileCarriedWork({
    ...value,
    tasks: replanList(value.tasks, true),
    suggestions: replanList(value.suggestions, false),
    replannedFrom: nextRevision.startDate,
  });
}

function applyCalculatorRevision(value) {
  if (!calculatorRevision || value.calculatorTasksAdded) return value;
  const { ids, previous } = calculatorRevision;
  const updateList = (items, isTodo) => {
    const getReferenceId = item => isTodo ? item.referenceId : item.id;
    const existingIds = new Set(items.map(getReferenceId));
    const updated = items.map(item => {
      const referenceId = getReferenceId(item);
      const revised = seedById.get(referenceId);
      if (item.done || !revised || previous[referenceId] !== taskSnapshot(item)) return item;
      return { ...item, ...revised, id: item.id };
    });
    for (const id of ids) {
      if (existingIds.has(id)) continue;
      const task = seedById.get(id);
      updated.push(isTodo ? seedTodo(task) : { ...task });
    }
    return updated;
  };
  return {
    ...value,
    tasks: updateList(value.tasks, true),
    suggestions: updateList(value.suggestions, false),
    calculatorTasksAdded: true,
  };
}

function updateStudyTask(task, change) {
  if (!change) return task;
  const { date = task.date, title = task.title, detail = task.detail, minutes = task.minutes } = change;
  return { ...task, date, title, detail, minutes };
}

function inStudyScope(task, change, startDate) {
  return task.date >= startDate || (change?.date != null && change.date >= startDate);
}

function buildStudyStages() {
  const stages = [];
  let stock = seedById;
  for (const [update, marker] of [
    [plan.studyUpdate, "studyUpdateApplied"],
    [plan.followupStudyUpdate, "followupStudyUpdateApplied"],
  ]) {
    const id = update?.id ?? update?.date;
    if (!id) continue;
    const additions = (update.additions ?? []).map(({ skipIfPresent, ...task }) => ({
      task, skipTitles: new Set([skipIfPresent].flat().filter(Boolean)),
    }));
    stages.push({ ...update, id, marker, additions, previousStock: stock });
    const nextStock = new Map();
    for (const task of stock.values()) {
      const change = update.changes?.[task.id];
      if (!inStudyScope(task, change, update.date)) nextStock.set(task.id, task);
      else if (change !== null) nextStock.set(task.id, updateStudyTask(task, change));
    }
    for (const { task } of additions) if (!stock.has(task.id)) nextStock.set(task.id, task);
    stock = nextStock;
    for (const [date, note] of Object.entries(update.dayNotes ?? {})) {
      const day = dayMap.get(date);
      if (day && note != null) day.note = note;
    }
  }
  for (const task of stock.values()) dayMap.get(task.date)?.tasks.push(task);
  return stages;
}

function matchesStudyStock(item, id, stock, change) {
  if (!stock) return false;
  const snapshot = taskSnapshot(item);
  if (snapshot === taskSnapshot(stock)) return true;
  if (!change?.matchBaseStock || item.timer || item.done) return false;
  // An older seed is safe only if the previous revision changed its date alone.
  const original = seedById.get(id);
  return Boolean(original && snapshot === taskSnapshot(original)
    && taskSnapshot({ ...original, date: stock.date }) === taskSnapshot(stock));
}

function canReviseTimerTask(task, revised, change) {
  if (!task.timer) return true;
  if (task.timer.startedAt != null || task.timer.completedAt != null || task.minutes !== revised.minutes) return false;
  return (task.title === revised.title && task.detail === revised.detail)
    || (change.preserveTimedScope === true && task.date !== revised.date);
}

function updateStudyList(items, isTodo, stage) {
  const { date: startDate, changes = {}, carries = [], additions, previousStock } = stage;
  const referenceId = item => isTodo ? item.referenceId : item.id;
  const updated = [];
  for (const item of items) {
    const carry = isTodo && !item.done && item.timer?.startedAt == null && item.timer?.completedAt == null
      && carries.find(({ from, courseId, title }) => (
        item.date === from && item.courseId === courseId && item.title === title
      ));
    if (carry) {
      updated.push({ ...item, date: carry.to });
      continue;
    }
    const id = referenceId(item);
    const change = changes[id];
    if (item.done || !Object.hasOwn(changes, id) || !inStudyScope(item, change, startDate)
        || !matchesStudyStock(item, id, previousStock.get(id), change)) {
      updated.push(item);
      continue;
    }
    if (change === null) {
      if (item.timer) updated.push(item);
      continue;
    }
    const revised = updateStudyTask(item, change);
    updated.push(canReviseTimerTask(item, revised, change) ? revised : item);
  }

  const existingIds = new Set(items.map(referenceId));
  const existingTitles = new Set(updated.map(item => item.title));
  for (const { task, skipTitles } of additions) {
    if (existingIds.has(task.id) || [...skipTitles].some(title => existingTitles.has(title))) continue;
    updated.push(isTodo ? seedTodo(task) : { ...task });
    existingTitles.add(task.title);
    existingIds.add(task.id);
  }
  return updated;
}

function applyStudyUpdate(value) {
  return studyStages.reduce((previous, stage) => {
    if (previous[stage.marker] === stage.id) return previous;
    return {
      ...previous,
      tasks: updateStudyList(previous.tasks, true, stage),
      suggestions: updateStudyList(previous.suggestions, false, stage),
      [stage.marker]: stage.id,
    };
  }, value);
}

function readState() {
  let value;
  let alreadyRolledOver = false;
  try {
    value = readSavedState(STORAGE_KEY);
    alreadyRolledOver = Boolean(value);
    if (!alreadyRolledOver) {
      value = readSavedState(BEFORE_TIMERS_KEY);
      if (!value) {
        const legacy = readSavedState(PREVIOUS_STORAGE_KEY);
        if (legacy) value = revisePreviousState(legacy);
      }
    }
  } catch {
    storageAvailable = false;
  }
  if (!value) return seed();

  const revised = applyStudyUpdate(applyCalculatorRevision(applyPlanRevision(alreadyRolledOver ? value : updateTaskPlan(value))));
  if (roundStorageAvailable && revised !== value) writeState(revised);
  return revised;
}

let rounds = readRounds() ?? {};
const state = readState();
const focusClock = window.createReviewFocusClock({
  element, button, icon, findTask: findTodo, maxTimers: maxRunningTimers,
  toggleTask: id => toggleTimer(id, null),
  completeTask: id => setTaskDone(id, true, null),
  restoreFocus: id => focusContentControl("timer-expand-" + id),
  formatCompletion: time => completionFormat.format(new Date(time)),
  notify: toast,
});
const progressWindow = window.createReviewProgressWindow?.({ readSnapshot: readProgressWindow, notify: toast });

function readRounds() {
  try {
    const value = JSON.parse(localStorage.getItem(ROUND_STORAGE_KEY));
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    roundStorageAvailable = false;
    return null;
  }
  return {};
}

function writeState(value) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    storageAvailable = true;
  } catch {
    storageAvailable = false;
  }
}

function save() { writeState(state); }

function refreshState() {
  if (!storageAvailable) return;
  try {
    const latest = readSavedState(STORAGE_KEY);
    if (!latest) return;
    const revised = applyStudyUpdate(applyCalculatorRevision(applyPlanRevision(latest)));
    if (roundStorageAvailable && revised !== latest) writeState(revised);
    Object.assign(state, revised);
  } catch {
    storageAvailable = false;
  }
}

function saveRounds() {
  try {
    localStorage.setItem(ROUND_STORAGE_KEY, JSON.stringify(rounds));
    roundStorageAvailable = true;
  } catch {
    roundStorageAvailable = false;
  }
}

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.flat().filter(child => child != null));
  return node;
}

function icon(name) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  node.setAttribute("viewBox", "0 0 24 24");
  node.setAttribute("fill", "none");
  node.setAttribute("stroke", "currentColor");
  node.setAttribute("stroke-width", "1.7");
  node.setAttribute("stroke-linecap", "round");
  node.setAttribute("stroke-linejoin", "round");
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = iconPaths[name] || "";
  return node;
}

function button(label, className, action, glyph, iconOnly = false) {
  const node = element("button", className, glyph ? icon(glyph) : null, iconOnly ? null : label);
  node.type = "button";
  if (iconOnly) {
    node.setAttribute("aria-label", label);
    node.title = label;
  }
  node.addEventListener("click", action);
  return node;
}

function rememberFocus(node, key) {
  node.dataset.focus = key;
  return node;
}

function badge(courseId) {
  const course = courses.get(courseId);
  const node = element("span", "course-code", course?.abbr ?? "其他");
  if (course) node.dataset.course = courseId;
  return node;
}

function epoch(date) { return Date.parse(date + "T00:00:00Z"); }
function shift(date, amount) { return new Date(epoch(date) + amount * DAY).toISOString().slice(0, 10); }
function weekday(date) { return new Date(epoch(date)).getUTCDay(); }
function month(date) { return Number(date.slice(5, 7)); }
function dayNumber(date) { return Number(date.slice(8, 10)); }
function dateShort(date) { return month(date) + "月" + dayNumber(date) + "日"; }
function dateLong(date) { return dateShort(date) + " · 周" + weekdays[weekday(date)]; }
function fullDate(date) { return date.slice(0, 4) + "年" + dateShort(date); }

function percent(done, total) { return total ? Math.round(done * 100 / total) : 0; }
function tasksFor(date, key = "tasks") {
  const tasks = state[key].filter(task => task.date === date);
  const referenceId = task => key === "tasks" ? task.referenceId : task.id;
  let ordered = tasks;
  if (date === carryTo) {
    tasks.sort((a, b) =>
      Number(b.carriedFrom === carryFrom) - Number(a.carriedFrom === carryFrom)
      || todayCourseOrder.indexOf(a.courseId) - todayCourseOrder.indexOf(b.courseId));
  } else if (nextRevision && date >= nextRevision.startDate) {
    const order = new Map(dayMap.get(date)?.tasks.map((task, index) => [task.id, index]));
    const position = task => order.get(referenceId(task));
    const planned = tasks.filter(task => position(task) != null).sort((a, b) => position(a) - position(b));
    let next = 0;
    ordered = tasks.map(task => position(task) == null ? task : planned[next++]);
  }
  const calculatorId = date + "-fm-ba2";
  if (calculatorRevision?.ids.includes(calculatorId)) {
    const calculator = ordered.find(task => referenceId(task) === calculatorId);
    const base = ordered.find(task => referenceId(task) === date + "-fm");
    if (calculator && base) {
      ordered.splice(ordered.indexOf(calculator), 1);
      ordered.splice(ordered.indexOf(base) + 1, 0, calculator);
    }
  }
  return ordered;
}
function didCheck(item) { return state.checks[item.id] ?? Boolean(item.done); }

function count(items, isChecked = didCheck) {
  return { done: items.filter(isChecked).length, total: items.length };
}

function firstPassCount(groups) {
  const total = { done: 0, total: 0 };
  for (const group of groups) {
    total.total += group.items.length;
    total.done += group.rounds && rounds[group.id]?.history.length
      ? group.items.length
      : count(group.items).done;
  }
  return total;
}

function courseCount(id) {
  return firstPassCount(tracks[id] || []);
}

function readProgressWindow() {
  const tasks = tasksFor(selectedDate);
  const pending = tasks.filter(task => !task.done).map(task => ({
    title: task.title, abbr: courses.get(task.courseId)?.abbr ?? "其他",
  }));
  return {
    dateLabel: dateLong(selectedDate),
    done: tasks.length - pending.length,
    total: tasks.length,
    pending,
    courses: plan.courses.map(course => ({ ...course, ...courseCount(course.id) })),
  };
}

function progressBar(result, label) {
  const bar = element("progress", "progress-bar");
  bar.max = Math.max(1, result.total);
  bar.value = result.done;
  bar.setAttribute("aria-label", label + "，" + result.done + " / " + result.total + " 项");
  return bar;
}

function showView(next, courseId) {
  view = next;
  if (courseId) selectedCourse = courseId;
  render();
  content.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function chooseDate(date, focusKey) {
  selectedDate = date;
  filter = "all";
  render(focusKey);
}

function openDate(date) {
  selectedDate = date;
  listMode = "mine";
  filter = "all";
  showView("plan");
}

function renderNavigation() {
  document.querySelector("#breadcrumb").textContent = labels[view];
  document.querySelector("#header-add").hidden = view !== "plan";
  document.querySelectorAll("#navigation [data-view]").forEach(node => {
    if (node.dataset.view === view) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  });
  const nav = document.querySelector("#course-nav");
  nav.replaceChildren(...plan.courses.map(course => {
    const result = courseCount(course.id);
    const node = button("", "course-link", () => showView("progress", course.id));
    node.append(badge(course.id), element("span", "", course.name), element("span", "pct", percent(result.done, result.total) + "%"));
    if (view === "progress" && selectedCourse === course.id) node.classList.add("active");
    return node;
  }));
  const status = document.querySelector("#storage-status");
  const fullySaved = storageAvailable && roundStorageAvailable;
  status.textContent = fullySaved ? "保存于此浏览器" : "部分修改仅保留在当前页面";
  status.previousElementSibling.classList.toggle("warn", !fullySaved);
  progressWindow?.sync();
}

function heading(title, context) {
  return element("header", "heading-row", element("div", "", element("h1", "", title)),
    context ? element("span", "heading-date", context) : null);
}

function metrics(pairs) {
  return element("div", "hero-metrics", pairs.map(([label, number]) =>
    element("div", "hero-metric", element("span", "", label), element("strong", "", String(number)))));
}

function planHero(tasks) {
  const exam = examMap.get(selectedDate);
  const next = plan.exams.find(item => item.date > selectedDate);
  const day = dayMap.get(selectedDate);
  const kicker = exam ? "考试日" : day?.budget === 0 ? "休息日" : "期末复习计划";
  let foot = "全部考试已结束";
  if (exam) foot = courses.get(exam.courseId).abbr + " " + exam.start + " 开考 · " + exam.cutoff + " 前结束考前复习";
  else if (next) foot = "距离 " + courses.get(next.courseId).abbr + " 开考 " + Math.round((epoch(next.date) - epoch(selectedDate)) / DAY) + " 天";
  const done = tasks.filter(task => task.done).length;
  const courseIds = tasks.map(task => task.courseId).filter(id => courses.has(id));
  const summary = metrics([["待办完成", done + " / " + tasks.length], ["实际用时", "00:00:00"], ["复习科目", new Set(courseIds).size + " 门"]]);
  dailyClock = { tasks, value: summary.children[1].querySelector("strong") };
  return element("section", "hero",
    element("div", "hero-intro", element("div", "hero-kicker", kicker), element("h2", "", dateLong(selectedDate)), element("p", "", foot)),
    summary);
}

function renderCalendar() {
  const first = shift(selectedDate, -((weekday(selectedDate) + 6) % 7));
  const dateRange = Array.from({ length: 7 }, (_, index) => shift(first, index));
  const last = dateRange.at(-1);
  const range = month(first) === month(last)
    ? first.slice(0, 4) + " 年 " + month(first) + " 月"
    : dateShort(first) + " 至 " + dateShort(last);
  const previous = rememberFocus(button("上一周", "icon-button", () => chooseDate(shift(selectedDate, -7), "week-before"), "left", true), "week-before");
  const current = rememberFocus(button("今天", "button ghost", () => chooseDate(today, "week-today")), "week-today");
  const next = rememberFocus(button("下一周", "icon-button", () => chooseDate(shift(selectedDate, 7), "week-after"), "right", true), "week-after");
  const days = dateRange.map(date => {
    const exam = examMap.get(date);
    const isRest = dayMap.get(date)?.budget === 0;
    const total = tasksFor(date).length;
    const tag = exam ? courses.get(exam.courseId).abbr : isRest ? "休" : total ? total + " 项" : "";
    const node = rememberFocus(button("", "day", () => chooseDate(date, "day-" + date)), "day-" + date);
    node.setAttribute("aria-label", fullDate(date) + (tag ? "，" + tag : ""));
    node.setAttribute("aria-pressed", String(date === selectedDate));
    if (date === today) node.setAttribute("aria-current", "date");
    node.append(element("small", "", "周" + weekdays[weekday(date)]), element("strong", "", String(dayNumber(date))),
      element("span", "day-tag" + (exam ? " exam" : isRest ? " rest" : ""), tag));
    return node;
  });
  return element("section", "panel calendar",
    element("div", "calendar-head", element("h2", "", range), element("div", "calendar-actions", previous, current, next)),
    element("div", "calendar-days", days));
}

function selectList(next) {
  listMode = next;
  filter = "all";
  render("tab-" + next);
}

function tabs(myTasks, suggestions) {
  const names = [["mine", "我的待办", myTasks.length], ["reference", "建议计划", suggestions.length]];
  const nodes = names.map(([key, label, total]) => {
    const tab = rememberFocus(button(label, "tab", () => selectList(key)), "tab-" + key);
    tab.id = "tab-" + key;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", "task-panel");
    tab.setAttribute("aria-selected", String(key === listMode));
    tab.tabIndex = key === listMode ? 0 : -1;
    tab.append(element("span", "count-tag", String(total)));
    tab.addEventListener("keydown", event => {
      if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        selectList(event.key === "Home" ? "mine" : event.key === "End" ? "reference" : key === "mine" ? "reference" : "mine");
      }
    });
    return tab;
  });
  const list = element("div", "tabs", nodes);
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", "待办清单");
  return list;
}

function included(task) {
  return state.tasks.some(item => item.referenceId === task.id
    || (item.done && item.date === task.date && item.carriedFrom === carryFrom
      && nextRevision?.carried[item.referenceId] === task.id
      && matchesEarlierPlan(item, item.referenceId, item.carriedFrom)));
}

function adopt(tasks) {
  refreshState();
  const added = tasks.filter(task => !included(task)).map(task => ({
    ...task, id: uid(), referenceId: task.id, done: false,
  }));
  if (!added.length) return;
  state.tasks.push(...added);
  save();
  listMode = "mine";
  filter = "all";
  render("tab-mine");
  toast("已加入 " + added.length + " 项待办");
}

function findTodo(id) {
  return state.tasks.find(task => task.id === id);
}

function toggleTimer(id, focusKey = "timer-toggle-" + id) {
  refreshState();
  const task = findTodo(id);
  if (!task || task.done) return;
  const now = Date.now();
  if (task.timer?.startedAt != null) {
    task.timer = timers.pause(task.timer, now);
  } else {
    const activeCount = state.tasks.filter(item => !item.done && item.timer?.startedAt != null).length;
    if (activeCount >= maxRunningTimers) {
      toast("最多同时运行 " + maxRunningTimers + " 个计时器。请先暂停或完成其中一个。");
      return false;
    }
    task.timer = timers.start(task.timer, now);
  }
  save();
  render(focusKey);
}

function setTaskDone(id, done, focusKey = "check-" + id) {
  refreshState();
  const task = findTodo(id);
  if (!task || Boolean(task.done) === done) return;
  task.done = done;
  task.timer = done ? timers.finish(task.timer) : timers.reopen(task.timer);
  save();
  render(focusKey);
}

function renderTimerValues(widget, now) {
  const { task, box, value, mode } = widget;
  const display = timers.display(task.timer, now);
  const countdown = task.timer?.mode === "down";
  const clock = task.done ? task.timer ? timers.formatClock(display.elapsed) : "—" : display.clock;
  let label = task.done ? "实际用时" : display.expired ? "倒计时已到" : display.modeLabel;
  if (!task.done && countdown && (task.timer.startedAt != null || display.elapsed > 0)) {
    label += " · 已用 " + timers.formatClock(display.elapsed);
  }
  if (value.textContent !== clock) value.textContent = clock;
  if (mode.textContent !== label) mode.textContent = label;
  box.classList.toggle("timer-expired", !task.done && display.expired);
}

function updateClocks() {
  const now = Date.now();
  for (const widget of runningClocks) renderTimerValues(widget, now);
  if (dailyClock) {
    const total = dailyClock.tasks.reduce((sum, task) => sum + timers.elapsed(task.timer, now), 0);
    const clock = timers.formatClock(total);
    if (dailyClock.value.textContent !== clock) dailyClock.value.textContent = clock;
  }
  focusClock.update(now);
}

function taskClock(task) {
  const running = task.timer?.startedAt != null;
  const value = element("strong", "timer-value");
  const mode = element("small", "timer-mode");
  const face = rememberFocus(button("放大计时：" + task.title, "timer-face timer-expand",
    () => focusClock.show(task.id), "expand", true), "timer-expand-" + task.id);
  face.append(value, mode);
  value.setAttribute("role", "timer");
  const controls = task.done ? null : element("div", "timer-controls",
    rememberFocus(button((running ? "暂停计时：" : "开始计时：") + task.title, "icon-button quiet timer-toggle",
      () => toggleTimer(task.id), running ? "pause" : "play", true), "timer-toggle-" + task.id),
    rememberFocus(button("设置计时：" + task.title, "icon-button quiet",
      () => openTimerSettings(task.id), "settings", true), "timer-settings-" + task.id));
  const box = element("div", "task-timer" + (task.done ? " timer-done" : running ? " timer-running" : ""), face, controls);
  const widget = { task, box, value, mode };
  renderTimerValues(widget, Date.now());
  if (running) runningClocks.push(widget);
  return box;
}

function taskRow(task, key) {
  let marker = element("span", "task-marker", icon("list"));
  if (key === "tasks") {
    const checkbox = rememberFocus(element("input", ""), "check-" + task.id);
    checkbox.type = "checkbox";
    checkbox.checked = Boolean(task.done);
    checkbox.setAttribute("aria-label", "标记完成：" + task.title);
    checkbox.addEventListener("change", () => setTaskDone(task.id, checkbox.checked));
    marker = element("label", "check-control", checkbox);
  }
  const label = element("div", "task-main", badge(task.courseId), element("h3", "", task.title));
  const detail = task.detail ? element("p", "task-description", task.detail) : null;
  const carried = task.carriedFrom && task.date === carryTo ? element("small", "task-carry", "12/8 补做") : null;
  const completedAt = task.timer?.completedAt;
  const record = task.done && completedAt != null
    ? element("time", "timer-record", "完成于 " + completionFormat.format(new Date(completedAt)))
    : null;
  if (record) record.dateTime = new Date(completedAt).toISOString();
  const edit = rememberFocus(button("编辑：" + task.title, "icon-button quiet", () => openEditor(key, task), "edit", true), "edit-" + task.id);
  const remove = button("删除：" + task.title, "icon-button quiet danger", () => deleteTask(key, task), "trash", true);
  const actions = element("div", "task-actions", key === "tasks" ? taskClock(task) : null, edit, remove);
  if (key === "suggestions") {
    const add = button(included(task) ? "已加入" : "加入待办", "button ghost", () => adopt([task]));
    add.disabled = included(task);
    actions.prepend(add);
  }
  return element("li", "task" + (task.done ? " done" : ""), marker, element("div", "task-body", label, detail, carried, record), actions);
}

function taskPanel(myTasks, suggestions) {
  const mine = listMode === "mine";
  const key = mine ? "tasks" : "suggestions";
  const source = mine ? myTasks : suggestions;
  const active = mine && filter !== "all" ? source.filter(task => Boolean(task.done) === (filter === "done")) : source;
  let tools;
  if (mine) {
    const filters = [["all", "全部"], ["open", "待完成"], ["done", "已完成"]].map(([value, label]) => {
      const node = rememberFocus(button(label, "filter", () => {
        filter = value;
        render("filter-" + value);
      }), "filter-" + value);
      node.setAttribute("aria-pressed", String(filter === value));
      return node;
    });
    tools = element("div", "task-tools", element("div", "filters", filters), element("p", "", "修改自动保存在此浏览器"));
  } else {
    const add = button("补入缺少的建议", "button ghost", () => adopt(suggestions), "plus");
    add.disabled = suggestions.every(included);
    tools = element("div", "task-tools", element("p", "", "建议可编辑，再按需加入待办。"), add);
  }
  const emptyText = source.length ? "这个筛选下没有任务" : dayMap.get(selectedDate)?.budget === 0 ? "这一天留空" : "这一天还没有任务";
  const empty = element("div", "empty", element("span", "", icon("list")), element("strong", "", emptyText),
    !source.length ? button("新增任务", "button ghost", () => openEditor(key), "plus") : null);
  const list = active.length ? element("ul", "task-list", active.map(task => taskRow(task, key))) : empty;
  const body = element("div", "", tools, list);
  body.id = "task-panel";
  body.setAttribute("role", "tabpanel");
  body.setAttribute("aria-labelledby", "tab-" + listMode);
  const note = dayMap.get(selectedDate)?.note;
  return element("section", "panel tasks",
    element("div", "panel-head", element("div", "", element("h2", "", "任务清单")),
      button(mine ? "添加任务" : "新增建议", "button secondary", () => openEditor(key), "plus")),
    tabs(myTasks, suggestions), body, note ? element("div", "plan-note", icon("info"), note) : null);
}

function examPreview() {
  return element("aside", "panel side-panel",
    element("div", "panel-head", element("h2", "", "考试安排"), button("查看全部", "button ghost", () => showView("exams"))),
    element("div", "exam-list", plan.exams.map(exam => {
      const course = courses.get(exam.courseId);
      const node = button("", "exam-row", () => openDate(exam.date));
      node.append(badge(course.id), element("span", "", element("strong", "", course.name),
        element("small", "", dateLong(exam.date))), element("time", "", exam.start));
      node.setAttribute("aria-label", course.name + "，" + dateLong(exam.date) + " " + exam.start + "，查看当天计划");
      return node;
    })));
}

function planView() {
  const myTasks = tasksFor(selectedDate);
  return [
    heading("每日计划", "2026–27 学年 · 第一学期"),
    planHero(myTasks),
    renderCalendar(),
    element("div", "board", taskPanel(myTasks, tasksFor(selectedDate, "suggestions")), examPreview()),
  ];
}

function roundLabel(number) {
  return "第 " + number + " 轮";
}

function startNextRound(group, displayedRound) {
  if (roundStorageAvailable) rounds = readRounds() ?? rounds;
  const active = rounds[group.id];
  if ((active?.history.length ?? 0) !== displayedRound) {
    render("track-" + group.items[0].id);
    return;
  }
  const hasCompleted = group.items.length > 0 && group.items.every(
    active ? item => Boolean(active.checks[item.id]) : didCheck,
  );
  if (!hasCompleted) return;
  const history = [...(active?.history ?? []), {
    completedOn: new Date().toISOString(),
    total: group.items.length,
  }];
  rounds[group.id] = { history, checks: {} };
  saveRounds();
  render("track-" + group.items[0].id);
  toast(group.title + "已开启" + roundLabel(history.length + 1));
}

function roundFooter(group, amount, history) {
  const complete = amount.total > 0 && amount.done === amount.total;
  const advance = button("开启下一轮", complete ? "button primary" : "button secondary", () => startNextRound(group, history.length));
  advance.disabled = !complete;
  const message = element("span", "round-status", complete
    ? "本轮已完成"
    : "本轮还剩 " + (amount.total - amount.done) + " 项");
  const footer = element("div", "round-footer", element("div", "round-actions", message, advance));
  if (!history.length) return footer;

  const rows = history.map((entry, index) => {
    const time = element("time", "", roundDateFormat.format(new Date(entry.completedOn)));
    time.dateTime = entry.completedOn;
    return element("li", "", element("span", "", roundLabel(index + 1) + " · " + entry.total + " 项全完成"), time);
  });
  const details = element("details", "round-history",
    element("summary", "", "往轮记录 · " + history.length + " 轮"), element("ul", "", rows));
  details.open = expandedRoundHistories.has(group.id);
  details.addEventListener("toggle", () => {
    if (details.open) expandedRoundHistories.add(group.id);
    else expandedRoundHistories.delete(group.id);
  });
  footer.append(details);
  return footer;
}

function trackCard(group) {
  const active = group.rounds ? rounds[group.id] : undefined;
  const history = active?.history ?? [];
  const number = group.rounds ? roundLabel(history.length + 1) : "";
  const checks = active?.checks ?? state.checks;
  const isChecked = active ? item => Boolean(checks[item.id]) : didCheck;
  const groupCount = count(group.items, isChecked);
  const title = element("h3", "", group.title);
  title.id = "heading-" + group.id;
  const card = element("section", "panel track",
    element("div", "track-head", element("div", "track-title", title, number ? element("span", "round-badge", number) : null),
      element("small", "", groupCount.done + " / " + groupCount.total + " 项")),
    progressBar(groupCount, number ? group.title + " " + number : group.title),
    element("ul", "", group.items.map(item => {
      const input = rememberFocus(element("input", ""), "track-" + item.id);
      input.type = "checkbox";
      input.checked = isChecked(item);
      input.addEventListener("change", () => {
        const focusKey = "track-" + item.id;
        if (group.rounds && roundStorageAvailable) rounds = readRounds() ?? rounds;
        const current = group.rounds ? rounds[group.id] : undefined;
        if ((current?.history.length ?? 0) === history.length) {
          if (current) {
            current.checks[item.id] = input.checked;
            saveRounds();
          } else {
            state.checks[item.id] = input.checked;
            save();
          }
        }
        render(focusKey);
      });
      return element("li", "", element("label", "track-row", input, element("span", "", item.label)));
    })),
    group.rounds ? roundFooter(group, groupCount, history) : null);
  card.setAttribute("aria-labelledby", title.id);
  return card;
}

function progressView() {
  const all = firstPassCount(Object.values(tracks).flat());
  const course = courses.get(selectedCourse);
  const result = courseCount(selectedCourse);
  const courseSwitch = element("div", "course-switch", plan.courses.map(item => {
    const amount = courseCount(item.id);
    const node = rememberFocus(button("", "course-tile", () => {
      selectedCourse = item.id;
      render("course-" + item.id);
    }), "course-" + item.id);
    node.setAttribute("aria-pressed", String(item.id === selectedCourse));
    node.setAttribute("aria-label", item.name + "，完成 " + percent(amount.done, amount.total) + "%");
    node.append(badge(item.id), element("span", "tile-label", element("strong", "", percent(amount.done, amount.total) + "%"),
      amount.done + " / " + amount.total), progressBar(amount, item.name));
    return node;
  }));
  courseSwitch.setAttribute("role", "group");
  courseSwitch.setAttribute("aria-label", "选择课程");
  const cards = (tracks[selectedCourse] || []).map(trackCard);
  return [
    heading("复习进度", "按章节、词表和题型追踪"),
    element("section", "hero", element("div", "hero-intro", element("p", "hero-kicker", "六门课程"),
      element("h2", "", percent(all.done, all.total) + "%"), element("p", "", "总进度汇总首轮和常规项目。后续背诵轮次在各卡片中单独记录。")),
      metrics([["已完成", all.done + " 项"], ["待完成", (all.total - all.done) + " 项"], ["总项目", all.total + " 项"]])),
    courseSwitch,
    element("section", "panel course-progress",
      element("div", "panel-head", element("div", "", element("h2", "", course.name),
        element("p", "", "已完成 " + result.done + " / " + result.total + " 项")), element("span", "big-pct", percent(result.done, result.total) + "%")),
      progressBar(result, course.name + "总进度")),
    element("div", "track-grid", cards),
  ];
}

function examsView() {
  const cards = plan.exams.map(exam => {
    const course = courses.get(exam.courseId);
    return element("article", "panel exam-card", badge(course.id), element("h2", "", course.name),
      element("p", "exam-date", dateLong(exam.date)), element("p", "exam-time", exam.start + "–" + exam.end),
      element("p", "cutoff", "考前复习截止 " + exam.cutoff),
      button("查看当日计划", "button secondary", () => openDate(exam.date), "calendar"));
  });
  return [heading("考试安排", "北京时间"), element("div", "exam-grid", cards)];
}

function focusContentControl(focusKey) {
  const target = [...content.querySelectorAll("[data-focus]")].find(node => node.dataset.focus === focusKey);
  (target || content).focus({ preventScroll: true });
}

function render(focusKey) {
  runningClocks.length = 0;
  dailyClock = null;
  renderNavigation();
  const nodes = view === "plan" ? planView() : view === "progress" ? progressView() : examsView();
  content.replaceChildren(...nodes);
  updateClocks();
  if (focusKey) focusContentControl(focusKey);
}

function uid() {
  return globalThis.crypto?.randomUUID?.() || ("task-" + Date.now() + "-" + Math.random().toString(36).slice(2, 11));
}

function toast(message, action) {
  clearTimeout(toastTimer);
  undoToast = action;
  document.querySelector("#toast-message").textContent = message;
  document.querySelector("#toast-action").hidden = !action;
  document.querySelector("#toast").hidden = false;
  if (!action) toastTimer = setTimeout(hideToast, 3200);
}

function hideToast() {
  document.querySelector("#toast").hidden = true;
  undoToast = undefined;
  clearTimeout(toastTimer);
}

function deleteTask(key, task) {
  refreshState();
  const position = state[key].findIndex(item => item.id === task.id);
  if (position === -1) return;
  const [removed] = state[key].splice(position, 1);
  if (removed.timer?.startedAt != null) removed.timer = timers.pause(removed.timer);
  save();
  render("tab-" + listMode);
  toast("任务已删除", () => {
    refreshState();
    state[key].splice(position, 0, removed);
    save();
    render("tab-" + listMode);
    toast("已撤销删除");
  });
}

function openEditor(key, task) {
  dialogContext = { key, id: task?.id };
  taskForm.reset();
  document.querySelector("#dialog-context").textContent = key === "tasks" ? "我的待办" : "建议计划";
  document.querySelector("#dialog-title").textContent = task ? "编辑任务" : "新增任务";
  taskForm.elements.title.value = task?.title || "";
  taskForm.elements.course.value = task?.courseId || "ae";
  taskForm.elements.date.value = task?.date || selectedDate;
  taskForm.elements.detail.value = task?.detail || "";
  taskForm.elements.title.setCustomValidity("");
  dialog.showModal();
  taskForm.elements.title.focus();
}

function showCountdownFields() {
  const countdown = timerForm.elements.mode.value === "down";
  document.querySelector("#countdown-fields").hidden = !countdown;
  timerMinutes.disabled = !countdown;
  timerMinutes.required = countdown;
}

function openTimerSettings(id) {
  refreshState();
  const task = findTodo(id);
  if (!task || task.done) return;
  timerTaskId = id;
  timerForm.elements.mode.value = task.timer?.mode ?? "up";
  timerMinutes.value = task.timer?.targetMinutes || "";
  document.querySelector("#timer-task-title").textContent = task.title;
  showCountdownFields();
  timerDialog.showModal();
}

document.querySelectorAll("[data-icon]").forEach(node => node.append(icon(node.dataset.icon)));
document.querySelectorAll("[data-view]").forEach(node => node.addEventListener("click", () => showView(node.dataset.view)));
const progressWindowToggle = document.querySelector("#progress-window-toggle");
if (progressWindow && progressWindowToggle) {
  progressWindowToggle.hidden = false;
  progressWindowToggle.addEventListener("click", () => progressWindow.toggle(progressWindowToggle));
}
document.querySelector("#header-add").addEventListener("click", () => openEditor(listMode === "mine" ? "tasks" : "suggestions"));
document.querySelector("#dialog-close").addEventListener("click", () => dialog.close());
document.querySelector("#dialog-cancel").addEventListener("click", () => dialog.close());
document.querySelector("#timer-close").addEventListener("click", () => timerDialog.close());
document.querySelector("#timer-cancel").addEventListener("click", () => timerDialog.close());
timerForm.addEventListener("change", showCountdownFields);
timerForm.addEventListener("submit", event => {
  event.preventDefault();
  refreshState();
  const task = findTodo(timerTaskId);
  if (task && !task.done) {
    const mode = timerForm.elements.mode.value;
    task.timer = {
      ...(task.timer ?? timers.create()),
      mode, targetMinutes: mode === "down" ? timerMinutes.valueAsNumber : 0,
    };
    save();
  }
  timerDialog.close();
  render("timer-settings-" + timerTaskId);
});
document.querySelector("#toast-action").addEventListener("click", () => { if (undoToast) undoToast(); });
window.addEventListener("storage", event => {
  if (event.key === STORAGE_KEY && storageAvailable) {
    refreshState();
    render(document.activeElement?.dataset.focus);
    return;
  }
  if (event.key !== ROUND_STORAGE_KEY || !roundStorageAvailable) return;
  rounds = readRounds() ?? rounds;
  if (view === "progress") render(document.activeElement?.dataset.focus);
  else renderNavigation();
});
taskForm.elements.title.addEventListener("input", () => taskForm.elements.title.setCustomValidity(""));
taskForm.elements.course.append(...plan.courses.map(course => {
  const option = element("option", "", course.name);
  option.value = course.id;
  return option;
}), new Option("其他", "other"));

taskForm.addEventListener("submit", event => {
  event.preventDefault();
  if (!dialogContext) return;
  const { key, id } = dialogContext;
  const title = taskForm.elements.title.value.trim();
  if (!title) {
    taskForm.elements.title.setCustomValidity("请输入任务名称。");
    taskForm.elements.title.reportValidity();
    return;
  }
  const values = {
    title, courseId: taskForm.elements.course.value, date: taskForm.elements.date.value,
    detail: taskForm.elements.detail.value.trim(),
  };
  refreshState();
  const task = id ? state[key].find(item => item.id === id) : null;
  if (id && !task) {
    dialog.close();
    toast("此任务已删除");
    return;
  }
  if (task) Object.assign(task, values);
  else state[key].push({ id: uid(), ...values, ...(key === "tasks" ? { done: false } : {}) });
  selectedDate = values.date;
  filter = "all";
  save();
  dialog.close();
  render("tab-" + listMode);
  toast(task ? "任务已更新" : "任务已添加");
});

render();
content.querySelector(".hero")?.classList.add("intro-motion");
setInterval(() => {
  if (!document.hidden && (focusClock.visibleInPage || runningClocks.length || dailyClock?.tasks.some(task => task.timer?.startedAt != null))) updateClocks();
}, 250);
document.addEventListener("visibilitychange", updateClocks);
