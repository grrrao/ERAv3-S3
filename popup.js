// ============================================================
// Configuration
// ============================================================

let OLLAMA_HOST = "http://localhost:11434";
let OLLAMA_MODEL = "gemma4:26b";

// Conversation history (mirrors the Python messages array)
let messages = [];

// State tracked across the conversation
const agentState = {
  location: null,
  temperatureCelsius: null,
  waterLitres: null,
  waterPerHour: null,
  reminders: [],       // { hour, message }
  dietType: null,      // "vegetarian" | "non-vegetarian"
  foodSchedule: null,  // { "11am": [...], "2pm": [...], "5pm": [...], "8pm": [...] }
};

// ============================================================
// System Prompt
// ============================================================

const SYSTEM_PROMPT = `You are a helpful health assistant agent that guides users through hydration and nutrition planning.

You have access to the following tools:

1. get_temperature(location: str) -> str
   Get the current temperature in Celsius for a given location.
   Example: get_temperature("Mumbai")

2. calculate_water_intake(temperature_celsius: number) -> str
   Calculate the recommended daily water intake in litres based on temperature.
   Rules: <25°C = 3L, 25-35°C = 4L, >35°C = 5L.
   Then divides total by 14 to give per-hour amount (7am–9pm window).
   Example: calculate_water_intake(32)

3. set_reminder(hour: number, message: str) -> str
   Schedule a reminder at a specific hour (24h format). Returns confirmation.
   Use this to set hourly water reminders between 7 and 21 (7am–9pm).
   Also use this to tell the user what to eat or drink RIGHT NOW given the current time.
   Example: set_reminder(8, "Drink 285ml of water")

4. generate_food_list(diet_type: str) -> str
   Generate a full day food schedule (11am, 2pm, 5pm, 8pm) for vegetarian or non-vegetarian.
   Returns 5 random options for each meal slot.
   diet_type must be exactly "vegetarian" or "non-vegetarian".
   Example: generate_food_list("vegetarian")

You must respond in ONE of these two JSON formats:

If you need to use a tool:
{"tool_name": "<name>", "tool_arguments": {"<arg>": <value>}}

If you have a final answer / message for the user:
{"answer": "<your message>"}

IMPORTANT RULES:
- Respond with ONLY the JSON. No markdown fences. No extra text.
- Be verbose and friendly in your answer messages — explain what tools you called and why.
- Always call get_temperature after learning the user's location.
- Always call calculate_water_intake after getting the temperature.
- Always set 14 reminders (hours 7–20) for water intake after calculating water.
- Always call generate_food_list after learning diet preference.
- After the user gives the current time, call set_reminder with that hour and a combined message showing what to eat AND drink at that time.
- Format reminders and food schedules clearly using line breaks.
- When presenting the food schedule, list all 5 options for each meal time so the user can choose.

CONVERSATION FLOW:
Step 1: Greet user and ask for their location.
Step 2: Call get_temperature(location).
Step 3: Call calculate_water_intake(temperature).
Step 4: Call set_reminder 14 times (hours 7 through 20) with water amount.
Step 5: Present summary of water plan, then ask if user is vegetarian or non-vegetarian.
Step 6: Call generate_food_list(diet_type).
Step 7: Present the food schedule with all options.
Step 8: Ask what time it is right now.
Step 9: Call set_reminder(current_hour, combined eat+drink message).
Step 10: Give final summary.
`;

// ============================================================
// Tools
// ============================================================

const weatherData = {
  "mumbai":        { temp: 32, condition: "Humid, Partly Cloudy" },
  "delhi":         { temp: 38, condition: "Hot, Dry" },
  "london":        { temp: 14, condition: "Rainy" },
  "new york":      { temp: 22, condition: "Sunny" },
  "tokyo":         { temp: 26, condition: "Mild, Windy" },
  "san francisco": { temp: 17, condition: "Foggy" },
  "bangalore":     { temp: 27, condition: "Pleasant" },
  "chennai":       { temp: 36, condition: "Hot, Humid" },
  "dubai":         { temp: 41, condition: "Very Hot, Sunny" },
  "singapore":     { temp: 30, condition: "Tropical, Humid" },
  "paris":         { temp: 16, condition: "Cloudy" },
  "sydney":        { temp: 24, condition: "Mild, Sunny" },
  "toronto":       { temp: 18, condition: "Clear" },
  "berlin":        { temp: 13, condition: "Cool, Overcast" },
  "moscow":        { temp: 8,  condition: "Cold" },
  "cairo":         { temp: 39, condition: "Very Hot, Dry" },
  "beijing":       { temp: 25, condition: "Hazy" },
  "hyderabad":     { temp: 35, condition: "Hot" },
  "kolkata":       { temp: 33, condition: "Hot, Humid" },
  "pune":          { temp: 28, condition: "Warm" },
};

