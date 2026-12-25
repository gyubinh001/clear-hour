// Clear Hour's page. It owns the page state and every operation on it, so the page's
// own buttons and the agent's actions run one set of rules. air.js does the reading and
// the maths; this file draws it and keeps what the visitor chose.
import {
  DEFAULT_TARGET,
  MAX_PRECIP_PROBABILITY,
  TARGETS,
  fetchConditions,
  findWindows,
  clampDuration,
  localDate,
  localTimeToEpoch,
  nameLocation,
  nextDate,
  searchPlaces,
  target as targetFor,
  weatherWord,
  weekdayName,
} from "./air.js";

const STORE_KEY = "clear-hour-page-v1";

/** The places offered before the visitor has searched for one. */
const SUGGESTED = [
  { name: "Incheon", latitude: 37.456, longitude: 126.705, region: "South Korea" },
  { name: "Seoul", latitude: 37.566, longitude: 126.978, region: "South Korea" },
  { name: "London", latitude: 51.507, longitude: -0.128, region: "United Kingdom" },
  { name: "New York", latitude: 40.713, longitude: -74.006, region: "United States" },
  { name: "Delhi", latitude: 28.614, longitude: 77.209, region: "India" },
  { name: "Nairobi", latitude: -1.292, longitude: 36.822, region: "Kenya" },
];

/**
 * The page object. One instance is created at startup and exported as App.page.
 */
export class App {
  /** The icon markup for each kind of weather. */
  static ICONS = {
    sun: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><g stroke-linecap="round"><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6"/></g></svg>',
    cloud: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 18h9.3a3.6 3.6 0 0 0 .3-7.2 5.1 5.1 0 0 0-9.8-1.1A3.9 3.9 0 0 0 7.2 18z"/></svg>',
    rain: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 14.6h9.3a3.6 3.6 0 0 0 .3-7.2A5.1 5.1 0 0 0 7 6.3a3.9 3.9 0 0 0 .2 8.3z"/><g stroke-linecap="round"><path d="M8.6 17.4l-.7 2.6M12.3 17.4l-.7 2.6M16 17.4l-.7 2.6"/></g></svg>',
    snow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 14.6h9.3a3.6 3.6 0 0 0 .3-7.2A5.1 5.1 0 0 0 7 6.3a3.9 3.9 0 0 0 .2 8.3z"/><g stroke-linecap="round"><path d="M9 18.2v.1M12.3 19.4v.1M15.6 18.2v.1"/></g></svg>',
    storm: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 13.8h9.3a3.6 3.6 0 0 0 .3-7.2A5.1 5.1 0 0 0 7 5.5a3.9 3.9 0 0 0 .2 8.3z"/><path d="M12.6 15.2l-2.2 3.4h2.1l-1 2.8 3.2-3.9h-2.1z"/></svg>',
  };

  /**
   * Create the page object and make it the current one, which the site actions use.
   */
  constructor() {
    App.page = this;
  }

  /** The page state, as the page itself keeps it. */
  state = {
    place: null,
    target: DEFAULT_TARGET,
    results: [],
    conditions: null,
    windows: [],
    plans: [],
    prefs: { durationMinutes: 120, day: "next48", daylightOnly: true },
    status: "",
    busy: false,
    lastLoaded: "",
    version: 0,
  };

  /**
   * Start the page: read what was saved, load the place if there is one, draw it all.
   */
  static async start() {
    new App();
    App.page.restore();
    App.page.bind();
    App.page.render();
    if (App.page.state.place) {
      await App.page.load();
    }
  }

