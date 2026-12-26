# Clear Hour

**An open agentic web page that finds the cleanest hours to be outside — and lets other
agent sites ask the same question.**

Live site: **https://gyubinh001.github.io/clear-hour/**
Network URL: `https://gyubinh001.github.io/clear-hour/clear_hour`

Clear Hour answers one question well: *when, today or tomorrow, is the air good enough for
the thing I want to do outside?* It reads two public services in the visitor's own browser —
the Open-Meteo air-quality model (PM2.5, PM10, ozone, NO2) and the Open-Meteo weather
forecast (temperature, wind, rain chance, daylight) — and compares them with the World Health
Organization's 2021 air quality guideline values. No account, no key, no server of ours.

It is built to the Open Agentic Web minimum viable specification (MVP Profile 0.3): a public
`agent-manifest.json`, a data-only `clear_hour.network.json` in the Neuro SAN agent-network
model, a browser `runtime/`, a chat with a visitor-chosen LLM and key, an action bridge other
agent sites can call, and `.well-known/` discovery files.

## What is in the box

| Path | What it is |
| --- | --- |
| `index.html`, `styles.css`, `assistant.css` | The page, including the assistant section |
| `app.js` | The page object: state, operations, rendering. The page's own buttons and the agent call the same methods |
| `air.js` | Reading Open-Meteo and deciding the windows. No DOM, so the page, the local actions and the bridge share one implementation |
| `site-actions.js` | The eight site actions the runtime exposes to the agents as `website_*` tools |
| `site.js` | Boots the runtime, mounts the chat, and handles the consent card |
| `clear_hour.hocon` | The agent network source. `build_network.mjs` publishes `clear_hour.network.json` from it |
| `agent-manifest.json` | The public index of the network, its front agent, router, theme and actions |
| `bridge/bridge-actions.js` | The two reads other agent sites get through the action bridge |
| `runtime/` | The reference Open Agentic Web browser runtime, copied unchanged from the Cognizant `agentify-website` starter |
| `.well-known/`, `agent-mcp.json` | Discovery files written by the build |
| `fonts/` | A subset of Liberation Sans (SIL OFL) so the page sets the same type everywhere |
| `tests/` | Node tests: the network, the actions, the maths and the page operations |

## The agent network

Two agents, both public and data-only:

- **`clear_hour_assistant`** (front agent) — talks to the visitor, owns the place, the target
  and the outdoor plan, and can hand comparison work to `hour_finder`.
- **`hour_finder`** — compares hours for a length, a day and a daylight rule, and returns the
  numbers and the reasons. It cannot see the chat.

Eight site actions, wrapped around the page's own functions:

| Action | Effect | Does |
| --- | --- | --- |
| `get_air_state` | read | place, target, air now, next 12 hours, sunrise and sunset, windows, plans, the page's rules |
| `search_place` | write | searches Open-Meteo geocoding and fills the page's result list |
| `set_place` | write | loads one result and reads its air |
| `set_target` | write | WHO guideline, interim target 4 or interim target 3 |
| `find_clean_windows` | read | answers for any length, day and daylight rule without changing the page |
| `plan_outing` | write | saves a window in the visitor's plan, in their browser |
| `cancel_plan` | irreversible | removes one plan, after the visitor confirms in the runtime's dialog |
| `refresh_air` | write | reads the services again |

Each action the manifest lists in `actions.agentTools` is a `website_<action>` tool, and an
agent is offered only the ones its own `tools` list names. The published network carries a
toolbox agent (`website_<action>`) for each, as the builder adds when an agent lists the name:
`clear_hour_assistant` lists `hour_finder` and all eight `website_*` tools, and `hour_finder`
lists the two reads it calls (`website_get_air_state`, `website_find_clean_windows`).

There is **one irreversible action**: `cancel_plan` deletes a saved plan from the visitor's
browser and the page has no undo for it. So the runtime's confirmation dialog stays in place
and waits for the visitor's yes: it names `cancel_plan` and shows the plan id it would
remove, and nothing is removed when the visitor declines. Every other action is a read or a
reversible write, and the page books, pays or sends nothing.

## Being called by other agent sites

`bridge/bridge-actions.js` shares two reads with **every** origin (`callerOrigins: ["*"]`),
because both return only what the page shows anyone about a place, and take no visitor data:

- `check_air` — the air over a place now, against a WHO target.
- `find_clean_windows` — the hours that qualify over a place, for a given length.

A school page, a running club or a travel agent can therefore ask Clear Hour before it plans
anything outdoors. The caller supplies a place name or coordinates, a length and a target; the
answer carries a reading, its WHO comparison, the windows and their share of a day's PM2.5
budget. Nothing about the visitor crosses the bridge.

Check it the way another site sees it:

```shell
node skills/agentify-website/scripts/check_partner.mjs https://gyubinh001.github.io/clear-hour/clear_hour
```

## How the decision is made

1. A **window** is a run of whole hours where every hour is at or below the target's PM2.5
   and ozone levels and under a 60% chance of rain; with daylight only on, it also sits
   between sunrise and sunset. Runs shorter than the outing are skipped.
2. Windows are **ranked by average PM2.5**; a window that overlaps one already picked is left
   out, so three cards mean three different times of day. Nitrogen dioxide is reported with
   every window but never disqualifies an hour: the WHO value is a 24-hour average meant for a
   busy road, and a park hour rarely meets it.
3. A **day's budget** is the target times 24 hours. A two-hour window at 8 µg/m³ uses 16 of the
   360 µg·h/m³ a day allows at the WHO guideline. It compares hours; it is not a medical dose.
4. Targets are the published WHO 2021 values: guideline (PM2.5 15, PM10 45, ozone 100, NO2 25
   µg/m³), interim target 4 (25, 50, 120, 50), interim target 3 (37.5, 75, 160, 120).

Clear Hour is not medical advice. The model is an estimate, air varies street by street, and
for asthma, COPD, heart disease or pregnancy a clinician's advice comes first. The page says so
where it matters.

## Build and test

Needs Node.js 22 or newer, and the `agentify-website` starter from
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web).

```shell
# rebuild the published network, manifest extras, bridge and discovery files
node skills/agentify-website/scripts/build_network.mjs clear_hour.hocon --manifest agent-manifest.json

# check the published files without writing
node skills/agentify-website/scripts/build_network.mjs clear_hour.hocon --manifest agent-manifest.json --check

# the tests: the network, the actions, the window maths, the page operations
node --test "tests/*.test.mjs"
# (17 tests; the page tests build their hours from today's date, so they pass on any day
# and in any time zone)

# serve locally with the CORS headers a real host must send
node skills/agentify-website/scripts/serve_site.mjs . --port 8099
```

## Try it

Open the site, type a place (or use your location), pick a target, and read the windows. Then
open **Ask Clear Hour**, add an AI provider key in ⚙ AI model settings (any OpenAI-compatible
router; hosted Otari, OpenRouter or a local model), and ask:

- "Is 4pm good for a run here?"
- "When is the cleanest two hours to take my daughter outside tomorrow?"
- "Plan a three-hour walk for Saturday morning and tell me its share of a day's budget."
- "Is the air better now or tonight, and what does the ozone do this afternoon?"

Your key stays in your browser and is sent only to the router you pick. This site pays for no
model calls, which is the point: the agent graph is public and portable, the inference is the
visitor's choice.

## Data and licences

- Clear Hour's own code — the page (`index.html`, `app.js`, `air.js`, `site-actions.js`,
  `site.js`, the stylesheets), the agent network (`clear_hour.hocon`,
  `clear_hour.network.json`) and its instructions — is **MIT licensed** (see [`LICENSE`](LICENSE)).
  Everything you build is open source, so every file the page ships can be reused.
- Air quality and weather: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0), read from the
  browser, no key.
- Thresholds: [WHO global air quality guidelines, 2021](https://www.who.int/publications/i/item/9789240034228).
- Browser runtime: the nsdeploy runtime as republished in the Cognizant `agentify-website`
  starter under `runtime/`, Apache 2.0 (see `runtime/LICENSE.txt`). It keeps its own licence.
- Fonts: a subset of Liberation Sans, SIL OFL 1.1 (see `fonts/LICENSE-Liberation.txt`).
- The agent network and its instructions are public by design. Reuse is welcome with
  attribution.

---

## Author

Built by **Gyubin Hwang** ([@gyubinh001](https://github.com/gyubinh001)). Other work: the free [Release Confidence CLI](https://github.com/gyubinh001/release-confidence-cli) and the [Release Confidence Kit](https://gyubinh.gumroad.com/l/release-confidence-kit).