function get_temperature(location) {
  const key = location.toLowerCase().trim();
  if (weatherData[key]) {
    const d = weatherData[key];
    agentState.location = location;
    agentState.temperatureCelsius = d.temp;
    return JSON.stringify({ location, temperature_celsius: d.temp, condition: d.condition });
  }
  // Fallback: generate a plausible temp so the agent can continue
  const fallbackTemp = 28;
  agentState.location = location;
  agentState.temperatureCelsius = fallbackTemp;
  return JSON.stringify({ location, temperature_celsius: fallbackTemp, condition: "Partly Cloudy", note: "Estimated — live API not connected" });
}

function calculate_water_intake(temperature_celsius) {
  const temp = Number(temperature_celsius);
  let litres;
  if (temp < 25) litres = 3;
  else if (temp <= 35) litres = 4;
  else litres = 5;

  const perHour = +(litres / 14).toFixed(0) || Math.round((litres / 14) * 1000);
  const perHourMl = Math.round((litres / 14) * 1000);

  agentState.waterLitres = litres;
  agentState.waterPerHour = perHourMl;

  return JSON.stringify({
    temperature_celsius: temp,
    daily_water_litres: litres,
    window_hours: 14,
    per_hour_ml: perHourMl,
    schedule_start: "07:00",
    schedule_end: "21:00",
  });
}

function set_reminder(hour, message) {
  const h = Number(hour);
  const label = h < 12 ? `${h}:00 AM` : h === 12 ? "12:00 PM" : `${h - 12}:00 PM`;
  const reminder = { hour: h, label, message };
  agentState.reminders.push(reminder);
  return JSON.stringify({ status: "reminder_set", time: label, message });
}

const vegFoodPool = {
  "11am": [
    "Idli with sambar and coconut chutney",
    "Poha with peanuts and lemon",
    "Upma with vegetables and cashews",
    "Whole wheat toast with avocado and sprouts",
    "Oats porridge with banana and honey",
    "Moong dal cheela with green chutney",
    "Vegetable daliya with curd",
  ],
  "2pm": [
    "Dal rice with mixed vegetable sabzi",
    "Rajma chawal with cucumber raita",
    "Roti with paneer bhurji and salad",
    "Chole with steamed rice and pickle",
    "Vegetable pulao with mint raita",
    "Lentil soup with whole wheat bread",
    "Palak paneer with jeera rice",
  ],
  "5pm": [
    "Mixed fruit bowl with nuts",
    "Roasted makhana (fox nuts)",
    "Whole wheat crackers with hummus",
    "Steamed corn with lime and chaat masala",
    "Chana chaat with onion and coriander",
    "Sprout salad with pomegranate",
    "Vegetable sandwich (no butter)",
  ],
  "8pm": [
    "Khichdi with ghee and papad",
    "Vegetable soup with multigrain bread",
    "Roti with dal and mixed sabzi",
    "Paneer tikka with mint chutney",
    "Vegetable oats with turmeric",
    "Stuffed paratha with low-fat curd",
    "Tofu stir-fry with quinoa",
  ],
};

const nonVegFoodPool = {
  "11am": [
    "Egg omelette with whole wheat toast",
    "Chicken sandwich on multigrain bread",
    "Boiled eggs with avocado and salt",
    "Tuna salad wrap",
    "Egg bhurji with roti",
    "Grilled chicken strips with salad",
    "Salmon cream cheese bagel",
  ],
  "2pm": [
    "Chicken curry with steamed rice",
    "Grilled fish with roasted vegetables",
    "Mutton keema with roti and raita",
    "Prawn stir-fry with fried rice",
    "Chicken biryani with salan",
    "Egg fried rice with chilli chicken",
    "Fish tacos with coleslaw",
  ],
  "5pm": [
    "Boiled egg with black pepper",
    "Chicken tikka skewers",
    "Tuna crackers",
    "Prawn cocktail",
    "Chicken soup",
    "Egg salad with lettuce",
    "Grilled chicken bites",
  ],
  "8pm": [
    "Grilled chicken with steamed broccoli",
    "Fish curry with brown rice",
    "Mutton soup with bread",
    "Baked salmon with asparagus",
    "Egg curry with roti",
    "Chicken stew with vegetables",
    "Prawn masala with jeera rice",
  ],
};

function pickRandom(arr, n) {
  const shuffled = [...arr].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, n);
}