  /**
   * Put back the place, target and plans saved in this browser.
   */
  restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
      if (!saved) {
        return;
      }
      if (saved.place && typeof saved.place.latitude === "number") {
        this.state.place = saved.place;
      }
      if (saved.target && TARGETS[saved.target]) {
        this.state.target = saved.target;
      }
      if (Array.isArray(saved.plans)) {
        this.state.plans = saved.plans.slice(0, 20);
      }
      if (saved.prefs) {
        this.state.prefs = { ...this.state.prefs, ...saved.prefs };
      }
    } catch (error) {
      // A browser that blocks storage keeps the page working without saved choices.
    }
  }

  /**
   * Save the visitor's choices for the next visit.
   */
  save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        place: this.state.place,
        target: this.state.target,
        plans: this.state.plans,
        prefs: this.state.prefs,
      }));
    } catch (error) {
      // Nothing to do: the page works without storage.
    }
  }

  /**
   * Wire the page's own controls to the operations below.
   */
  bind() {
    const form = document.querySelector("#place-form");
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = document.querySelector("#place-input");
      App.page.search(input?.value || "").then(() => {
        input?.blur();
      });
    });

    document.querySelector("#locate-button")?.addEventListener("click", () => {
      App.page.useMyLocation();
    });

    const group = document.querySelector("#target-group");
    group?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-target]");
      if (button) {
        App.page.setTarget(button.dataset.target);
      }
    });

    document.querySelector("#duration")?.addEventListener("change", (event) => {
      App.page.setPrefs({ durationMinutes: Number(event.target.value) });
    });
    document.querySelector("#day")?.addEventListener("change", (event) => {
      App.page.setPrefs({ day: event.target.value });
    });
    document.querySelector("#daylight")?.addEventListener("change", (event) => {
      App.page.setPrefs({ daylightOnly: event.target.checked });
    });

    document.querySelector("#suggested")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-place]");
      if (!button) {
        return;
      }
      const place = SUGGESTED.find((candidate) => candidate.name === button.dataset.place);
      if (place) {
        App.page.usePlace({ ...place, id: `suggested-${place.name}`, timezone: "auto" });
      }
    });

    document.querySelector("#window-list")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-plan-start]");
      if (button) {
        App.page.planOuting({
          start: button.dataset.planStart,
          durationMinutes: Number(button.dataset.planDuration),
          label: button.dataset.planLabel || "",
        });
      }
    });

    document.querySelector("#plan-list")?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-cancel-id]");
      if (button) {
        App.page.cancelPlan(button.dataset.cancelId);
      }
    });

    document.querySelector("#copy-network")?.addEventListener("click", (event) => {
      const button = event.currentTarget;
      const text = button.dataset.url || "";
      navigator.clipboard?.writeText(text).then(() => {
        button.textContent = "Copied";
        setTimeout(() => {
          button.textContent = "Copy";
        }, 1600);
      }).catch(() => {});
    });
  }

  /**
   * Search for places by name, through the page's own form.
   *
   * :param query: What the visitor typed.
   * :return: A promise of the result: the places found, or a refusal.
   */
  async search(query) {
    const name = String(query || "").trim();
    if (name.length < 2) {
      return this.refuse("Type at least two letters of a place name.", "place-input");
    }
    this.state.busy = true;
    this.say("Searching for places…");
    this.render();
    try {
      const results = await searchPlaces(name);
      this.state.results = results;
      if (!results.length) {
        this.say(`No place matched “${name}”. Try a town, a city or a region.`);
      } else {
        this.say(`${results.length} place${results.length === 1 ? "" : "s"} found. Choose one.`);
      }
      this.state.busy = false;
      this.render();
      return { ok: true, results: this.state.results, status: this.state.status };
    } catch (error) {
      this.state.busy = false;
      this.state.results = [];
      this.say("The place search did not answer. Check the connection and try again.");
      this.render();
      return this.refuse("The place search did not answer.", "place-input");
    }
  }

  /**
   * Take one of the search results and load the air for it.
   *
   * :param id: The place id from the last search.
   * :return: A promise of the new state.
   */
  async chooseResult(id) {
    const place = this.state.results.find((candidate) => candidate.id === `${id}`);
    if (!place) {
      return this.refuse("That place is not in the last search results.", "place");
    }
    return this.usePlace(place);
  }

  /**
   * Make a place the current one and read its air.
   *
   * :param place: A place with a name and coordinates.
   * :return: A promise of the new state, or a refusal.
   */
  async usePlace(place) {
    if (!place || typeof place.latitude !== "number" || typeof place.longitude !== "number") {
      return this.refuse("A place needs a name and coordinates.", "place");
    }
    this.state.place = {
      name: place.name,
      region: place.region || "",
      latitude: place.latitude,
      longitude: place.longitude,
      timezone: place.timezone || "auto",
    };
    this.state.results = [];
    this.save();
    return this.load();
  }

  /**
   * Use the browser's own location, with the visitor's permission.
   *
   * :return: A promise of the new state, or a refusal when it is not available.
   */
  async useMyLocation() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      return this.refuse("This browser cannot share a location. Search for a place instead.", "place-input");
    }
    this.say("Asking the browser for your location…");
    this.render();
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(async (position) => {
        const place = await nameLocation(position.coords.latitude, position.coords.longitude);
        resolve(await this.usePlace(place));
      }, () => {
        this.say("The browser did not share a location. Search for a place instead.");
        this.render();
        resolve(this.refuse("The browser did not share a location.", "place-input"));
      }, { timeout: 12000, maximumAge: 600000 });
    });
  }

  /**
   * Read the air and the weather for the current place.
   *
   * :return: A promise of the new state.
   */
  async load() {
    if (!this.state.place) {
      return this.refuse("Choose a place first.", "place");
    }
    const place = this.state.place;
    this.state.busy = true;
    this.say(`Reading the air over ${place.name}…`);
    this.render();
    try {
      const conditions = await fetchConditions(place.latitude, place.longitude);
      this.state.conditions = conditions;
      this.state.lastLoaded = new Date().toISOString();
      this.state.busy = false;
      this.refreshWindows();
      this.say("");
      this.render();
      return this.getState();
    } catch (error) {
      this.state.busy = false;
      this.say("The air-quality service did not answer. Try again in a moment.");
      this.render();
      return this.refuse("The air-quality service did not answer.", "place");
    }
  }

  /**
   * Choose the target level.
   *
   * :param key: "aqg", "it4" or "it3".
   * :return: The new state, or a refusal.
   */
  setTarget(key) {
    if (!TARGETS[key]) {
      return this.refuse("Choose the WHO guideline, interim target 4 or interim target 3.", "target");
    }
    this.state.target = key;
    this.bump();
    this.save();
    this.refreshWindows();
    this.render();
    return this.getState();
  }

  /**
   * Change how long the outing is, which day it is on, and whether it must be daylight.
   *
   * :param prefs: Any of durationMinutes, day and daylightOnly.
   * :return: The new state.
   */
  setPrefs(prefs = {}) {
    if (prefs.durationMinutes !== undefined) {
      this.state.prefs.durationMinutes = clampDuration(prefs.durationMinutes);
    }
    if (prefs.day !== undefined) {
      this.state.prefs.day = ["today", "tomorrow", "next48"].includes(prefs.day) ? prefs.day : "next48";
    }
    if (prefs.daylightOnly !== undefined) {
      this.state.prefs.daylightOnly = Boolean(prefs.daylightOnly);
    }
    this.save();
    this.refreshWindows();
    this.render();
    return this.getState();
  }

  /**
   * Work out the best windows for the current choice, from the conditions already read.
   *
   * @return {Array} The windows, newest calculation.
   */
  refreshWindows() {
    if (!this.state.conditions) {
      this.state.windows = [];
      return this.state.windows;
    }
    this.state.windows = findWindows(this.state.conditions, {
      target: this.state.target,
      durationMinutes: this.state.prefs.durationMinutes,
      day: this.state.prefs.day,
      daylightOnly: this.state.prefs.daylightOnly,
      now: new Date(),
    });
    return this.state.windows;
  }

  /**
   * Answer the best windows for a question, without changing the page.
   *
   * :param args: Any of day, durationMinutes and daylightOnly.
   * :return: The windows, the target used and when they were worked out.
   */
  findCleanWindows(args = {}) {
    if (!this.state.conditions) {
      return this.refuse("No place is loaded yet. Choose a place first.", "place");
    }
    const durationMinutes = clampDuration(args.durationMinutes ?? this.state.prefs.durationMinutes);
    const day = ["today", "tomorrow", "next48"].includes(args.day) ? args.day : this.state.prefs.day;
    const daylightOnly = args.daylightOnly === undefined ? this.state.prefs.daylightOnly : Boolean(args.daylightOnly);
    const windows = findWindows(this.state.conditions, {
      target: this.state.target,
      durationMinutes,
      day,
      daylightOnly,
      now: new Date(),
    });
    const level = targetFor(this.state.target);
    return {
      ok: true,
      place: this.state.place?.name || "",
      day,
      durationMinutes,
      daylightOnly,
      target: { key: level.key, label: level.label, pm25: level.pm25 },
      windows,
      note: windows.length ? "" : `No ${durationMinutes}-minute window meets the ${level.label} in that period.`,
    };
  }

  /**
   * Put a window in the visitor's outdoor plan.
   *
   * :param args: {start, durationMinutes, label} from a window.
   * :return: The new plan, or a refusal.
   */
  planOuting(args = {}) {
    const start = String(args.start || "").slice(0, 16);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(start)) {
      return this.refuse("A plan needs a start time such as 2026-12-10T14:00.", "start");
    }
    const durationMinutes = clampDuration(args.durationMinutes ?? this.state.prefs.durationMinutes);
    if (this.state.plans.some((plan) => plan.start === start)) {
      return this.refuse("That window is already in your plan.", "start");
    }
    const window = this.state.windows.find((candidate) => candidate.start === start);
    const label = String(args.label || "").trim().slice(0, 80)
      || (window ? `${window.durationMinutes / 60}h outside` : `${durationMinutes / 60}h outside`);
    const plan = {
      id: `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      start,
      durationMinutes,
      label,
      place: this.state.place?.name || "",
      pm25Mean: window?.pm25Mean ?? null,
      budgetShare: window?.budgetShare ?? null,
      createdAt: new Date().toISOString(),
    };
    this.state.plans = [plan, ...this.state.plans].slice(0, 20);
    this.bump();
    this.save();
    this.render();
    return { ok: true, plan, plans: this.copyPlans() };
  }

  /**
   * Take a plan out of the visitor's list.
   *
   * :param args: {id} of the plan.
   * :return: The remaining plans, or a refusal.
   */
  cancelPlan(args = {}) {
    const id = String(args.id || "");
    const before = this.state.plans.length;
    this.state.plans = this.state.plans.filter((plan) => plan.id !== id);
    if (this.state.plans.length === before) {
      return this.refuse("No plan has that id.", "id");
    }
    this.bump();
    this.save();
    this.render();
    return { ok: true, id, plans: this.copyPlans() };
  }

  /**
   * Say something in the page's status line.
   *
   * :param text: The message.
   */
  say(text) {
    this.state.status = text;
  }

  /**
   * Mark the page state as changed.
   */
  bump() {
    this.state.version += 1;
  }

  /**
   * Build a refusal in the page's own shape.
   *
   * :param reason: What is wrong, in the visitor's words.
   * :param field: The input to fix.
   * :return: The refusal.
   */
  refuse(reason, field) {
    this.state.busy = false;
    this.say(reason);
    this.render();
    return { ok: false, reason, field };
  }

  /**
   * Copy the plans, so a caller cannot change the page's own list.
   *
   * :return: The plans as plain data.
   */
  copyPlans() {
    return this.state.plans.map((plan) => ({ ...plan }));
  }

  /**
   * The page's data and state, for the agent's read action and the tests.
   *
   * :return: Plain JSON, with no live objects.
   */
  getState() {
    const now = new Date();
    const level = targetFor(this.state.target);
    const conditions = this.state.conditions;
    const hours = conditions?.hours || [];
    const nowHour = hours.find((hour) => {
      const bounds = hourBounds(hour.time, conditions?.timezone);
      return bounds.start <= now.getTime() && bounds.end > now.getTime();
    }) || hours[0] || null;
    const today = conditions ? localDate(now, conditions.timezone) : now.toISOString().slice(0, 10);
    const todayDay = conditions?.days?.find((day) => day.date === today) || null;
    return {
      now: {
        iso: now.toISOString(),
        localDate: today,
        timezone: conditions?.timezone || this.state.place?.timezone || "",
        loadedAt: this.state.lastLoaded,
      },
      place: this.state.place ? { ...this.state.place } : null,
      target: {
        key: level.key,
        label: level.label,
        pm25: level.pm25,
        pm10: level.pm10,
        ozone: level.ozone,
        no2: level.no2,
        description: level.description,
      },
      airNow: nowHour ? {
        time: nowHour.time,
        pm25: nowHour.pm25,
        pm10: nowHour.pm10,
        ozone: nowHour.ozone,
        no2: nowHour.no2,
        aqi: nowHour.aqi,
        temperature: nowHour.temperature,
        wind: nowHour.wind,
        weather: weatherWord(nowHour.weatherCode),
        precipProbability: nowHour.precipProbability,
      } : null,
      daylightToday: todayDay ? { sunrise: todayDay.sunrise, sunset: todayDay.sunset } : null,
      next12Hours: hours.slice(0, 12).map((hour) => ({
        time: hour.time,
        pm25: hour.pm25,
        pm10: hour.pm10,
        ozone: hour.ozone,
        no2: hour.no2,
        precipProbability: hour.precipProbability,
        temperature: hour.temperature,
        wind: hour.wind,
        weather: weatherWord(hour.weatherCode),
      })),
      prefs: { ...this.state.prefs },
      windows: this.state.windows.map((window) => ({ ...window })),
      plans: this.copyPlans(),
      searchResults: this.state.results.map((result) => ({ ...result })),
      rules: {
        precipitationCutoff: MAX_PRECIP_PROBABILITY,
        windowRule: "Every hour is at or under the target's PM2.5, ozone and NO2 levels and under the rain chance; the run is at least as long as the outing.",
        budgetRule: "A day's PM2.5 budget is the target level times 24 hours. A window's share is its hourly PM2.5 added up, divided by that budget.",
      },
      pageFacts: this.facts(),
      status: this.state.status,
      version: this.state.version,
    };
  }

  /**
   * The facts this page publishes about itself, read from the page's own text.
   *
   * :return: The facts, with their links.
   */
  facts() {
    const read = (id) => document.querySelector(id)?.textContent.trim() || "";
    return {
      whatItIs: read("#about-copy"),
      disclaimer: read("#disclaimer"),
      sources: read("#sources"),
      airSource: "Open-Meteo air-quality model, CORS-enabled, no key",
      weatherSource: "Open-Meteo weather forecast",
      thresholdSource: "WHO global air quality guidelines 2021",
      networkUrl: "clear_hour",
      agentTool: "website_get_air_state, website_find_clean_windows",
    };
  }

  /**
   * Draw the page from its state.
   */
  render() {
    const state = this.state;
    const level = targetFor(state.target);
    document.querySelector("#place-current")?.replaceChildren(...renderCurrentPlace(state.place));
    document.querySelector("#place-results")?.replaceChildren(...renderResults(state.results, state.place));
    const suggest = document.querySelector("#suggested");
    if (suggest) {
      suggest.hidden = state.results.length > 0;
    }
    const status = document.querySelector("#status");
    if (status) {
      status.textContent = state.status || "";
      status.hidden = !state.status;
    }
    const targetNote = document.querySelector("#target-note");
    if (targetNote) {
      targetNote.textContent = level.description;
    }
    const group = document.querySelector("#target-group");
    for (const button of group?.children || []) {
      if (!button.dataset || button.dataset.target === undefined) {
        continue;
      }
      const on = button.dataset.target === state.target;
      if (on) {
        button.classList.add("is-on");
      } else {
        button.classList.remove("is-on");
      }
      button.setAttribute("aria-pressed", on ? "true" : "false");
    }
    const duration = document.querySelector("#duration");
    if (duration && `${state.prefs.durationMinutes}` !== duration.value) {
      duration.value = `${state.prefs.durationMinutes}`;
    }
    const day = document.querySelector("#day");
    if (day && day.value !== state.prefs.day) {
      day.value = state.prefs.day;
    }
    const daylight = document.querySelector("#daylight");
    if (daylight) {
      daylight.checked = Boolean(state.prefs.daylightOnly);
    }
    this.renderRibbon();
    this.renderWindows();
    this.renderAir();
    this.renderPlans();
  }

  /**
   * Draw the next 24 hours as a ribbon, with the first window marked.
   */
  renderRibbon() {
    const host = document.querySelector("#ribbon");
    if (!host) {
      return;
    }
    const state = this.state;
    const hours = state.conditions?.hours || [];
    const level = targetFor(state.target);
    const caption = document.querySelector("#ribbon-caption");
    if (!hours.length) {
      host.replaceChildren();
      host.dataset.empty = "true";
      if (caption) {
        caption.textContent = state.place ? "Reading the forecast…" : "Choose a place to see its day.";
      }
      return;
    }
    host.dataset.empty = "false";
    const now = Date.now();
    const upcoming = hours.filter((hour) => hourBounds(hour.time, state.conditions?.timezone).end > now).slice(0, 24);
    const best = state.windows[0] || null;
    const scale = Math.max(level.pm25 * 1.8, ...upcoming.map((hour) => hour.pm25 || 0), 1);
    const targetLine = document.createElement("div");
    targetLine.className = "ribbon-target";
    targetLine.style.bottom = `${Math.min(100, Math.round((level.pm25 / scale) * 100))}%`;
    targetLine.setAttribute("aria-hidden", "true");
    const bars = upcoming.map((hour) => {
      const value = hour.pm25 ?? 0;
      const height = Math.max(4, Math.round((value / scale) * 100));
      const band = value <= level.pm25 * 0.5 ? "good" : value <= level.pm25 ? "fair" : value <= level.pm25 * 1.5 ? "high" : "very-high";
      const inWindow = best ? hour.time >= best.start && hour.time < best.end : false;
      const bar = document.createElement("div");
      bar.className = `ribbon-bar is-${band}${inWindow ? " is-window" : ""}`;
      if (bar.style?.setProperty) {
        bar.style.setProperty("--h", `${height}%`);
      }
      const label = `${hour.time.replace("T", " ")}: PM2.5 ${value} µg/m³${inWindow ? ", in your best window" : ""}`;
      bar.title = label;
      bar.setAttribute("aria-label", label);
      bar.innerHTML = '<span></span>';
      return bar;
    });
    const ticks = upcoming.map((hour) => {
      const tick = document.createElement("span");
      tick.className = "ribbon-tick";
      tick.textContent = hour.time.slice(14, 16) === "00" ? hour.time.slice(11, 13) : "";
      return tick;
    });
    const axis = document.createElement("div");
    axis.className = "ribbon-axis";
    axis.setAttribute("aria-hidden", "true");
    axis.append(...ticks);
    host.replaceChildren(targetLine, ...bars, axis);
    if (caption) {
      const first = upcoming[0];
      const last = upcoming[upcoming.length - 1];
      const startDay = weekdayLabel(first.time, this.state.place?.timezone).toLowerCase();
      const endDay = weekdayLabel(last.time, this.state.place?.timezone).toLowerCase();
      caption.textContent = `Next 24 hours: ${first.time.slice(11, 16)} ${startDay} to ${last.time.slice(11, 16)} ${endDay}. The line is the ${level.label} at ${level.pm25} µg/m³.`;
    }
    const legend = document.querySelector("#ribbon-legend");
    if (legend) {
      legend.textContent = `Bars: PM2.5, µg/m³. Green is half the target or less, amber is over it. Ringed hours are in the first window.`;
    }
  }

  /**
   * Draw the suggested windows as cards.
   */
  renderWindows() {
    const host = document.querySelector("#window-list");
    if (!host) {
      return;
    }
    const state = this.state;
    const level = targetFor(state.target);
    if (!state.conditions) {
      host.replaceChildren(emptyCard(state.place
        ? "Reading the forecast for this place…"
        : "Choose a place first. Then this page finds the hours that suit your target."));
      return;
    }
    if (!state.windows.length) {
      host.replaceChildren(emptyCard(`No ${state.prefs.durationMinutes}-minute stretch in that period stays under the ${level.label}. Widen the period, shorten the outing, or open the settings below.`));
      return;
    }
    host.replaceChildren(...state.windows.map((window) => this.windowCard(window, level)));
  }

  /**
   * Build one window card.
   *
   * :param window: The window from findWindows().
   * :param level: The target object.
   * :return: The card element.
   */
  windowCard(window, level) {
    const card = document.createElement("article");
    card.className = "window-card";
    const top = document.createElement("div");
    top.className = "window-top";
    const when = document.createElement("h3");
    when.textContent = `${weekdayLabel(window.start, this.state.place?.timezone)} ${window.start.slice(11, 16)}–${window.end.slice(11, 16)}`;
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = `${window.durationMinutes / 60} h`;
    top.append(when, badge);

    const metrics = document.createElement("dl");
    metrics.className = "window-metrics";
    const rows = [
      ["PM2.5", `${window.pm25Mean} avg · ${window.pm25Max} peak`],
      ["Day's budget used", `${window.budgetShare}%`],
      ["Weather", [window.temperature !== null ? `${window.temperature}°C` : "", window.weather, window.precipProbability !== null ? `${window.precipProbability}% rain` : ""].filter(Boolean).join(" · ")],
    ];
    for (const [term, value] of rows) {
      const dt = document.createElement("dt");
      dt.textContent = term;
      const dd = document.createElement("dd");
      dd.textContent = value;
      metrics.append(dt, dd);
    }
    const why = document.createElement("p");
    why.className = "window-why";
    why.textContent = window.reason;
    const actions = document.createElement("div");
    actions.className = "window-actions";
    const plan = document.createElement("button");
    plan.type = "button";
    plan.className = "button button-quiet";
    plan.dataset.planStart = window.start;
    plan.dataset.planDuration = `${window.durationMinutes}`;
    plan.dataset.planLabel = `${window.durationMinutes / 60} h outside in ${this.state.place?.name || "this place"}`;
    plan.textContent = "Plan this outing";
    plan.disabled = this.state.plans.some((entry) => entry.start === window.start);
    if (plan.disabled) {
      plan.textContent = "In your plan";
    }
    actions.append(plan);
    card.append(top, metrics, why, actions);
    return card;
  }

  /**
   * Draw the pollutant cards and the reading time.
   */
  renderAir() {
    const host = document.querySelector("#pollutant-grid");
    if (!host) {
      return;
    }
    const state = this.state;
    const level = targetFor(state.target);
    const hours = state.conditions?.hours || [];
    const now = Date.now();
    const hour = hours.find((entry) => {
      const bounds = hourBounds(entry.time, state.conditions?.timezone);
      return bounds.start <= now && bounds.end > now;
    }) || hours[0];
    if (!hour) {
      host.replaceChildren();
      return;
    }
    const items = [
      ["PM2.5", hour.pm25, level.pm25, "µg/m³", "Fine particles: smoke, traffic, dust."],
      ["PM10", hour.pm10, level.pm10, "µg/m³", "Coarse dust and pollen-sized particles."],
      ["Ozone", hour.ozone, level.ozone, "µg/m³", "Forms in sunlight; highest on warm afternoons."],
      ["NO₂", hour.no2, level.no2, "µg/m³", "Traffic exhaust; worst beside busy roads."],
    ];
    host.replaceChildren(...items.map(([name, value, limit, unit, note]) => {
      const card = document.createElement("div");
      card.className = `pollutant${value !== null && value > limit ? " is-over" : ""}`;
      const label = document.createElement("span");
      label.className = "pollutant-name";
      label.textContent = name;
      const number = document.createElement("strong");
      number.className = "pollutant-value";
      number.textContent = value === null ? "—" : `${value}`;
      const suffix = document.createElement("span");
      suffix.className = "pollutant-unit";
      suffix.textContent = value === null ? "" : ` ${unit} · limit ${limit}`;
      const caption = document.createElement("span");
      caption.className = "pollutant-note";
      caption.textContent = note;
      card.append(label, number, suffix, caption);
      return card;
    }));
    const stamp = document.querySelector("#air-stamp");
    if (stamp) {
      stamp.textContent = `Reading for ${hour.time.replace("T", " ")} local time, ${level.label}.`;
    }
  }

  /**
   * Draw the visitor's outdoor plan.
   */
  renderPlans() {
    const host = document.querySelector("#plan-list");
    if (!host) {
      return;
    }
    const state = this.state;
    if (!state.plans.length) {
      host.replaceChildren(emptyCard("Nothing planned yet. Pick a window above and it lands here, in this browser."));
      return;
    }
    host.replaceChildren(...state.plans.map((plan) => {
      const row = document.createElement("li");
      row.className = "plan-row";
      const text = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = `${weekdayLabel(plan.start, this.state.place?.timezone)} ${plan.start.slice(11, 16)} · ${plan.label}`;
      const meta = document.createElement("span");
      meta.textContent = [
        plan.place,
        plan.pm25Mean !== null && plan.pm25Mean !== undefined ? `PM2.5 ${plan.pm25Mean} µg/m³` : "",
        plan.budgetShare !== null && plan.budgetShare !== undefined ? `${plan.budgetShare}% of a day's budget` : "",
      ].filter(Boolean).join(" · ");
      text.append(title, meta);
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "button button-quiet";
      cancel.dataset.cancelId = plan.id;
      cancel.textContent = "Remove";
      row.append(text, cancel);
      return row;
    }));
  }
}

