// Clear Hour's data and decision code. No DOM here, so the page, the agent's actions
// and the action bridge that other agent sites call all run the same rules.
//
// Sources: Open-Meteo air-quality and weather models (open-meteo.com, CC BY 4.0), and
// the World Health Organization's 2021 global air quality guidelines for the
// thresholds. Every number the site shows comes from one of those two, or from a
// calculation written here.

/** Target levels a visitor can pick, from the WHO 2021 guideline values (µg/m³). */
export const TARGETS = {
  aqg: {
    key: "aqg",
    label: "WHO guideline",
    short: "Guideline",
    pm25: 15,
    pm10: 45,
    ozone: 100,
    no2: 25,
    description: "The 2021 WHO guideline values: PM2.5 15, PM10 45, ozone 100 and NO2 25 µg/m³ over 24 hours (ozone over 8 hours).",
  },
  it4: {
    key: "it4",
    label: "Interim target 4",
    short: "IT-4",
    pm25: 25,
    pm10: 50,
    ozone: 120,
    no2: 50,
    description: "WHO's fourth interim target: PM2.5 25, PM10 50, ozone 120 and NO2 50 µg/m³. A step some cities aim for on the way to the guideline.",
  },
  it3: {
    key: "it3",
    label: "Interim target 3",
    short: "IT-3",
    pm25: 37.5,
    pm10: 75,
    ozone: 160,
    no2: 120,
    description: "WHO's third interim target: PM2.5 37.5, PM10 75, ozone 160 and NO2 120 µg/m³. The loosest level this site offers.",
  },
};

/** The target used before a visitor picks one. */
export const DEFAULT_TARGET = "aqg";

/** The WHO 2021 guideline for a 24-hour average of PM2.5, in µg/m³. */
export const WHO_PM25_24H = 15;

/** Precipitation chance above which a window is not suggested. */
export const MAX_PRECIP_PROBABILITY = 60;

/** Weather codes from Open-Meteo, as short words. */
const WEATHER_CODES = {
  0: "clear",
  1: "mostly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "fog",
  48: "freezing fog",
  51: "light drizzle",
  53: "drizzle",
  55: "heavy drizzle",
  56: "freezing drizzle",
  57: "freezing drizzle",
  61: "light rain",
  63: "rain",
  65: "heavy rain",
  66: "freezing rain",
  67: "freezing rain",
  71: "light snow",
  73: "snow",
  75: "heavy snow",
  77: "snow grains",
  80: "light showers",
  81: "showers",
  82: "heavy showers",
  85: "snow showers",
  86: "heavy snow showers",
  95: "a thunderstorm",
  96: "a thunderstorm with hail",
  99: "a thunderstorm with hail",
};

/** A fetch function the page uses. Tests replace it with fixture data. */
let fetchImpl = (...args) => fetch(...args);

/**
 * Replace the fetch function, so a test never reaches the network.
 *
 * :param impl: A function with fetch's signature.
 */
export function setFetch(impl) {
  fetchImpl = impl;
}

/**
 * The target level for a key, or the default when the key is unknown.
 *
 * :param key: "aqg", "it4" or "it3".
 * :return: The target object.
 */
export function target(key) {
  return TARGETS[key] || TARGETS[DEFAULT_TARGET];
}

/**
 * Find places by name.
 *
 * :param name: What the visitor typed.
 * :return: A promise of up to five places, each with id, name, region, country and coordinates.
 * :raises Error: When the search service fails or answers nothing usable.
 */
export async function searchPlaces(name) {
  const query = String(name || "").trim();
  if (query.length < 2) {
    return [];
  }
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", query);
  url.searchParams.set("count", "5");
  url.searchParams.set("language", "en");
  url.searchParams.set("format", "json");
  const response = await fetchImpl(url.toString());
  if (!response.ok) {
    throw new Error(`The place search answered ${response.status}.`);
  }
  const data = await response.json();
  const results = Array.isArray(data.results) ? data.results : [];
  return results.map((place) => ({
    id: `${place.id}`,
    name: place.name,
    region: [place.admin1, place.country].filter(Boolean).join(", "),
    country: place.country || "",
    latitude: round(place.latitude, 3),
    longitude: round(place.longitude, 3),
    timezone: place.timezone || "auto",
  }));
}

/**
 * Name a coordinate pair, for the visitor's own location.
 *
 * :param latitude: The latitude.
 * :param longitude: The longitude.
 * :return: A promise of a place, or null when the naming service cannot be reached.
 */