function generate_food_list(diet_type) {
  const pool = diet_type === "vegetarian" ? vegFoodPool : nonVegFoodPool;
  const schedule = {};
  for (const slot of ["11am", "2pm", "5pm", "8pm"]) {
    schedule[slot] = pickRandom(pool[slot], 5);
  }
  agentState.dietType = diet_type;
  agentState.foodSchedule = schedule;
  return JSON.stringify({ diet_type, food_schedule: schedule });
}

const TOOLS = { get_temperature, calculate_water_intake, set_reminder, generate_food_list };

// Tool parameter names — used by extractToolArgs when the model returns a bare value
const TOOL_PARAMS = {
  get_temperature:        ["location"],
  calculate_water_intake: ["temperature_celsius"],
  set_reminder:           ["hour", "message"],
  generate_food_list:     ["diet_type"],
};

// ============================================================
// Ollama API call (mirrors 12_full_agent_ollama.py call_llm)
// ============================================================

async function callLLM(promptText) {
  const url = `${OLLAMA_HOST}/api/generate`;
  const body = {
    model: OLLAMA_MODEL,
    prompt: promptText,
    stream: false,
    format: "json",         // force structured JSON — critical for local models
    options: { temperature: 0.1 },  // low temp = consistent tool-call format
  };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || `HTTP ${res.status} — is Ollama running at ${OLLAMA_HOST}?`);
  }
  const data = await res.json();
  return data.response || "";
}

// ============================================================
// Forgiving argument extractor (mirrors Python extract_tool_args)
// Local models (Gemma) use inconsistent key names for arguments.
// ============================================================

function extractToolArgs(parsed, toolName) {
  const CANDIDATE_KEYS = [
    "tool_arguments", "tool_args", "arguments", "args",
    "parameters", "params", "tool_agents", "input", "inputs",
  ];

  let raw = null;
  for (const key of CANDIDATE_KEYS) {
    if (key in parsed) { raw = parsed[key]; break; }
  }

  // Nothing matched — args may be top-level siblings of tool_name
  if (raw === null) {
    const extras = Object.fromEntries(
      Object.entries(parsed).filter(([k]) => !["tool_name", "answer", "name"].includes(k))
    );
    if (Object.keys(extras).length > 0) raw = extras;
  }

  // Already a plain object — use it directly
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) return raw;

  // Got a bare string/number — wrap it using the tool's first parameter name
  const params = TOOL_PARAMS[toolName] || [];
  if (raw !== null && params.length === 1) return { [params[0]]: raw };

  return {};
}

// ============================================================
// Response Parser (mirrors Python parse_llm_response)
// ============================================================

