const { app, BrowserWindow, Menu, Tray, nativeImage, globalShortcut, shell, ipcMain, dialog, screen } = require("electron");
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

const REPO_DIR = path.resolve(__dirname, "..");
const ICON_PATH = path.join(__dirname, "icon.png");
const CONFIG_DIR = path.join(os.homedir(), ".config", "theta-protos");
const ENV_PATH = path.join(CONFIG_DIR, ".env");
const WINDOW_STATE_PATH = path.join(CONFIG_DIR, "window-state.json");
const DEFAULT_DATA_DIR = path.join(os.homedir(), ".local", "share", "theta-protos");
const SERVER_LOG_PATH = path.join(DEFAULT_DATA_DIR, "server.log");

const MANAGED_KEYS = [
  "DEEPSEEK_API_KEY",
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "MINIMAX_API_KEY",
  "MINIMAX_MODEL",
  "TAVILY_API_KEY",
  "GARAGE_GYM_SECRET",
  "LOCAL_LLM_URL",
  "LOCAL_LLM_MODEL",
  "PROTOS_PUBLIC_URL",
  "TELNYX_API_KEY",
  "TELNYX_FROM",
  "TELNYX_TEXML_APP_ID",
  "TELNYX_PUBLIC_KEY",
  "TELNYX_MESSAGING_PROFILE_ID",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM",
  "PROTOS_TZ",
  "PROTOS_KEY",
];

let mainWindow = null;
let settingsWindow = null;
let companionWindow = null;
let quickAskWindow = null;
let quickAskShownAt = 0;
let tray = null;
let companionEnabled = true;
let companionChatOpen = false;
let companionChatOpenedAt = 0;
let companionHoverOpen = false;
let companionReplyOpen = false;
let companionChatReq = null;
let companionHoverLeaveTimer = null;
let companionHoverTimer = null;
let companionInCursorMode = false;
let companionHasBubble = false;
let companionPollTimer = null;
let companionGlideTimer = null;
let lastCompanionSeq = -1;
let serverProc = null;
let serverPort = 8780;
let usingSystemdService = false;
let isQuitting = false;
let didCleanup = false;
let logStream = null;

function ensureDirs() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.mkdirSync(DEFAULT_DATA_DIR, { recursive: true });
  if (!fs.existsSync(ENV_PATH)) {
    const template = [
      "# Theta (theta-protos) local desktop configuration",
      "# Add at least one model provider API key (or LOCAL_LLM_URL for Ollama/LM Studio).",
      "# You can also edit this from the app menu: Theta -> API Keys & Config (Ctrl+,)",
      "",
      "DEEPSEEK_API_KEY=",
      "ANTHROPIC_API_KEY=",
      "GEMINI_API_KEY=",
      "GROQ_API_KEY=",
      "TAVILY_API_KEY=",
      "",
      "# Local OpenAI-compatible model (e.g. Ollama: http://127.0.0.1:11434/v1)",
      "LOCAL_LLM_URL=",
      "LOCAL_LLM_MODEL=",
      "",
      "# Time zone (e.g. America/Denver, America/New_York)",
      "PROTOS_TZ=America/Denver",
      "",
      "# Leave PROTOS_KEY empty for frictionless localhost-only desktop use.",
      "PROTOS_KEY=",
      "",
    ].join("\n");
    fs.writeFileSync(ENV_PATH, template, { mode: 0o600 });
  }
}

function parseEnvFile(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) return result;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (val !== "") {
      result[key] = val;
    }
  }
  return result;
}

function saveEnvValues(updates) {
  ensureDirs();
  const existingLines = fs.existsSync(ENV_PATH)
    ? fs.readFileSync(ENV_PATH, "utf8").split(/\r?\n/)
    : [];

  const seen = new Set();
  const outLines = existingLines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) return line;
    const eq = trimmed.indexOf("=");
    if (eq === -1) return line;
    const key = trimmed.slice(0, eq).trim();
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      seen.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  for (const [key, val] of Object.entries(updates)) {
    if (!seen.has(key)) {
      outLines.push(`${key}=${val}`);
    }
  }

  fs.writeFileSync(ENV_PATH, outLines.join("\n").replace(/\n+$/, "\n"), { mode: 0o600 });
}

function loadMergedEnv() {
  ensureDirs();
  const repoEnv = parseEnvFile(path.join(REPO_DIR, ".env"));
  const userEnv = parseEnvFile(ENV_PATH);
  return { ...repoEnv, ...userEnv };
}

function hasAnyProvider(envMap) {
  return Boolean(
    envMap.DEEPSEEK_API_KEY ||
      envMap.ANTHROPIC_API_KEY ||
      envMap.GEMINI_API_KEY ||
      envMap.GROQ_API_KEY ||
      envMap.LOCAL_LLM_URL
  );
}