export async function nameLocation(latitude, longitude) {
  const fallback = {
    id: "here",
    name: "My location",
    region: `${round(latitude, 2)}, ${round(longitude, 2)}`,
    country: "",
    latitude: round(latitude, 3),
    longitude: round(longitude, 3),
    timezone: "auto",
  };
  try {
    const url = new URL("https://api.bigdatacloud.net/data/reverse-geocode-client");
    url.searchParams.set("latitude", `${latitude}`);
    url.searchParams.set("longitude", `${longitude}`);
    url.searchParams.set("localityLanguage", "en");
    const response = await fetchImpl(url.toString());
    if (!response.ok) {
      return fallback;
    }
    const data = await response.json();
    const name = data.city || data.locality || data.principalSubdivision;
    if (!name) {
      return fallback;
    }
    return {
      ...fallback,
      name: name,
      region: [data.principalSubdivision, data.countryName].filter(Boolean).join(", "),
      country: data.countryName || "",
    };
  } catch (error) {
    return fallback;
  }
}

/**
 * Read the air and the weather for a place, hour by hour.
 *
 * :param latitude: The latitude.
 * :param longitude: The longitude.
 * :return: A promise of {timezone, hours, days}, where each hour has its local time and
 *   conditions, and each day has its sunrise and sunset.
 * :raises Error: When a service fails or answers an unexpected shape.
 */
export async function fetchConditions(latitude, longitude) {
  const air = new URL("https://air-quality-api.open-meteo.com/v1/air-quality");
  air.searchParams.set("latitude", `${latitude}`);
  air.searchParams.set("longitude", `${longitude}`);
  air.searchParams.set("hourly", "pm2_5,pm10,ozone,nitrogen_dioxide,european_aqi");
  air.searchParams.set("forecast_days", "3");
  air.searchParams.set("timezone", "auto");

  const weather = new URL("https://api.open-meteo.com/v1/forecast");
  weather.searchParams.set("latitude", `${latitude}`);
  weather.searchParams.set("longitude", `${longitude}`);
  weather.searchParams.set("hourly", "temperature_2m,precipitation_probability,wind_speed_10m,relative_humidity_2m,weather_code,is_day");
  weather.searchParams.set("daily", "sunrise,sunset");
  weather.searchParams.set("forecast_days", "3");
  weather.searchParams.set("timezone", "auto");

  const [airResponse, weatherResponse] = await Promise.all([
    fetchImpl(air.toString()),
    fetchImpl(weather.toString()),
  ]);
  if (!airResponse.ok) {
    throw new Error(`The air-quality service answered ${airResponse.status}.`);
  }
  if (!weatherResponse.ok) {
    throw new Error(`The weather service answered ${weatherResponse.status}.`);
  }
  const airData = await airResponse.json();
  const weatherData = await weatherResponse.json();
  if (!airData.hourly?.time || !weatherData.hourly?.time) {
    throw new Error("A weather service answered without hourly data.");
  }
  const weatherByTime = new Map();
  weatherData.hourly.time.forEach((time, index) => {
    weatherByTime.set(time, {
      temperature: value(weatherData.hourly.temperature_2m, index),
      precipProbability: value(weatherData.hourly.precipitation_probability, index),
      wind: value(weatherData.hourly.wind_speed_10m, index),
      humidity: value(weatherData.hourly.relative_humidity_2m, index),
      weatherCode: value(weatherData.hourly.weather_code, index),
      isDay: value(weatherData.hourly.is_day, index),
    });
  });
  const hours = airData.hourly.time.map((time, index) => {
    const weather = weatherByTime.get(time) || {};
    return {
      time,
      pm25: value(airData.hourly.pm2_5, index),
      pm10: value(airData.hourly.pm10, index),
      ozone: value(airData.hourly.ozone, index),
      no2: value(airData.hourly.nitrogen_dioxide, index),
      aqi: value(airData.hourly.european_aqi, index),
      temperature: weather.temperature ?? null,
      precipProbability: weather.precipProbability ?? null,
      wind: weather.wind ?? null,
      humidity: weather.humidity ?? null,
      weatherCode: weather.weatherCode ?? null,
      isDay: weather.isDay ?? null,
    };
  });
  const days = [];
  const sunrise = weatherData.daily?.sunrise || [];
  const sunset = weatherData.daily?.sunset || [];
  (weatherData.daily?.time || []).forEach((date, index) => {
    days.push({
      date,
      sunrise: sunrise[index] || "",
      sunset: sunset[index] || "",
    });
  });
  return {
    timezone: airData.timezone || weatherData.timezone || "UTC",
    hours: hours.filter((hour) => hour.time),
    days,
  };
}