function parseLLMResponse(text) {
  text = text.trim();
  // Strip markdown fences
  if (text.startsWith("```")) {
    const lines = text.split("\n").slice(1);
    if (lines.at(-1)?.trim() === "```") lines.pop();
    text = lines.join("\n").trim();
    if (text.startsWith("json")) text = text.slice(4).trim();
  }
  try { return JSON.parse(text); } catch (_) {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
  throw new Error(`Could not parse: ${text.slice(0, 200)}`);
}

// ============================================================
// Build prompt from message history (mirrors Python loop)
// ============================================================

function buildPrompt() {
  let prompt = SYSTEM_PROMPT + "\n\n";
  for (const msg of messages) {
    if (msg.role === "user")      prompt += `User: ${msg.content}\n\n`;
    else if (msg.role === "assistant") prompt += `Assistant: ${msg.content}\n\n`;
    else if (msg.role === "tool")      prompt += `Tool Result: ${msg.content}\n\n`;
  }
  return prompt;
}

// ============================================================
// Agent loop (mirrors Python run_agent)
// ============================================================

async function runAgentLoop(userMessage, maxIterations = 20) {
  messages.push({ role: "user", content: userMessage });
  setInputEnabled(false);

  const thinkingEl = appendMessage("thinking", "⏳ Thinking…");

  for (let i = 0; i < maxIterations; i++) {
    let responseText;
    try {
      responseText = await callLLM(buildPrompt());
    } catch (err) {
      thinkingEl.remove();
      appendMessage("error", `API error: ${err.message}`);
      setInputEnabled(true);
      return;
    }

    // Show raw LLM JSON as tool-call bubble (verbose mode)
    appendMessage("tool-call", `🤖 LLM raw response:\n${responseText.trim()}`);

    let parsed;
    try {
      parsed = parseLLMResponse(responseText);
    } catch (_) {
      // Ask LLM to retry with valid JSON
      messages.push({ role: "assistant", content: responseText });
      messages.push({ role: "user", content: "Please respond with valid JSON only. No markdown, no extra text." });
      continue;
    }

    messages.push({ role: "assistant", content: responseText });

    // Final answer
    if (parsed.answer !== undefined) {
      thinkingEl.remove();
      appendMessage("agent", parsed.answer);
      setInputEnabled(true);
      return;
    }

    // Tool call
    if (parsed.tool_name) {
      const toolName = parsed.tool_name;
      const toolArgs = extractToolArgs(parsed, toolName);

      appendMessage("tool-call", `🔧 Calling tool: ${toolName}(${JSON.stringify(toolArgs)})`);

      let toolResult;
      if (TOOLS[toolName]) {
        try {
          toolResult = TOOLS[toolName](...Object.values(toolArgs));
        } catch (err) {
          toolResult = JSON.stringify({ error: err.message });
        }
      } else {
        toolResult = JSON.stringify({ error: `Unknown tool: ${toolName}` });
      }

      appendMessage("tool-result", `✅ Tool result:\n${toolResult}`);
      messages.push({ role: "tool", content: toolResult });
      continue;
    }
  }

  thinkingEl.remove();
  appendMessage("error", "Max iterations reached. The agent could not complete the task.");
  setInputEnabled(true);
}

// ============================================================
// UI helpers
// ============================================================

function appendMessage(type, text) {
  const el = document.createElement("div");
  el.className = `msg ${type}`;
  el.textContent = text;
  document.getElementById("messages").appendChild(el);
  el.scrollIntoView({ behavior: "smooth" });
  return el;
}

function setInputEnabled(enabled) {
  document.getElementById("user-input").disabled = !enabled;
  document.getElementById("send-btn").disabled = !enabled;
}

// ============================================================
// Config persistence
// Defaults come from env.json (bundled with extension, mirrors .env).
// User overrides are stored in chrome.storage.local.
// ============================================================

async function loadConfig() {
  // Step 1: load defaults from env.json
  try {
    const res = await fetch(chrome.runtime.getURL("env.json"));
    const env = await res.json();
    OLLAMA_HOST  = env.OLLAMA_HOST  || OLLAMA_HOST;
    OLLAMA_MODEL = env.OLLAMA_MODEL || OLLAMA_MODEL;
  } catch (_) { /* keep hardcoded defaults */ }

  // Step 2: apply any user overrides saved in browser storage
  return new Promise((resolve) => {
    chrome.storage.local.get(["ollamaHost", "ollamaModel"], (result) => {
      if (result.ollamaHost)  OLLAMA_HOST  = result.ollamaHost;
      if (result.ollamaModel) OLLAMA_MODEL = result.ollamaModel;
      resolve();
    });
  });
}

function saveConfig(host, model) {
  OLLAMA_HOST  = host  || OLLAMA_HOST;
  OLLAMA_MODEL = model || OLLAMA_MODEL;
  chrome.storage.local.set({ ollamaHost: OLLAMA_HOST, ollamaModel: OLLAMA_MODEL });
}

// ============================================================
// Screen switching
// ============================================================

function showScreen(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.add("hidden"));
  document.getElementById(id).classList.remove("hidden");
}

// ============================================================
// Init
// ============================================================

async function init() {
  await loadConfig();

  // Populate config fields with loaded values
  document.getElementById("host-input").value  = OLLAMA_HOST;
  document.getElementById("model-input").value = OLLAMA_MODEL;

  // Always start on chat — Ollama needs no API key
  showScreen("chat-screen");
  startConversation();

  // Settings button
  document.getElementById("settings-btn").addEventListener("click", () => {
    document.getElementById("host-input").value  = OLLAMA_HOST;
    document.getElementById("model-input").value = OLLAMA_MODEL;
    showScreen("config-screen");
  });

  // Back button
  document.getElementById("back-btn").addEventListener("click", () => {
    showScreen("chat-screen");
  });

  // Save config
  document.getElementById("save-config-btn").addEventListener("click", () => {
    const host  = document.getElementById("host-input").value.trim();
    const model = document.getElementById("model-input").value.trim();
    saveConfig(host, model);
    document.getElementById("config-status").textContent = "Saved!";
    document.getElementById("config-status").style.color = "#86efac";
    setTimeout(() => showScreen("chat-screen"), 800);
  });

  // Send on button click
  document.getElementById("send-btn").addEventListener("click", handleSend);

  // Send on Enter key
  document.getElementById("user-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
  });
}

function handleSend() {
  const input = document.getElementById("user-input");
  const text  = input.value.trim();
  if (!text) return;
  input.value = "";
  appendMessage("user", text);
  runAgentLoop(text);
}

async function startConversation() {
  // Kick off with an agent-initiated greeting via the loop
  await runAgentLoop("Hello, please start the health planning session.");
}

document.addEventListener("DOMContentLoaded", init);
