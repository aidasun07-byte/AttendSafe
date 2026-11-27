"use strict";

const WEEKS_PER_SEMESTER = 15;
const STORAGE_KEY = "attendsafe.courses.v1";

const LANGUAGE_KEY = "attendsafe.language";
const THEME_KEY = "attendsafe.theme";
const TONES = { normal: "good", risk: "warn", reached: "warn", exceeded: "bad" };
const LOCALIZED_ATTRIBUTES = ["aria-label", "title", "placeholder"];

const cards = document.querySelector("#cards");
const template = document.querySelector("#card-template");
const addButton = document.querySelector("#add");
const courseDialog = document.querySelector("#course-dialog");
const deleteDialog = document.querySelector("#delete-dialog");
const form = document.querySelector("#course-form");
const nameField = form.elements.namedItem("name");
const { hours: hoursField, period: periodField, missed: missedField } = form.elements;
const semesterLoad = document.querySelector("#semester-load");
const storageWarning = document.querySelector("#storage-warning");

let editingCourse = null;
let deletingCourse = null;
let courseStorageError = "";
let settingsStorageError = false;
let language = "ru";
let percentageFormat;
let hoursFormat;
let courses = loadCourses();

function t(key, value) {
  const text = translations[language][key];
  return value === undefined ? text : text.replace("{value}", value);
}

function translate(root) {
  root.querySelectorAll("[data-i18n]").forEach((element) => {
    element.textContent = t(element.dataset.i18n);
  });
  for (const attribute of LOCALIZED_ATTRIBUTES) {
    const marker = "data-i18n-" + attribute;
    root.querySelectorAll("[" + marker + "]").forEach((element) => {
      element.setAttribute(attribute, t(element.getAttribute(marker)));
    });
  }
}

function renderStorageWarning() {
  const messages = [];
  if (courseStorageError) messages.push(t(courseStorageError));
  if (settingsStorageError) messages.push(t("settingsError"));
  storageWarning.textContent = messages.join(" ");
  storageWarning.hidden = messages.length === 0;
}

function readSetting(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSetting(key, value) {
  try {
    localStorage.setItem(key, value);
    settingsStorageError = false;
  } catch {
    settingsStorageError = true;
  }
  renderStorageWarning();
}

function semesterHours(hours, period) {
  return period === "week" ? hours * WEEKS_PER_SEMESTER : hours;
}

function isValidCourse(course) {
  if (!course || typeof course.name !== "string" || !course.name.trim()) return false;
  if (course.period !== "week" && course.period !== "semester") return false;
  const total = semesterHours(course.hours, course.period);
  return Number.isSafeInteger(course.hours) && Number.isSafeInteger(total) && total > 0
    && Number.isSafeInteger(course.missed) && course.missed >= 0 && course.missed <= total;
}

function loadCourses() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    if (!Array.isArray(saved) || !saved.every(isValidCourse)) throw new Error("Invalid course data");
    return saved;
  } catch {
    courseStorageError = "loadError";
    return [];
  }
}

function saveCourses() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(courses));
    courseStorageError = "";
  } catch {
    courseStorageError = "saveError";
  }
  renderStorageWarning();
}

function attendance(course) {
  const total = semesterHours(course.hours, course.period);
  const percent = (course.missed / total) * 100;
  const limit = Math.floor(total / 4);
  const reserve = Math.max(0, limit - course.missed);

  // Compare integer ratios so rounding and floating-point precision cannot change the status.
  const exactTotal = BigInt(total);
  const missed = BigInt(course.missed);
  const quarter = missed * 4n;
  let status = "risk";
  if (quarter > exactTotal) status = "exceeded";
  else if (quarter === exactTotal) status = "reached";
  else if (missed * 5n < exactTotal) status = "normal";

  return { total, percent, limit, reserve, status };
}

function renderCourses() {
  cards.replaceChildren();
  cards.hidden = courses.length === 0;
  document.querySelector("#empty").hidden = courses.length > 0;
  let risk = 0;
  let exceeded = 0;

  for (const course of courses) {
    const { total, percent, limit, reserve, status } = attendance(course);
    const card = template.content.firstElementChild.cloneNode(true);
    const meter = card.querySelector(".meter");
    const totalLabel = t("totalHours", hoursFormat.format(total));
    const formattedPercent = percentageFormat.format(percent);
    const roundedToThreshold = (formattedPercent === "25" && status !== "reached")
      || (formattedPercent === "20" && BigInt(course.missed) * 5n !== BigInt(total));

    if (status === "risk") risk++;
    if (status === "exceeded") exceeded++;
    translate(card);
    card.dataset.tone = TONES[status];
    card.querySelector(".course-icon use").setAttribute("href", "#book");
    card.querySelector(".status").textContent = t(status);
    card.querySelector("h3").textContent = course.name;
    card.querySelector(".total").textContent = totalLabel + " · " + t("missedHours", hoursFormat.format(course.missed));
    card.querySelector(".metric strong").textContent = (roundedToThreshold ? "≈ " : "") + formattedPercent + "%";
    card.querySelector(".limit strong").textContent = t("hourValue", hoursFormat.format(limit));
    card.querySelector(".reserve strong").textContent = t("hourValue", hoursFormat.format(reserve));
    const alert = card.querySelector(".course-alert");
    const exceededLimit = status === "exceeded";
    alert.hidden = !exceededLimit && reserve !== 0;
    if (!alert.hidden) {
      alert.textContent = t(exceededLimit ? "exceededAlert" : "zeroAlert");
      alert.classList.toggle("course-alert-warning", !exceededLimit);
    }
    meter.setAttribute("aria-valuenow", String(percent));
    meter.firstElementChild.style.width = percent + "%";

    card.querySelector(".edit").addEventListener("click", () => openCourse(course));
    card.querySelector(".delete").addEventListener("click", () => {
      deletingCourse = course;
      document.querySelector("#delete-name").textContent = course.name;
      deleteDialog.showModal();
    });
    cards.append(card);
  }

  document.querySelector("#summary-total").textContent = courses.length;
  document.querySelector("#summary-risk").textContent = risk;
  document.querySelector("#summary-exceeded").textContent = exceeded;
}