/**
 * Pick the best hours to be outside, from the conditions just read.
 *
 * A window is a run of whole hours where every hour is at or under the target's PM2.5
 * and ozone levels and under the rain chance. With daylightOnly, it also stays between
 * sunrise and sunset. Runs shorter than the outing are skipped. Windows are ranked by
 * their average PM2.5, then by starting earlier, and never overlap each other.
 *
 * NO2 is reported with every window but does not disqualify an hour: the WHO value is a
 * 24-hour average meant for a busy road, and a park hour rarely meets it.
 *
 * :param conditions: The result of fetchConditions().
 * :param options: {target: "aqg"|"it4"|"it3", durationMinutes, day, daylightOnly, now}
 *   where day is "today", "tomorrow" or "next48".
 * :return: Up to three windows with their times, averages and exposure.
 */
export function findWindows(conditions, options = {}) {
  const level = target(options.target);
  const durationMinutes = clampDuration(options.durationMinutes ?? 120);
  const hours = Array.isArray(conditions?.hours) ? conditions.hours : [];
  if (!hours.length) {
    return [];
  }
  const hoursNeeded = Math.ceil(durationMinutes / 60);
  const now = options.now instanceof Date ? options.now : new Date();
  const daylightOnly = options.daylightOnly !== false;
  const dayKey = options.day || "next48";
  const allowedDates = datesForDay(dayKey, now, conditions, hours);
  const dayByDate = new Map((conditions.days || []).map((day) => [day.date, day]));

  const runs = [];
  let current = [];
  const flush = () => {
    if (current.length >= hoursNeeded) {
      for (let start = 0; start + hoursNeeded <= current.length; start += 1) {
        runs.push(current.slice(start, start + hoursNeeded));
      }
    }
    current = [];
  };
  for (const hour of hours) {
    const date = hour.time.slice(0, 10);
    if (!allowedDates.has(date)) {
      flush();
      continue;
    }
    if (hourEnd(hour.time, conditions.timezone) <= now.getTime()) {
      flush();
      continue;
    }
    if (!hourOk(hour, level, dayByDate.get(date), daylightOnly)) {
      flush();
      continue;
    }
    current.push(hour);
  }
  flush();

  const windows = runs.map((run) => describeWindow(run, level, conditions.timezone));
  const unique = [];
  const seen = new Set();
  for (const window of windows.sort((a, b) => (a.pm25Mean - b.pm25Mean) || a.start.localeCompare(b.start))) {
    // Overlapping runs start on top of each other; keep the best one for that period.
    if (seen.has(window.start)) {
      continue;
    }
    seen.add(window.start);
    unique.push(window);
  }
  const spread = [];
  for (const window of unique) {
    // Skip a window that overlaps one already picked, so the cards are different hours.
    const overlaps = spread.some((picked) => window.start < picked.end && window.end > picked.start);
    if (!overlaps) {
      spread.push(window);
    }
    if (spread.length === 3) {
      break;
    }
  }
  return spread.sort((a, b) => a.start.localeCompare(b.start));
}

/**
 * Describe one run of good hours.
 *
 * :param run: The hours, in order.
 * :param level: The target object.
 * :param timezone: The place's IANA zone, so the end hour is counted on its own clock.
 * :return: The window with its averages and its share of a day's exposure budget.
 */
export function describeWindow(run, level, timezone = null) {
  const first = run[0];
  const last = run[run.length - 1];
  const lastStart = localTimeToEpoch(last.time, timezone);
  const endTime = lastStart === null
    ? isoHour(new Date(`${last.time}:00`).getTime() + 3600 * 1000)
    : isoHourIn(timezone, lastStart + 3600 * 1000);
  const exposure = Math.round(run.reduce((sum, hour) => sum + (hour.pm25 ?? 0), 0) * 10) / 10;
  const budget = level.pm25 * 24;
  return {
    start: first.time,
    end: endTime,
    date: first.time.slice(0, 10),
    weekday: weekdayName(first.time),
    hours: run.length,
    durationMinutes: run.length * 60,
    pm25Mean: round(mean(run, "pm25"), 1),
    pm25Max: round(maximum(run, "pm25"), 1),
    pm10Mean: round(mean(run, "pm10"), 1),
    ozoneMean: round(mean(run, "ozone"), 1),
    no2Mean: round(mean(run, "no2"), 1),
    temperature: round(mean(run, "temperature"), 1),
    wind: round(mean(run, "wind"), 1),
    precipProbability: round(maximum(run, "precipProbability"), 0),
    weather: weatherWord(first.weatherCode),
    exposure: exposure,
    budgetShare: Math.round((exposure / budget) * 100),
    reason: windowReason(run, level),
  };
}