function findPythonBinary() {
  const venvPy = path.join(REPO_DIR, ".venv", "bin", "python");
  if (fs.existsSync(venvPy)) return venvPy;
  return "python3";
}

function findFreePort(preferred = 8780) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => {
      const fallback = net.createServer();
      fallback.unref();
      fallback.on("error", reject);
      fallback.listen(0, "127.0.0.1", () => {
        const { port } = fallback.address();
        fallback.close(() => resolve(port));
      });
    });
    server.listen(preferred, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function isHealthOk(port) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.setTimeout(800, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function runSystemctl(args) {
  return new Promise((resolve, reject) => {
    execFile("systemctl", ["--user", ...args], (err, stdout, stderr) => {
      if (err) reject(new Error(stderr || err.message));
      else resolve(stdout.trim());
    });
  });
}

async function isSystemdServiceEnabled() {
  try {
    const out = await runSystemctl(["is-enabled", "theta-protos.service"]);
    return out === "enabled";
  } catch (_) {
    return false;
  }
}

function waitForHealth(port, timeoutMs = 20000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    function attempt() {
      if (Date.now() - start > timeoutMs) {
        return reject(new Error(`Theta backend did not respond on 127.0.0.1:${port} within ${timeoutMs}ms`));
      }
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else {
          setTimeout(attempt, 200);
        }
      });
      req.on("error", () => setTimeout(attempt, 200));
      req.setTimeout(1500, () => {
        req.destroy();
        setTimeout(attempt, 200);
      });
    }
    attempt();
  });
}

