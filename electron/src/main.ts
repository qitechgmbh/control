import { app, BrowserWindow, session } from "electron";
import registerListeners from "./helpers/ipc/listeners-register";
import { startStartupNetLog } from "./helpers/startup-netlog";
import path from "path";
import {
  installExtension,
  REACT_DEVELOPER_TOOLS,
} from "electron-devtools-installer";

const ARG1 = process.argv[1] ?? "./main.js";
const DIR = path.dirname(ARG1);

// Increase V8 heap limit to 4 GB for the renderer (Chromium) process
app.commandLine.appendSwitch("js-flags", "--max-old-space-size=4096");

// Set consistent app ID for Windows taskbar and GNOME dock integration
app.setAppUserModelId("de.qitech.control-electron");

// Ensure single instance
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.on("second-instance", (event, commandLine, workingDirectory) => {
    // Someone tried to run a second instance, focus our window instead
    const windows = BrowserWindow.getAllWindows();
    if (windows.length > 0) {
      const mainWindow = windows[0];
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow() {
  const preload = path.resolve(DIR, "preload.js");
  console.log("Setting preload.js to", preload);

  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    autoHideMenuBar: true,
    fullscreenable: true,
    webPreferences: {
      devTools: true, // Always enable DevTools in all builds
      contextIsolation: true,
      nodeIntegration: true,
      nodeIntegrationInSubFrames: false,
      preload: preload,
    },
    // Add icon path for better integration
    icon: path.resolve(DIR, "icon.png"),
    // Set window class explicitly for Linux/GNOME integration
    title: "QiTech Control",
  });

  mainWindow.setTitle("QiTech Control");
  mainWindow.setFullScreen(process.env.QITECH_OS === "true");

  registerListeners(mainWindow);

  // --- startup diagnostics: put the renderer's [startup] lines into the journal ---
  const t0 = Date.now();
  const since = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
  mainWindow.webContents.on("did-finish-load", () =>
    console.log(`[startup] ${since()} page loaded`),
  );
  mainWindow.webContents.on("console-message", (details) => {
    if (details.message.startsWith("[startup]")) {
      console.log(`${details.message} (main ${since()})`);
    }
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const index = path.resolve(DIR, "index.html");
    mainWindow.loadFile(index);
  }
}

/**
 * Ignore the system proxy. With GNOME's proxy set to "auto", Chromium first fetches
 * http://wpad/wpad.dat and holds back every request, the backend on localhost included,
 * until that fetch times out (30 s on networks where `wpad` resolves but does not answer).
 */
async function useDirectConnections() {
  try {
    await session.defaultSession.setProxy({ mode: "direct" });
  } catch (error) {
    console.error("Failed to disable the system proxy:", error);
  }
}

async function installExtensions() {
  try {
    const result = await installExtension(REACT_DEVELOPER_TOOLS);
    console.log(`Extensions installed successfully: ${result.name}`);
  } catch (error) {
    console.error("Failed to install extensions:", error);
  }
}

// React DevTools only in development: it hooks into every React commit.
app
  .whenReady()
  .then(startStartupNetLog)
  .then(useDirectConnections)
  .then(createWindow)
  .then(() => {
    if (process.env.VITE_DEV_SERVER_URL) return installExtensions();
  });

//osX only
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
//osX only ends
