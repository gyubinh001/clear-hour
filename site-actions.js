// Registers Clear Hour's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps a method on App.page, the page object app.js exports, so the page's
// own controls and the assistant share one set of rules. Every operation refuses bad
// input by returning {ok: false, reason, field} and changes nothing then.
import { App } from "./app.js";
import { TARGETS } from "./air.js";

/**
 * Describes Clear Hour's operations as actions the agents can call.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.getStateAction());
    actions.register(SiteActions.searchPlaceAction());
    actions.register(SiteActions.setPlaceAction());
    actions.register(SiteActions.setTargetAction());
    actions.register(SiteActions.findWindowsAction());
    actions.register(SiteActions.planOutingAction());
    actions.register(SiteActions.cancelPlanAction());
    actions.register(SiteActions.refreshAction());
  }

  /**
   * The read action: the place, the target, the air, the windows and the plan.
   *
   * :return: The action definition.
   */
  static getStateAction() {
    return {
      name: "get_air_state",
      description: "Read everything this page knows: the place and its coordinates, the target level with its WHO values, the air now and for the next 12 hours, today's sunrise and sunset, the current windows for the visitor's settings, their saved plans, the search results not yet chosen, the rules the page uses, and the time it is there. Changes nothing. Call it before answering any question about the air, a window, a place or a plan, and again in each turn that needs current values.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.getState,
    };
  }

  /**
   * Read the page state.
   *
   * :return: The page state as plain JSON.
   */
  static getState() {
    return App.page.getState();
  }

  /**
   * The write that searches for places by name.
   *
   * :return: The action definition.
   */
  static searchPlaceAction() {
    return {
      name: "search_place",
      description: "Call it only when the visitor asks about a place that is not loaded, or wants to change place. Searches by name and puts up to five matches in the page's results list. Returns the matches with their ids. It does not choose one: call website_set_place with the id next, and only after the visitor agrees to that place.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["query"],
        properties: {
          query: {
            type: "string",
            minLength: 2,
            maxLength: 80,
            description: "A town, city or region name, as the visitor said it.",
          },
        },
      },
      execute: SiteActions.searchPlace,
    };
  }

  /**
   * Search through the page's own search.
   *
   * :param args: The validated arguments with query.
   * :return: A promise of the matches, or a refusal.
   */
  static searchPlace(args) {
    return App.page.search(args.query);
  }

  /**
   * The write that loads a place from the search results.
   *
   * :return: The action definition.
   */
  static setPlaceAction() {
    return {
      name: "set_place",
      description: "Load one place from the last search results: its air and weather replace the page's. Returns the new state. Use the id from website_search_place. This reads new data from Open-Meteo and takes a second.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["placeId"],
        properties: {
          placeId: {
            type: "string",
            maxLength: 40,
            description: "The id of a place in the last results of website_search_place.",
          },
        },
      },
      execute: SiteActions.setPlace,
    };
  }

  /**
   * Choose a place through the page's own operation.
   *
   * :param args: The validated arguments with placeId.
   * :return: A promise of the new state, or a refusal.
   */
  static setPlace(args) {
    return App.page.chooseResult(args.placeId);
  }

  /**
   * The write that changes the target level.
   *
   * :return: The action definition.
   */
  static setTargetAction() {
    return {
      name: "set_target",
      description: "Change the air quality target the page compares against, which changes every window. Keys: aqg is the WHO guideline (PM2.5 15 µg/m³ over 24 hours), it4 is interim target 4 (25), it3 is interim target 3 (37.5). Call it only when the visitor asks for a stricter or looser limit. Returns the new state with its windows.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["target"],
        properties: {
          target: {
            type: "string",
            enum: Object.keys(TARGETS),
            description: "aqg, it4 or it3.",
          },
        },
      },
      execute: SiteActions.setTarget,
    };
  }

  /**
   * Set the target through the page's own operation.
   *
   * :param args: The validated arguments with target.
   * :return: The new state, or a refusal.
   */
  static setTarget(args) {
    return App.page.setTarget(args.target);
  }

  /**
   * The read that answers for any length, day and daylight rule.
   *
   * :return: The action definition.
   */
  static findWindowsAction() {
    return {
      name: "find_clean_windows",
      description: "Answer which hours are good for an outing, for the loaded place and the current target, without changing the page. Takes an outing length, a day and whether it must be daylight. Returns up to three windows with start and end times (YYYY-MM-DDTHH:MM, the place's local time), average and peak PM2.5, ozone and NO2, the rain chance, the share of a day's PM2.5 budget, and one sentence on why each qualifies. An empty list comes with a note saying why. Use it for questions such as 'is 4pm good for a run?' or 'what about tomorrow morning?'.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          day: {
            type: "string",
            enum: ["today", "tomorrow", "next48"],
            description: "Which day to look at. Leave it out for the page's current setting.",
          },
          durationMinutes: {
            type: "integer",
            minimum: 60,
            maximum: 360,
            description: "How long the outing is, from 1 to 6 hours. Leave it out for the page's current setting.",
          },
          daylightOnly: {
            type: "boolean",
            description: "True to keep windows between sunrise and sunset. Leave it out for the page's current setting.",
          },
        },
      },
      execute: SiteActions.findWindows,
    };
  }

  /**
   * Answer windows through the page's own calculation.
   *
   * :param args: The validated arguments.
   * :return: The windows, or a refusal when no place is loaded.
   */
  static findWindows(args) {
    return App.page.findCleanWindows(args);
  }

  /**
   * The write that puts a window in the visitor's plan.
   *
   * :return: The action definition.
   */
  static planOutingAction() {
    return {
      name: "plan_outing",
      description: "Save one window in the visitor's outdoor plan, shown on the page and kept in their browser. Call it only when the visitor asks to plan or remember an outing, with a start time from website_get_air_state or website_find_clean_windows. Returns the plan with its id. The visitor can remove it on the page or with website_cancel_plan, so nothing is permanent. It books nothing and contacts nobody.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["start"],
        properties: {
          start: {
            type: "string",
            maxLength: 20,
            description: "The window's start as YYYY-MM-DDTHH:MM in the place's local time, exactly as a window returned it.",
          },
          durationMinutes: {
            type: "integer",
            minimum: 60,
            maximum: 360,
            description: "How long to be out. Leave it out for the window's own length.",
          },
          label: {
            type: "string",
            maxLength: 80,
            description: "A short name for the outing, such as 'walk with Mina'. Leave it out for a default.",
          },
        },
      },
      execute: SiteActions.planOuting,
    };
  }

  /**
   * Save a plan through the page's own operation.
   *
   * :param args: The validated arguments.
   * :return: The new plan, or a refusal.
   */
  static planOuting(args) {
    return App.page.planOuting(args);
  }

  /**
   * The irreversible write that takes a plan out of the list: the entry, its label and its id
   * are gone and the page has no undo, so the runtime asks the visitor before this runs.
   *
   * :return: The action definition.
   */
  static cancelPlanAction() {
    return {
      name: "cancel_plan",
      description: "Remove one plan from the visitor's list by its id. Call it when the visitor asks to cancel or forget a plan, and only for an id from website_get_air_state. Removing a plan cannot be undone, so the page asks the visitor to confirm first; if they decline, nothing is removed. Returns the remaining plans.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: {
            type: "string",
            maxLength: 60,
            description: "The plan's id from website_get_air_state.",
          },
        },
      },
      execute: SiteActions.cancelPlan,
    };
  }

  /**
   * Remove a plan through the page's own operation.
   *
   * :param args: The validated arguments with id.
   * :return: The remaining plans, or a refusal.
   */
  static cancelPlan(args) {
    return App.page.cancelPlan(args);
  }

  /**
   * The write that reads the services again.
   *
   * :return: The action definition.
   */
  static refreshAction() {
    return {
      name: "refresh_air",
      description: "Read the air-quality and weather services again for the loaded place and redraw the page. Call it when the visitor asks for a fresh reading, or when the state says it was loaded more than an hour ago and they ask about now. Returns the new state.",
      effect: "write",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.refresh,
    };
  }

  /**
   * Reload through the page's own operation.
   *
   * :return: A promise of the new state.
   */
  static refresh() {
    return App.page.load();
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