function updateLoad() {
  const total = semesterHours(hoursField.valueAsNumber, periodField.value);
  const validTotal = Number.isSafeInteger(total) && total > 0;
  if (validTotal) missedField.max = String(total);
  else missedField.removeAttribute("max");
  semesterLoad.hidden = periodField.value !== "week";
  semesterLoad.textContent = semesterLoad.hidden ? "" : validTotal
    ? t("totalHours", hoursFormat.format(total)) : t("weeklyHint");
}

function validateCourseForm() {
  const hours = hoursField.valueAsNumber;
  const missed = missedField.valueAsNumber;
  const total = semesterHours(hours, periodField.value);
  nameField.setCustomValidity(nameField.value.trim() ? "" : t("nameError"));
  let hoursError = "";
  if (!Number.isInteger(hours) || hours < 1) hoursError = "hoursError";
  else if (!Number.isSafeInteger(total)) hoursError = "hoursRangeError";
  hoursField.setCustomValidity(hoursError ? t(hoursError) : "");
  let missedError = "";
  if (!Number.isInteger(missed) || missed < 0) missedError = "missedError";
  else if (Number.isSafeInteger(total) && total > 0 && missed > total) missedError = "missedRangeError";
  missedField.setCustomValidity(missedError ? t(missedError) : "");
  return form.reportValidity();
}

function renderCourseDialogTitle() {
  document.querySelector("#dialog-title").textContent = t(editingCourse ? "editCourse" : "add");
}

function openCourse(course = null) {
  editingCourse = course;
  form.reset();
  renderCourseDialogTitle();
  if (course) {
    nameField.value = course.name;
    hoursField.value = course.hours;
    periodField.value = course.period;
    missedField.value = course.missed;
  }
  updateLoad();
  courseDialog.showModal();
  nameField.focus();
}

addButton.addEventListener("click", () => openCourse());
hoursField.addEventListener("input", updateLoad);
periodField.addEventListener("change", updateLoad);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const course = {
    name: nameField.value,
    hours: hoursField.valueAsNumber,
    period: periodField.value,
    missed: missedField.valueAsNumber
  };
  if (!validateCourseForm() || !isValidCourse(course)) return;

  if (editingCourse) Object.assign(editingCourse, course);
  else courses.push(course);

  saveCourses();
  courseDialog.close();
  renderCourses();
  addButton.focus();
});

deleteDialog.querySelector("form").addEventListener("submit", (event) => {
  event.preventDefault();
  courses = courses.filter((course) => course !== deletingCourse);
  deletingCourse = null;
  saveCourses();
  deleteDialog.close();
  renderCourses();
  addButton.focus();
});
document.querySelectorAll("[data-close]").forEach((button) => {
  button.addEventListener("click", () => button.closest("dialog").close());
});

const navigation = document.querySelectorAll("[data-panel]");
navigation.forEach((button) => {
  button.addEventListener("click", () => {
    navigation.forEach((item) => {
      const selected = item === button;
      item.setAttribute("aria-pressed", selected);
      document.getElementById(item.dataset.panel).hidden = !selected;
    });
  });
});

const languages = document.querySelectorAll("[data-language]");
const themeButton = document.querySelector(".theme");

function renderThemeButton() {
  const dark = document.documentElement.dataset.theme === "dark";
  const label = t(dark ? "lightTheme" : "darkTheme");
  themeButton.querySelector("use").setAttribute("href", dark ? "#sun" : "#moon");
  themeButton.setAttribute("aria-label", label);
  themeButton.title = label;
}

function setLanguage(value) {
  language = Object.hasOwn(translations, value) ? value : "ru";
  document.documentElement.lang = language;
  percentageFormat = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
  hoursFormat = new Intl.NumberFormat(language);
  for (const button of languages) {
    button.setAttribute("aria-pressed", button.dataset.language === language);
  }
  translate(document);
  renderStorageWarning();
  renderThemeButton();
  renderCourseDialogTitle();
  updateLoad();
  renderCourses();
}

const savedTheme = readSetting(THEME_KEY);
document.documentElement.dataset.theme = savedTheme === "dark" || savedTheme === "light"
  ? savedTheme : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
setLanguage(readSetting(LANGUAGE_KEY));

for (const button of languages) {
  button.addEventListener("click", () => {
    setLanguage(button.dataset.language);
    writeSetting(LANGUAGE_KEY, language);
  });
}

themeButton.addEventListener("click", () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
  renderThemeButton();
  writeSetting(THEME_KEY, root.dataset.theme);
});