function stopBackend() {
  return new Promise((resolve) => {
    if (!serverProc || serverProc.killed) {
      serverProc = null;
      return resolve();
    }
    const proc = serverProc;
    serverProc = null;
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch (_) {}
      resolve();
    }, 3000);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      proc.kill("SIGTERM");
    } catch (_) {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function startBackend(forceRestart = false) {
  ensureDirs();

  const userEnv = loadMergedEnv();
  const preferredPort = Number(userEnv.PORT) || 8780;

  // Prefer the always-on systemd user service when enabled
  if (await isSystemdServiceEnabled()) {
    usingSystemdService = true;
    serverPort = preferredPort;
    if (forceRestart || !(await isHealthOk(serverPort))) {
      await runSystemctl(["restart", "theta-protos.service"]);
    }
    await waitForHealth(serverPort, 20000);
    return serverPort;
  }

  // If something is already serving Theta on the preferred port and not restarting, reuse it
  if (!forceRestart && (await isHealthOk(preferredPort))) {
    usingSystemdService = true;
    serverPort = preferredPort;
    return serverPort;
  }

  usingSystemdService = false;
  await stopBackend();

  serverPort = await findFreePort(preferredPort);
  const dataDir = userEnv.PROTOS_DATA || DEFAULT_DATA_DIR;
  fs.mkdirSync(dataDir, { recursive: true });

  const childEnv = {
    ...process.env,
    ...userEnv,
    HOST: "127.0.0.1",
    PORT: String(serverPort),
    PROTOS_DATA: dataDir,
    VANTAGE_BUNDLED: userEnv.VANTAGE_BUNDLED || "1",
    PROTOS_DESKTOP_TOOLS: userEnv.PROTOS_DESKTOP_TOOLS || "1",
    PYTHONUNBUFFERED: "1",
  };
  // Never inherit Railway deployment flags locally
  delete childEnv.RAILWAY_ENVIRONMENT;
  delete childEnv.PROTOS_PUBLIC;
  // If user left PROTOS_KEY empty in .env, ensure it's unset so localhost has no login wall
  if (!userEnv.PROTOS_KEY) {
    delete childEnv.PROTOS_KEY;
  }

  if (logStream) {
    try {
      logStream.end();
    } catch (_) {}
  }
  logStream = fs.createWriteStream(SERVER_LOG_PATH, { flags: "a" });
  logStream.write(`\n--- Starting Theta backend at ${new Date().toISOString()} on 127.0.0.1:${serverPort} ---\n`);

  const py = findPythonBinary();
  serverProc = spawn(py, ["-m", "server"], {
    cwd: REPO_DIR,
    env: childEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });

  serverProc.stdout.on("data", (chunk) => {
    logStream.write(chunk);
  });
  serverProc.stderr.on("data", (chunk) => {
    logStream.write(chunk);
  });
  serverProc.on("exit", (code, signal) => {
    logStream.write(`--- Backend exited (code=${code}, signal=${signal}) ---\n`);
    if (!isQuitting && serverProc === null) return;
  });

  await waitForHealth(serverPort, 20000);
  return serverPort;
}

function loadWindowState() {
  try {
    const raw = fs.readFileSync(WINDOW_STATE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && parsed.v === 2 && typeof parsed.width === "number" && typeof parsed.height === "number") {
      return parsed;
    }
  } catch (_) {}
  const wa = screen.getPrimaryDisplay().workAreaSize;
  return {
    v: 2,
    width: Math.min(1440, Math.max(1120, wa.width - 60)),
    height: Math.min(920, Math.max(760, wa.height - 60)),
  };
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  const bounds = { v: 2, ...win.getBounds() };
  try {
    fs.writeFileSync(WINDOW_STATE_PATH, JSON.stringify(bounds, null, 2));
  } catch (_) {}
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 560,
    height: 700,
    minWidth: 460,
    minHeight: 540,
    title: "Theta — API Keys & Local Config",
    icon: ICON_PATH,
    parent: mainWindow || undefined,
    backgroundColor: "#0f1115",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "settings-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWindow.loadFile(path.join(__dirname, "settings.html"));
  settingsWindow.on("closed", () => {
    settingsWindow = null;
  });
}

function buildMenu() {
  const template = [
    {
      label: "Theta",
      submenu: [
        {
          label: "API Keys & Config...",
          accelerator: "CmdOrCtrl+,",
          click: () => openSettingsWindow(),
        },
        {
          label: "Open Data Folder",
          click: () => shell.openPath(DEFAULT_DATA_DIR),
        },
        {
          label: "View Server Log",
          click: () => shell.openPath(SERVER_LOG_PATH),
        },
        { type: "separator" },
        {
          label: "Restart Local Backend",
          click: async () => {
            try {
              const port = await startBackend(true);
              if (mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.on("did-finish-load", () => {
    // Keep the Pet companion in sync whenever the main app reloads (Ctrl+R)
    if (companionWindow && !companionWindow.isDestroyed() && !companionWindow.webContents.isLoading()) {
      companionWindow.webContents.reloadIgnoringCache();
    }
  });
  mainWindow.loadURL(`http://127.0.0.1:${port}`);
              }
            } catch (err) {
              dialog.showErrorBox("Restart Failed", String(err));
            }
          },
        },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow(port) {
  const state = loadWindowState();
  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 960,
    minHeight: 640,
    title: "Theta",
    icon: ICON_PATH,
    backgroundColor: "#000000",
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "main-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
    },
  });

  mainWindow.on("maximize", () => mainWindow.webContents.send("win:maxChanged", true));
  mainWindow.on("unmaximize", () => mainWindow.webContents.send("win:maxChanged", false));

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  mainWindow.on("close", (event) => {
    saveWindowState(mainWindow);
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
    if (isQuitting) {
      if (companionWindow && !companionWindow.isDestroyed()) companionWindow.destroy();
      if (quickAskWindow && !quickAskWindow.isDestroyed()) quickAskWindow.destroy();
      app.quit();
    }
  });

  mainWindow.webContents.on("did-finish-load", () => {
    // Keep the Pet companion in sync whenever the main app reloads (Ctrl+R)
    if (companionWindow && !companionWindow.isDestroyed() && !companionWindow.webContents.isLoading()) {
      companionWindow.webContents.reloadIgnoringCache();
    }
  });
  mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

function createQuickAskWindow() {
  if (quickAskWindow && !quickAskWindow.isDestroyed()) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const w = 640, h = 76;
  quickAskWindow = new BrowserWindow({
    width: w,
    height: h,
    x: Math.round(wa.x + (wa.width - w) / 2),
    y: Math.round(wa.y + wa.height * 0.22),
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "quickask-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  quickAskWindow.loadFile(path.join(__dirname, "quickask.html"));
  quickAskWindow.setAlwaysOnTop(true, "screen-saver");
  quickAskWindow.on("blur", () => {
    if (Date.now() - quickAskShownAt < 650) return;
    if (quickAskWindow && !quickAskWindow.isDestroyed()) quickAskWindow.hide();
  });
  quickAskWindow.on("closed", () => { quickAskWindow = null; });
}

function toggleQuickAsk(prefill = "") {
  if (!companionEnabled) {
    companionEnabled = true;
    createCompanionWindow();
    lastCompanionSeq = -1;
    startCompanionPolling();
  }
  if (!companionWindow || companionWindow.isDestroyed()) createCompanionWindow();
  companionChatOpen = true;
  companionChatOpenedAt = Date.now();
  const wa = screen.getPrimaryDisplay().workArea;
  companionWindow.setIgnoreMouseEvents(false);
  companionWindow.setBounds({ x: wa.x + wa.width - 420 - 16, y: wa.y + wa.height - 84 - 16, width: 420, height: 84 });
  companionWindow.setFocusable(true);
  companionWindow.setAlwaysOnTop(true, "screen-saver");
  companionWindow.show();
  companionWindow.focus();
  const sendOpen = () => {
    if (companionWindow && !companionWindow.isDestroyed()) {
      companionWindow.webContents.send("companion:chatToggle", prefill || "");
    }
  };
  if (companionWindow.webContents.isLoading()) companionWindow.webContents.once("did-finish-load", sendOpen);
  else sendOpen();
}

function cleanupOverlays() {
  if (didCleanup) return;
  didCleanup = true;
  try { globalShortcut.unregisterAll(); } catch (_) {}
  if (companionPollTimer) { clearInterval(companionPollTimer); companionPollTimer = null; }
  if (companionHoverTimer) { clearInterval(companionHoverTimer); companionHoverTimer = null; }
  if (companionHoverLeaveTimer) { clearTimeout(companionHoverLeaveTimer); companionHoverLeaveTimer = null; }
  if (companionGlideTimer) { clearInterval(companionGlideTimer); companionGlideTimer = null; }
  if (companionWindow && !companionWindow.isDestroyed()) companionWindow.destroy();
  if (quickAskWindow && !quickAskWindow.isDestroyed()) quickAskWindow.destroy();
  if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.destroy();
}

function createTray() {
  if (tray) return;
  try {
    const img = nativeImage.createFromPath(ICON_PATH).resize({ width: 22, height: 22 });
    tray = new Tray(img);
    tray.setToolTip("Theta");
    const refreshTrayMenu = () => {
      tray.setContextMenu(Menu.buildFromTemplate([
        {
          label: "Show Theta",
          click: () => {
            if (!mainWindow || mainWindow.isDestroyed()) createMainWindow(serverPort);
            else { mainWindow.show(); mainWindow.focus(); }
          },
        },
        { label: "Quick Ask Theta", click: () => toggleQuickAsk() },
        { type: "separator" },
        {
          label: companionEnabled ? "Hide Dot Pet" : "Show Dot Pet",
          click: () => {
            companionEnabled = !companionEnabled;
            if (companionEnabled) { createCompanionWindow(); lastCompanionSeq = -1; startCompanionPolling(); }
            else if (companionWindow && !companionWindow.isDestroyed()) companionWindow.close();
            refreshTrayMenu();
          },
        },
        { label: "API Keys & Local Config…", click: () => openSettingsWindow() },
        { type: "separator" },
        {
          label: "Relaunch Theta Desktop",
          click: () => {
            isQuitting = true;
            cleanupOverlays();
            app.relaunch();
            app.exit(0);
          },
        },
        { label: "Quit Theta", click: () => { isQuitting = true; cleanupOverlays(); app.quit(); } },
      ]));
    };
    refreshTrayMenu();
    tray.on("click", () => {
      if (!mainWindow || mainWindow.isDestroyed()) createMainWindow(serverPort);
      else if (mainWindow.isVisible()) mainWindow.hide();
      else { mainWindow.show(); mainWindow.focus(); }
    });
  } catch (_) {}
}

function createCompanionWindow() {
  if (companionWindow && !companionWindow.isDestroyed()) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const w = 84, h = 84;
  companionWindow = new BrowserWindow({
    width: w,
    height: h,
    x: wa.x + wa.width - w - 16,
    y: wa.y + wa.height - h - 16,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "companion-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  companionWindow.setAlwaysOnTop(true, "screen-saver");
  companionWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Tight 84x84 corner footprint is interactive so clicking the Pet always opens Quick-Chat
  companionWindow.setIgnoreMouseEvents(false);
  companionWindow.webContents.once("did-finish-load", () => {
    if (!companionWindow || companionWindow.isDestroyed()) return;
    companionWindow.showInactive();
    lastCompanionSeq = -1;
  });
  companionWindow.on("blur", () => {
    if (!companionChatOpen || Date.now() - companionChatOpenedAt < 450) return;
    if (companionWindow && !companionWindow.isDestroyed()) {
      companionWindow.webContents.send("companion:chatClose");
    }
  });
  companionWindow.loadFile(path.join(__dirname, "companion.html"));
  companionWindow.on("closed", () => {
    companionWindow = null;
    companionChatOpen = false;
    companionHoverOpen = false;
    companionReplyOpen = false;
    if (companionChatReq) { try { companionChatReq.destroy(); } catch (_) {} companionChatReq = null; }
    if (companionHoverLeaveTimer) { clearTimeout(companionHoverLeaveTimer); companionHoverLeaveTimer = null; }
  });
  startCompanionHoverWatch();
}

function sizeCompanionForState() {
  if (!companionWindow || companionWindow.isDestroyed()) return;
  const wa = screen.getPrimaryDisplay().workArea;
  if (companionReplyOpen) {
    companionWindow.setBounds({ x: wa.x + wa.width - 420 - 16, y: wa.y + wa.height - 320 - 16, width: 420, height: 320 });
    companionWindow.setIgnoreMouseEvents(false);
  } else if (companionChatOpen || companionHoverOpen) {
    companionWindow.setBounds({ x: wa.x + wa.width - 420 - 16, y: wa.y + wa.height - 84 - 16, width: 420, height: 84 });
    companionWindow.setIgnoreMouseEvents(false);
  } else {
    positionCompanionCorner(false, companionHasBubble);
    companionWindow.setIgnoreMouseEvents(false);
  }
}

function startCompanionHoverWatch() {
  if (companionHoverTimer) clearInterval(companionHoverTimer);
  companionHoverTimer = setInterval(() => {
    if (!companionEnabled || !companionWindow || companionWindow.isDestroyed()) return;
    if (companionInCursorMode || companionHasBubble) return;
    let pt;
    try { pt = screen.getCursorScreenPoint(); } catch (_) { return; }
    const wa = screen.getPrimaryDisplay().workArea;
    const petCx = wa.x + wa.width - 16 - 42;
    const petCy = wa.y + wa.height - 16 - 42;
    const nearPet = Math.hypot(pt.x - petCx, pt.y - petCy) <= 95;
    const h = companionReplyOpen ? 320 : 84;
    const pillX = wa.x + wa.width - 420 - 16;
    const pillY = wa.y + wa.height - h - 16;
    const inExpanded = pt.x >= pillX - 14 && pt.x <= wa.x + wa.width && pt.y >= pillY - 14 && pt.y <= wa.y + wa.height;

    if (nearPet && !companionChatOpen && !companionHoverOpen) {
      if (companionHoverLeaveTimer) { clearTimeout(companionHoverLeaveTimer); companionHoverLeaveTimer = null; }
      companionHoverOpen = true;
      sizeCompanionForState();
      companionWindow.setAlwaysOnTop(true, "screen-saver");
      companionWindow.showInactive();
      companionWindow.webContents.send("companion:chatHover", true);
    } else if (companionHoverOpen && !companionChatOpen) {
      if (inExpanded) {
        if (companionHoverLeaveTimer) { clearTimeout(companionHoverLeaveTimer); companionHoverLeaveTimer = null; }
      } else if (!companionHoverLeaveTimer) {
        companionHoverLeaveTimer = setTimeout(() => {
          companionHoverLeaveTimer = null;
          if (!companionWindow || companionWindow.isDestroyed() || companionChatOpen) return;
          companionHoverOpen = false;
          companionWindow.webContents.send("companion:chatHover", false);
          setTimeout(() => {
            if (!companionWindow || companionWindow.isDestroyed() || companionChatOpen || companionHoverOpen) return;
            sizeCompanionForState();
          }, 160);
        }, 90);
      }
    }
  }, 90);
}

function glideCompanionTo(tx, ty, tw, th, durationMs = 280) {
  if (!companionWindow || companionWindow.isDestroyed()) return;
  if (companionGlideTimer) { clearInterval(companionGlideTimer); companionGlideTimer = null; }
  const start = companionWindow.getBounds();
  if (Math.hypot(tx - start.x, ty - start.y) < 4 && start.width === tw && start.height === th) {
    companionWindow.setBounds({ x: tx, y: ty, width: tw, height: th });
    return;
  }
  const t0 = Date.now();
  companionGlideTimer = setInterval(() => {
    if (!companionWindow || companionWindow.isDestroyed()) {
      clearInterval(companionGlideTimer); companionGlideTimer = null; return;
    }
    const p = Math.min(1, (Date.now() - t0) / durationMs);
    const e = 1 - Math.pow(1 - p, 3); // smooth cubic ease-out
    companionWindow.setBounds({
      x: Math.round(start.x + (tx - start.x) * e),
      y: Math.round(start.y + (ty - start.y) * e),
      width: p < 0.5 ? start.width : tw,
      height: p < 0.5 ? start.height : th,
    });
    if (p >= 1) {
      clearInterval(companionGlideTimer);
      companionGlideTimer = null;
    }
  }, 16);
}

function positionCompanionCorner(animate = false, hasBubble = companionHasBubble) {
  if (!companionWindow || companionWindow.isDestroyed() || companionChatOpen) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const w = hasBubble ? 420 : 84;
  const h = hasBubble ? 140 : 84;
  const tx = wa.x + wa.width - w - 16;
  const ty = wa.y + wa.height - h - 16;
  if (animate) glideCompanionTo(tx, ty, w, h, 260);
  else companionWindow.setBounds({ x: tx, y: ty, width: w, height: h });
}

function companionAuthHeaders() {
  const key = loadMergedEnv().PROTOS_KEY;
  return key ? { "X-Protos-Key": key } : {};
}

function startCompanionPolling() {
  if (companionPollTimer) clearInterval(companionPollTimer);
  const headers = companionAuthHeaders();
  companionPollTimer = setInterval(() => {
    if (!companionEnabled || !companionWindow || companionWindow.isDestroyed()) return;
    const req = http.get({ hostname: "127.0.0.1", port: serverPort, path: "/api/desktop/companion", headers }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return; }
      let body = "";
      res.on("data", (c) => { body += c; });
      res.on("end", () => {
        try {
          const data = JSON.parse(body);
          if (!companionWindow || companionWindow.isDestroyed() || data.seq == null) return;
          if (data.seq !== lastCompanionSeq) {
            lastCompanionSeq = data.seq;
            const isCursor = data.state === "working" && data.x != null && data.y != null;
            companionInCursorMode = isCursor;
            companionHasBubble = !isCursor && (data.state === "attention" || (data.state === "working" && Boolean(data.label)));
            if (!companionChatOpen && !companionHoverOpen && !companionReplyOpen) {
              if (isCursor) {
                companionWindow.setIgnoreMouseEvents(true, { forward: true });
                glideCompanionTo(Math.round(data.x - 42), Math.round(data.y - 42), 84, 84, 260);
                companionWindow.setAlwaysOnTop(true, "screen-saver");
                companionWindow.showInactive();
              } else {
                positionCompanionCorner(true, companionHasBubble);
                // Parked in corner: stay clickable so clicking the Pet or attention bubble always works
                companionWindow.setIgnoreMouseEvents(false);
                companionWindow.setAlwaysOnTop(true, "screen-saver");
                if (data.state !== "idle") companionWindow.showInactive();
              }
            }
            companionWindow.webContents.send("companion:state", data);
          }
        } catch (_) {}
      });
    });
    req.on("error", () => {});
    req.setTimeout(800, () => req.destroy());
  }, 350);
}

ipcMain.on("companion:focusMain", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
  const req = http.request({ hostname: "127.0.0.1", port: serverPort, path: "/api/desktop/companion/dismiss", method: "POST", headers: companionAuthHeaders() });
  req.on("error", () => {});
  req.end();
});
ipcMain.on("companion:focusChat", () => {
  if (!companionWindow || companionWindow.isDestroyed()) return;
  if (companionHoverLeaveTimer) { clearTimeout(companionHoverLeaveTimer); companionHoverLeaveTimer = null; }
  companionChatOpen = true;
  companionHoverOpen = false;
  companionChatOpenedAt = Date.now();
  sizeCompanionForState();
  companionWindow.setFocusable(true);
  companionWindow.setAlwaysOnTop(true, "screen-saver");
  companionWindow.show();
  companionWindow.focus();
});
ipcMain.on("companion:setChatOpen", (_event, open) => {
  if (!companionWindow || companionWindow.isDestroyed()) return;
  if (companionHoverLeaveTimer) { clearTimeout(companionHoverLeaveTimer); companionHoverLeaveTimer = null; }
  companionChatOpen = Boolean(open);
  companionHoverOpen = false;
  if (companionChatOpen) {
    companionChatOpenedAt = Date.now();
    sizeCompanionForState();
    companionWindow.setFocusable(true);
    companionWindow.setAlwaysOnTop(true, "screen-saver");
    companionWindow.show();
    companionWindow.focus();
  } else {
    setTimeout(() => {
      if (!companionWindow || companionWindow.isDestroyed() || companionChatOpen || companionHoverOpen) return;
      sizeCompanionForState();
    }, 160);
  }
});
ipcMain.on("companion:clearReply", () => {
  companionReplyOpen = false;
  if (companionChatReq) { try { companionChatReq.destroy(); } catch (_) {} companionChatReq = null; }
  sizeCompanionForState();
});
ipcMain.on("companion:sendChat", (_event, text) => {
  const msg = String(text || "").trim();
  if (!msg) return;
  if (companionChatReq) { try { companionChatReq.destroy(); } catch (_) {} companionChatReq = null; }
  companionReplyOpen = true;
  sizeCompanionForState();
  const sendReply = (data) => {
    if (companionWindow && !companionWindow.isDestroyed()) {
      companionWindow.webContents.send("companion:reply", data);
    }
  };
  const cleanPetStatus = (raw, toolName) => {
    const s = String(raw || "").trim().replace(/[…\.]+$/, "");
    if (toolName) {
      const n = String(toolName);
      if (n.includes("search")) return "Searching";
      if (n.includes("research")) return "Researching";
      if (n.includes("read") || n.includes("open")) return "Reading";
      if (n.includes("calendar")) return "Calendar";
      if (n.includes("call")) return "Calling";
      if (n.includes("screenshot")) return "Inspecting";
      if (n.includes("run")) return "Running";
      return "Working";
    }
    if (!s || /^(thinking|working|refining|processing|loading|connecting|reading prompt)/i.test(s)) return "Thinking";
    const mRead = /^(?:reading|opening|viewing|inspecting)\s+(.+)/i.exec(s);
    if (mRead) return "Reading " + mRead[1].replace(/[“”"]/g, "").split(/\s+/).slice(0, 3).join(" ");
    const mSearch = /^(?:searching|looking up|looking through)\s+(?:for\s+)?(.+)/i.exec(s);
    if (mSearch) return "Searching " + mSearch[1].replace(/[“”"]/g, "").split(/\s+/).slice(0, 3).join(" ");
    const words = s.replace(/[“”"]/g, "").split(/\s+/).filter(Boolean);
    return words.slice(0, 2).join(" ");
  };
  sendReply({ busy: true, status: "Thinking", text: "" });
  const env = loadMergedEnv();
  const headers = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (env.PROTOS_KEY) headers["X-Protos-Key"] = env.PROTOS_KEY;
  const body = JSON.stringify({ bot: "theta", text: msg, client_id: `pet-${Date.now()}` });
  let sseBuf = "";
  let replyBuf = "";
  let finished = false;
  const req = http.request({
    hostname: "127.0.0.1",
    port: serverPort,
    path: "/api/chat",
    method: "POST",
    headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
  }, (res) => {
    if (res.statusCode !== 200) {
      let errText = "";
      res.on("data", (c) => { errText += c; });
      res.on("end", () => sendReply({ busy: false, status: "Error", text: errText.slice(0, 220) || `HTTP ${res.statusCode}` }));
      return;
    }
    res.setEncoding("utf8");
    res.on("data", (chunk) => {
      sseBuf += chunk;
      let idx;
      while ((idx = sseBuf.indexOf("\n\n")) !== -1) {
        const raw = sseBuf.slice(0, idx);
        sseBuf = sseBuf.slice(idx + 2);
        let ev = "message";
        const dataLines = [];
        for (const line of raw.split("\n")) {
          if (line.startsWith("event:")) ev = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) continue;
        let data = null;
        try { data = JSON.parse(dataLines.join("\n")); } catch (_) { continue; }
        if (ev === "user") {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.executeJavaScript("window.Theta && Theta.poll && Theta.poll(true)").catch(() => {});
          }
        } else if (ev === "activity" && data) {
          sendReply({ busy: true, status: cleanPetStatus(data.text || data.label), text: replyBuf });
        } else if (ev === "tool" && data) {
          sendReply({ busy: true, status: cleanPetStatus("", data.name), text: replyBuf });
        } else if (ev === "delta" && data && data.text) {
          replyBuf += data.text;
          sendReply({ busy: true, text: replyBuf });
        } else if (ev === "reset") {
          replyBuf = "";
          sendReply({ busy: true, status: "Thinking", text: "" });
        } else if (ev === "done" && data) {
          finished = true;
          replyBuf = (data.text || replyBuf || "Done.").trim();
          sendReply({ busy: false, text: replyBuf });
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.executeJavaScript("window.Theta && Theta.poll && Theta.poll(true)").catch(() => {});
          }
        } else if (ev === "error" && data) {
          finished = true;
          sendReply({ busy: false, status: "Error", text: data.error || "Theta hit an error." });
        }
      }
    });
    res.on("end", () => {
      companionChatReq = null;
      if (!finished) sendReply({ busy: false, text: replyBuf || "Done." });
    });
  });
  req.on("error", (err) => {
    companionChatReq = null;
    sendReply({ busy: false, status: "Error", text: String(err.message || err) });
  });
  companionChatReq = req;
  req.write(body);
  req.end();
});
ipcMain.on("companion:dismiss", () => {
  const req = http.request({ hostname: "127.0.0.1", port: serverPort, path: "/api/desktop/companion/dismiss", method: "POST", headers: companionAuthHeaders() });
  req.on("error", () => {});
  req.end();
});
ipcMain.handle("companion:status", () => companionEnabled);
ipcMain.handle("companion:toggle", () => {
  companionEnabled = !companionEnabled;
  if (companionEnabled) {
    createCompanionWindow();
    lastCompanionSeq = -1;
    startCompanionPolling();
  } else if (companionWindow && !companionWindow.isDestroyed()) {
    companionWindow.close();
  }
  return companionEnabled;
});

ipcMain.on("quickask:close", () => {
  if (quickAskWindow && !quickAskWindow.isDestroyed()) quickAskWindow.hide();
});
ipcMain.on("quickask:submit", (_event, text) => {
  if (quickAskWindow && !quickAskWindow.isDestroyed()) quickAskWindow.hide();
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow(serverPort);
  mainWindow.show();
  mainWindow.focus();
  const payload = JSON.stringify(String(text || ""));
  mainWindow.webContents.executeJavaScript(`(() => {
    const inp = document.querySelector('#composer textarea, #msg, textarea[name="msg"]');
    const form = document.querySelector('#composer, form.composer');
    if (inp) {
      inp.value = ${payload};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      const btn = document.querySelector('#send, #composer button[type="submit"]');
      if (btn) btn.click();
      else if (form) form.requestSubmit();
    }
  })()`).catch(() => {});
});

ipcMain.on("win:minimize", () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize(); });
ipcMain.on("win:maximize", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on("win:close", () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); });
ipcMain.handle("win:isMaximized", () => Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized()));
ipcMain.on("app:openSettings", () => openSettingsWindow());
ipcMain.handle("app:restartBackend", async () => {
  const port = await startBackend(true);
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(`http://127.0.0.1:${port}`);
  return { ok: true, port };
});

ipcMain.handle("settings:load", () => {
  ensureDirs();
  const parsed = parseEnvFile(ENV_PATH);
  const values = {};
  for (const key of MANAGED_KEYS) {
    values[key] = parsed[key] || "";
  }
  return { envPath: ENV_PATH, values };
});

ipcMain.handle("settings:save", async (_event, values) => {
  try {
    const clean = {};
    for (const key of MANAGED_KEYS) {
      clean[key] = typeof values[key] === "string" ? values[key].trim() : "";
    }
    saveEnvValues(clean);
    const port = await startBackend(true);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.on("did-finish-load", () => {
    // Keep the Pet companion in sync whenever the main app reloads (Ctrl+R)
    if (companionWindow && !companionWindow.isDestroyed() && !companionWindow.webContents.isLoading()) {
      companionWindow.webContents.reloadIgnoringCache();
    }
  });
  mainWindow.loadURL(`http://127.0.0.1:${port}`);
    }
    return { ok: true, port };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
});

ipcMain.handle("settings:openEnvFile", () => {
  ensureDirs();
  shell.openPath(ENV_PATH);
});

ipcMain.handle("settings:openDataDir", () => {
  ensureDirs();
  shell.openPath(DEFAULT_DATA_DIR);
});

// Single-instance lock so clicking the app icon focuses the existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (Array.isArray(argv) && argv.includes("--quickask")) {
      const fi = argv.indexOf("--quickask-file");
      const fileArg = fi >= 0 && argv[fi + 1] ? `Regarding ${argv[fi + 1]}: ` : "";
      toggleQuickAsk(fileArg);
      return;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else {
      createMainWindow(serverPort);
    }
  });

  app.whenReady().then(async () => {
    app.setName("Theta");
    if (typeof app.setDesktopName === "function") app.setDesktopName("theta-protos.desktop");
    buildMenu();
    try {
      const port = await startBackend();
      createMainWindow(port);
      createTray();
      createQuickAskWindow();
      if (process.argv.includes("--quickask")) {
        const fi = process.argv.indexOf("--quickask-file");
        const fileArg = fi >= 0 && process.argv[fi + 1] ? `Regarding ${process.argv[fi + 1]}: ` : "";
        setTimeout(() => toggleQuickAsk(fileArg), 250);
      }
      if (companionEnabled) {
        createCompanionWindow();
        startCompanionPolling();
      }
      if (!hasAnyProvider(loadMergedEnv())) {
        openSettingsWindow();
      }
    } catch (err) {
      dialog.showErrorBox(
        "Theta failed to start",
        `${err.message}\n\nCheck the server log at:\n${SERVER_LOG_PATH}`
      );
      app.quit();
    }
  });

  app.on("before-quit", async (event) => {
    isQuitting = true;
    cleanupOverlays();
    if (!usingSystemdService && serverProc && !serverProc.killed) {
      event.preventDefault();
      await stopBackend();
      app.exit(0);
    }
  });

  app.on("window-all-closed", () => {
    app.quit();
  });
}