/**
 * Say why a window qualifies, in plain words, from the hours themselves.
 *
 * :param run: The hours, in order.
 * :param level: The target object.
 * :return: One sentence.
 */
export function windowReason(run, level) {
  const pm = round(mean(run, "pm25"), 1);
  const pmMax = round(maximum(run, "pm25"), 1);
  const rain = round(maximum(run, "precipProbability"), 0);
  const wind = round(mean(run, "wind"), 1);
  const parts = [`PM2.5 stays at or below the ${level.label} of ${level.pm25} µg/m³, averaging ${pm} and peaking at ${pmMax}`];
  if (Number.isFinite(rain)) {
    parts.push(`rain chance up to ${rain}%`);
  }
  if (Number.isFinite(wind)) {
    parts.push(`wind about ${wind} km/h`);
  }
  return `${parts.join("; ")}.`;
}

/**
 * Read one hour's levels against the target and the daylight rule.
 *
 * :param hour: One hour from fetchConditions().
 * :param level: The target object.
 * :param day: The day with sunrise and sunset, when known.
 * :param daylightOnly: Whether the hour must be between sunrise and sunset.
 * :return: True when the hour is good for being outside.
 */
function hourOk(hour, level, day, daylightOnly) {
  if (hour.pm25 === null || hour.pm25 > level.pm25) {
    return false;
  }
  if (hour.ozone !== null && hour.ozone > level.ozone) {
    return false;
  }
  if (hour.precipProbability !== null && hour.precipProbability > MAX_PRECIP_PROBABILITY) {
    return false;
  }
  if (daylightOnly && !isDaylight(hour.time, day)) {
    return false;
  }
  return true;
}

/**
 * Tell whether an hour falls between sunrise and sunset.
 *
 * :param time: The local starting time of the hour, as YYYY-MM-DDTHH:MM.
 * :param day: The day's sunrise and sunset, in the same local time.
 * :return: True inside daylight; when the day is unknown, the hour's own is_day is used.
 */
export function isDaylight(time, day) {
  if (!day?.sunrise || !day?.sunset) {
    return false;
  }
  return time >= day.sunrise.slice(0, 16) && time < day.sunset.slice(0, 16);
}

/**
 * The dates a day choice covers.
 *
 * :param day: "today", "tomorrow" or "next48".
 * :param now: The current time.
 * :param conditions: The conditions, for the dates the service returned.
 * :param hours: The hours.
 * :return: A set of YYYY-MM-DD strings.
 */
function datesForDay(day, now, conditions, hours) {
  const dates = new Set();
  const today = localDate(now, conditions.timezone);
  if (day === "today" || day === "tomorrow") {
    dates.add(day === "today" ? today : nextDate(today, 1));
    return dates;
  }
  if (hours.length) {
    dates.add(hours[0].time.slice(0, 10));
    dates.add(today);
    dates.add(nextDate(today, 1));
    return dates;
  }
  dates.add(today);
  return dates;
}

/**
 * The offset of a time zone from UTC at a moment, in milliseconds (east is positive).
 * Returns null when the zone is unknown.
 */
function zoneOffset(moment, timezone) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(moment);
    const get = (type) => Number(parts.find((part) => part.type === type)?.value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    return Number.isFinite(asUtc) ? asUtc - Math.floor(moment.getTime() / 1000) * 1000 : null;
  } catch (error) {
    return null;
  }
}

/**
 * Turn a service time, written in the place's own time zone, into milliseconds since the
 * epoch. Returns null when the zone is unknown or the time cannot be read.
 *
 * A service time has no offset, so it cannot be handed to Date directly without assuming
 * the visitor's own time zone. This reads it in the place's zone instead, so a visitor in
 * Seoul asking about Los Angeles sees Los Angeles hours.
 *
 * :param time: YYYY-MM-DDTHH:MM in the place's time zone.
 * :param timezone: An IANA zone, as the service returned it.
 * :return: Milliseconds since the epoch, or null.
 */
