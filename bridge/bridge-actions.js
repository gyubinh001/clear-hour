// The actions Clear Hour shares with other agent sites, through its action bridge.
// bridge/agent-manifest.json names this file. When another site's assistant calls this
// site, the bridge loads it in a hidden frame on this site's origin, which has no page,
// so this module reads only public data: a place somebody names, and the air over it.
//
// Nothing here can see the visitor's page, their saved plans or their search results.
// A partner gets what any person would get by asking Clear Hour about a place.
import { fetchConditions, findWindows, searchPlaces, target } from "../air.js";

/**
 * Shares two reads with every site: the air over a place, and the windows over it.
 */
class BridgeActions {
  /**
   * Every site on the web. Both reads return what the page shows anyone about a place,
   * and take no visitor data, so sharing them with every caller is safe.
   * A caller can name a place, which does reach this site: the answer says so.
   */
  static EVERY_SITE = ["*"];

  /**
   * Register the shared reads with the bridge's registry.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.checkAirAction());
    actions.register(BridgeActions.findWindowsAction());
  }

  /**
   * Describe the shared read of the air over a place.
   *
   * :return: The action definition.
   */
  static checkAirAction() {
    return {
      name: "check_air",
      description: "Read the live air over a place and compare it with a WHO target. Give either a place name or its coordinates. Returns the place used, the current PM2.5, PM10, ozone and NO2 with their WHO values, the next six hours, today's sunrise and sunset, and one sentence on whether now is under the target. Changes nothing. Use it before telling someone when to be outside.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          place: {
            type: "string",
            minLength: 2,
            maxLength: 80,
            description: "A town, city or region name. Leave it out when giving latitude and longitude.",
          },
          latitude: {
            type: "number",
            minimum: -90,
            maximum: 90,
            description: "Latitude, when there is no place name.",
          },
          longitude: {
            type: "number",
            minimum: -180,
            maximum: 180,
            description: "Longitude, when there is no place name.",
          },
          target: {
            type: "string",
            enum: ["aqg", "it4", "it3"],
            description: "The WHO level to compare with: aqg is its guideline (PM2.5 15), it4 is interim target 4 (25), it3 is interim target 3 (37.5). Leave it out for the guideline.",
          },
        },
      },
      timeoutMs: 60000,
      execute: BridgeActions.checkAir,
    };
  }

  /**
   * Read the air over one place and say where it stands.
   *
   * :param args: The validated arguments.
   * :return: A promise of the place, the reading and the verdict.
   */
  static async checkAir(args = {}) {
    const level = target(args.target);
    const place = await BridgeActions.resolvePlace(args);
    const conditions = await fetchConditions(place.latitude, place.longitude);
    const now = BridgeActions.currentHour(conditions);
    return {
      place: place,
      target: BridgeActions.level(level),
      now: now,
      next6Hours: conditions.hours.slice(0, 6).map((hour) => ({
        time: hour.time,
        pm25: hour.pm25,
        ozone: hour.ozone,
        no2: hour.no2,
        precipProbability: hour.precipProbability,
        temperature: hour.temperature,
      })),
      daylightToday: conditions.days?.[0] ? { sunrise: conditions.days[0].sunrise, sunset: conditions.days[0].sunset } : null,
      verdict: BridgeActions.verdict(now, level),
      note: "Community air models, updated hourly by Open-Meteo. A comparison with the WHO 2021 guideline values, not medical advice.",
    };
  }

  /**
   * Describe the shared read of the best windows over a place.
   *
   * :return: The action definition.
   */
  static findWindowsAction() {
    return {
      name: "find_clean_windows",
      description: "Find the hours that stay under a WHO target over a place, for an outing of a given length. Give either a place name or coordinates, plus the day and the length. Returns up to three windows with local start and end times, average and peak PM2.5, ozone and NO2, the rain chance, and the share of a day's PM2.5 budget. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["durationMinutes"],
        properties: {
          place: {
            type: "string",
            minLength: 2,
            maxLength: 80,
            description: "A town, city or region name. Leave it out when giving latitude and longitude.",
          },
          latitude: {
            type: "number",
            minimum: -90,
            maximum: 90,
            description: "Latitude, when there is no place name.",
          },
          longitude: {
            type: "number",
            minimum: -180,
            maximum: 180,
            description: "Longitude, when there is no place name.",
          },
          target: {
            type: "string",
            enum: ["aqg", "it4", "it3"],
            description: "The WHO level to compare with. Leave it out for the guideline.",
          },
          day: {
            type: "string",
            enum: ["today", "tomorrow", "next48"],
            description: "Which day to look at. Leave it out for the next two days.",
          },
          durationMinutes: {
            type: "integer",
            minimum: 60,
            maximum: 360,
            description: "How long the outing is, from 1 to 6 hours.",
          },
          daylightOnly: {
            type: "boolean",
            description: "True to keep windows between sunrise and sunset. Leave it out for true.",
          },
        },
      },
      timeoutMs: 60000,
      execute: BridgeActions.findWindowsFor,
    };
  }

  /**
   * Work out the windows over one place.
   *
   * :param args: The validated arguments.
   * :return: A promise of the place, the windows and when they were worked out.
   */
  static async findWindowsFor(args = {}) {
    const level = target(args.target);
    const place = await BridgeActions.resolvePlace(args);
    const conditions = await fetchConditions(place.latitude, place.longitude);
    const windows = findWindows(conditions, {
      target: level.key,
      durationMinutes: args.durationMinutes,
      day: args.day || "next48",
      daylightOnly: args.daylightOnly !== false,
      now: new Date(),
    });
    return {
      place: place,
      target: BridgeActions.level(level),
      day: args.day || "next48",
      durationMinutes: args.durationMinutes,
      windows: windows,
      note: windows.length ? "" : `No ${args.durationMinutes}-minute window stays under the ${level.label} in that period.`,
    };
  }

  /**
   * Find the place a caller named, or use the coordinates it gave.
   *
   * :param args: The arguments with a place name or coordinates.
   * :return: A promise of the place.
   * :raises Error: When there is no place name and no coordinates, or the name matches nothing.
   */
  static async resolvePlace(args = {}) {
    if (typeof args.latitude === "number" && typeof args.longitude === "number") {
      return {
        name: "the given coordinates",
        region: "",
        latitude: args.latitude,
        longitude: args.longitude,
      };
    }
    if (!args.place) {
      throw new Error("Name a place, or give latitude and longitude.");
    }
    const matches = await searchPlaces(args.place);
    if (!matches.length) {
      throw new Error(`No place matched "${args.place}".`);
    }
    const first = matches[0];
    return {
      name: first.name,
      region: first.region,
      latitude: first.latitude,
      longitude: first.longitude,
    };
  }

  /**
   * The hour that contains now, from the conditions.
   *
   * :param conditions: The result of fetchConditions().
   * :return: That hour, with its weather, or the first hour.
   */
  static currentHour(conditions) {
    const now = Date.now();
    const hour = conditions.hours.find((entry) => {
      const start = new Date(`${entry.time}:00`).getTime();
      return start <= now && start + 3600 * 1000 > now;
    });
    return hour || conditions.hours[0] || null;
  }

  /**
   * Say where the PM2.5 stands against the target, in one sentence.
   *
   * :param hour: The current hour.
   * :param level: The target object.
   * :return: The sentence.
   */
  static verdict(hour, level) {
    if (!hour || hour.pm25 === null) {
      return "The service did not return a PM2.5 reading for this hour.";
    }
    const state = hour.pm25 <= level.pm25 ? "at or under" : "over";
    return `PM2.5 is ${hour.pm25} µg/m³, ${state} the ${level.label} of ${level.pm25} µg/m³.`;
  }

  /**
   * The target as plain data.
   *
   * :param level: The target object.
   * :return: The values a caller compares against.
   */
  static level(level) {
    return {
      key: level.key,
      label: level.label,
      pm25: level.pm25,
      pm10: level.pm10,
      ozone: level.ozone,
      no2: level.no2,
    };
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