/**
 * The start and end of a service hour, read in the place's own time zone rather than the
 * visitor's. Falls back to the visitor's zone only when the place's zone is unknown.
 *
 * :param time: YYYY-MM-DDTHH:MM in the place's time zone.
 * :param timezone: The place's IANA zone, as the service returned it.
 * :return: {start, end} in milliseconds since the epoch.
 */
function hourBounds(time, timezone) {
  const start = localTimeToEpoch(time, timezone) ?? new Date(`${time}:00`).getTime();
  return { start, end: start + 3600 * 1000 };
}

/**
 * A short weekday label for a service time.
 *
 * "Today" and "Tomorrow" are the place's own days, not the visitor's: a visitor in Seoul
 * asking about Los Angeles at 06:20 is still on the previous afternoon there.
 *
 * :param time: YYYY-MM-DDTHH:MM in the place's time zone.
 * :param timezone: The place's IANA zone, as the service returned it.
 * :return: "Today", "Tomorrow" or a weekday such as "Thu".
 */
function weekdayLabel(time, timezone) {
  const date = String(time).slice(0, 10);
  const today = localDate(new Date(), timezone);
  if (date === today) {
    return "Today";
  }
  if (date === nextDate(today, 1)) {
    return "Tomorrow";
  }
  return weekdayName(time);
}