export function localTimeToEpoch(time, timezone) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(time || ""));
  if (!match || !timezone) {
    return null;
  }
  const [, year, month, day, hour, minute] = match.map(Number);
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const offset = zoneOffset(new Date(naive), timezone);
  if (offset === null) {
    return null;
  }
  let epoch = naive - offset;
  const refined = zoneOffset(new Date(epoch), timezone);
  if (refined !== null && refined !== offset) {
    epoch = naive - refined;
  }
  return epoch;
}

/**
 * The moment an hour ends (start plus one hour), in the place's own time zone.
 * Falls back to the visitor's own zone only when the zone is unknown.
 */
function hourEnd(time, timezone) {
  const start = localTimeToEpoch(time, timezone);
  if (start !== null) {
    return start + 3600 * 1000;
  }
  return new Date(`${time}:00`).getTime() + 3600 * 1000;
}

/**
 * Format a date in the place's own time zone.
 *
 * :param date: The moment.
 * :param timezone: An IANA zone, as the service returned it.
 * :return: YYYY-MM-DD.
 */
export function localDate(date, timezone) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone || "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value || "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch (error) {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * The date after one YYYY-MM-DD.
 *
 * :param date: The date.
 * :param days: How many days to add.
 * :return: The later date.
 */
export function nextDate(date, days) {
  const moment = new Date(`${date}T12:00:00Z`);
  moment.setUTCDate(moment.getUTCDate() + days);
  return moment.toISOString().slice(0, 10);
}

/**
 * Put a moment back into the hour format the services use.
 *
 * :param time: Milliseconds since the epoch.
 * :return: YYYY-MM-DDTHH:00.
 */
function isoHour(time) {
  const date = new Date(time);
  const pad = (number) => `${number}`.padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:00`;
}

/**
 * Write a moment as a service hour (YYYY-MM-DDTHH:00) in the place's own time zone.
 *
 * :param timezone: An IANA zone.
 * :param time: Milliseconds since the epoch.
 * :return: YYYY-MM-DDTHH:00 in that zone, or the visitor's zone when it is unknown.
 */
function isoHourIn(timezone, time) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(time));
    const get = (type) => parts.find((part) => part.type === type)?.value || "";
    return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:00`;
  } catch (error) {
    return isoHour(time);
  }
}

/**
 * Name a weekday from a service time.
 *
 * :param time: YYYY-MM-DDTHH:MM.
 * :return: A short weekday such as "Thu".
 */
export function weekdayName(time) {
  // The weekday belongs to the calendar date the service wrote, so read it as that
  // date's own day rather than shifting it through the visitor's time zone.
  const date = new Date(`${String(time).slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][date.getUTCDay()];
}

/**
 * Turn a weather code into words.
 *
 * :param code: The Open-Meteo weather code.
 * :return: A short phrase, or an empty string when there is no code.
 */
export function weatherWord(code) {
  if (code === null || code === undefined) {
    return "";
  }
  return WEATHER_CODES[code] || "";
}

/**
 * Keep an outing length inside what the site offers.
 *
 * :param minutes: What was asked for.
 * :return: A length from 60 to 360 minutes, rounded to the hour.
 */
export function clampDuration(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value)) {
    return 120;
  }
  return Math.min(360, Math.max(60, Math.round(value / 60) * 60));
}

/**
 * Average one field of some hours.
 *
 * :param hours: The hours.
 * :param field: The field's name.
 * :return: The average, or null when no hour has it.
 */
function mean(hours, field) {
  const values = hours.map((hour) => hour[field]).filter((value) => typeof value === "number");
  if (!values.length) {
    return null;
  }
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * The largest value of one field.
 *
 * :param hours: The hours.
 * :param field: The field's name.
 * :return: The largest value, or null when no hour has it.
 */
function maximum(hours, field) {
  const values = hours.map((hour) => hour[field]).filter((value) => typeof value === "number");
  if (!values.length) {
    return null;
  }
  return Math.max(...values);
}

/**
 * Read a value that may be missing.
 *
 * :param list: The service's array.
 * :param index: The position.
 * :return: The number, or null.
 */
function value(list, index) {
  const item = Array.isArray(list) ? list[index] : null;
  return typeof item === "number" && Number.isFinite(item) ? item : null;
}

/**
 * Round to a number of decimals.
 *
 * :param number: The value.
 * :param decimals: How many decimals to keep.
 * :return: The rounded value, or null.
 */
function round(number, decimals) {
  if (typeof number !== "number" || !Number.isFinite(number)) {
    return null;
  }
  const factor = 10 ** decimals;
  return Math.round(number * factor) / factor;
}
