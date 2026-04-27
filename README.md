# Hydration & Nutrition Agent — Chrome Extension

A Chrome extension that acts as a personal health assistant using a local [Ollama](https://ollama.com) LLM. It runs a full agentic loop (tool calls → results → next step) entirely on your machine — no cloud API, no data leaving your device.

Based on the agent architecture from `10_full_agent.py` / `12_full_agent_ollama.py`.

---

## What it does

The agent guides you through a complete daily health plan in a chat window:

| Step | What happens |
|------|-------------|
| 1 | Asks for your **location** |
| 2 | Calls `get_temperature` to look up the temperature |
| 3 | Calls `calculate_water_intake` to determine daily water needs |
| 4 | Calls `set_reminder` ×14 to schedule hourly water reminders (7 am – 9 pm) |
| 5 | Asks if you're **vegetarian or non-vegetarian** |
| 6 | Calls `generate_food_list` to build a randomised meal plan (11 am, 2 pm, 5 pm, 8 pm) |
| 7 | Asks the **current time** |
| 8 | Calls `set_reminder` with a combined eat + drink message for right now |

Every LLM response and every tool call/result is shown as a distinct bubble so you can follow the agent's reasoning in real time.

### Water intake rules

| Temperature | Daily water | Per hour (over 14 h) |
|-------------|-------------|----------------------|
| < 25 °C | 3 litres | ~214 ml |
| 25 – 35 °C | 4 litres | ~286 ml |
| > 35 °C | 5 litres | ~357 ml |

---

## Prerequisites

1. **Ollama** installed and running — [ollama.com](https://ollama.com)
2. The model pulled locally:
   ```bash
   ollama pull gemma4:26b
   ```
3. Ollama started **with CORS open** (required for browser extensions):
   ```bash
   OLLAMA_ORIGINS=* ollama serve
   ```

> **Why `OLLAMA_ORIGINS=*`?** Chrome extensions are treated as cross-origin callers. Without this flag Ollama rejects the requests and you get a `Failed to fetch` error.

---

## Installation

1. Clone / download this folder.
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode** (toggle, top-right).
4. Click **Load unpacked** and select the `hydration-agent-extension` folder.
5. The extension icon appears in your toolbar.

---

## Configuration

### Default config (`env.json` / `.env`)

Edit `env.json` in the extension folder to change the defaults that are loaded on every startup:

```json
{
  "OLLAMA_HOST": "http://localhost:11434",
  "OLLAMA_MODEL": "gemma4:26b"
}
```

The `.env` file next to it documents the same values in standard dotenv format — keep them in sync if you edit either one.

### Runtime override (Settings screen)

Click the **⚙️** icon in the extension header at any time. Values saved here are stored in `chrome.storage.local` and take precedence over `env.json`.

---

## Project structure

```
hydration-agent-extension/
├── manifest.json   # Extension manifest (MV3), declares localhost host_permissions
├── env.json        # Default config read by the extension at startup
├── .env            # Same values in dotenv format (reference / parity)
├── popup.html      # UI — config screen + chat screen
├── popup.css       # Dark-theme styles
├── popup.js        # Agent loop, tools, Ollama API call, UI logic
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

---

## Tools

| Tool | Description |
|------|-------------|
| `get_temperature(location)` | Returns temperature in °C for the given city. Covers 20 major cities; falls back to 28 °C for unlisted locations. |
| `calculate_water_intake(temperature_celsius)` | Applies the water ruleset and returns daily litres + per-hour ml. |
| `set_reminder(hour, message)` | Stores a reminder for the given hour (24 h). Used for both water and food alerts. |
| `generate_food_list(diet_type)` | Randomly selects 5 options from each meal slot (11 am / 2 pm / 5 pm / 8 pm) for `"vegetarian"` or `"non-vegetarian"`. |

---

## Troubleshooting

| Error | Cause | Fix |
|-------|-------|-----|
| `Failed to fetch` / `Cannot reach Ollama` | CORS blocked or Ollama not running | Restart Ollama with `OLLAMA_ORIGINS=* ollama serve` |
| `HTTP 404` | Model name wrong | Check `env.json` model name matches `ollama list` |
| Agent loops without answering | Model not following JSON format | Lower temperature in `popup.js` (`options: { temperature: 0.05 }`) or try a different model |
| Extension doesn't load | Missing file or manifest error | Check Chrome's extension error detail on `chrome://extensions` |

---

## How the agent loop works

The loop mirrors the Python implementation in `12_full_agent_ollama.py`:

```
User message
    │
    ▼
Build prompt (system prompt + full conversation history)
    │
    ▼
POST /api/generate  ──► Ollama (gemma4:26b)
    │                    format: "json", temperature: 0.1
    ▼
Parse JSON response
    ├── { "answer": "..." }  ──► show to user, stop
    └── { "tool_name": "...", "tool_arguments": {...} }
            │
            ▼
       extractToolArgs()   ← forgiving parser handles Gemma's sloppy output
            │
            ▼
       Execute tool locally
            │
            ▼
       Append tool result to history, loop again
```

`extractToolArgs` tolerates the key-name variations local models emit (`tool_args`, `arguments`, `tool_agents`, bare top-level values, etc.) — the same defensive logic as the Python `extract_tool_args` function.