/**
 * A card that says why a list is empty.
 *
 * :param text: The sentence.
 * :return: The element.
 */
function emptyCard(text) {
  const p = document.createElement("p");
  p.className = "empty-card";
  p.textContent = text;
  return p;
}

/**
 * Draw the current place line.
 *
 * :param place: The place, or null.
 * :return: The elements.
 */
function renderCurrentPlace(place) {
  if (!place) {
    const hint = document.createElement("span");
    hint.className = "place-hint";
    hint.textContent = "No place yet.";
    return [hint];
  }
  const name = document.createElement("strong");
  name.textContent = place.name;
  const detail = document.createElement("span");
  detail.textContent = `${place.region ? `${place.region} · ` : ""}${place.latitude}, ${place.longitude}`;
  return [name, detail];
}

/**
 * Draw the place search results, each one a button.
 *
 * :param results: The places found.
 * :param current: The current place.
 * :return: The elements.
 */
function renderResults(results, current) {
  return results.map((place) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "place-result";
    button.dataset.placeId = place.id;
    button.addEventListener("click", () => {
      App.page.chooseResult(place.id);
    });
    const name = document.createElement("strong");
    name.textContent = place.name;
    const region = document.createElement("span");
    region.textContent = place.region || `${place.latitude}, ${place.longitude}`;
    button.append(name, region);
    if (current && current.name === place.name) {
      button.classList.add("is-current");
    }
    return button;
  });
}
