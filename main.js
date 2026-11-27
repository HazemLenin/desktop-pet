const { app, BrowserWindow, screen, Tray, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const H = 140; // 144px sprite frame minus the empty rows below the feet (see index.html)
const CHARACTERS = [
  { id: 'jailan', label: 'Jailan' },
  { id: 'alaa', label: 'Alaa' },
];
const CHOICES = [...CHARACTERS.map(c => ({ ids: [c.id], label: c.label })), { ids: CHARACTERS.map(c => c.id), label: 'Both' }];

// Set per friend by tools/package.js; absent when running from source.
let friend = null;
try { friend = require('./friend.json'); } catch {}
const defaults = friend ? [friend.id] : CHARACTERS.map(c => c.id);

const settingsFile = path.join(app.getPath('userData'), 'settings.json');
let settings = { characters: defaults };
try { settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) }; } catch {} // first run: defaults
// Drop ids that no longer exist (e.g. old 'pet1'/'pet2'); fall back to everyone.
settings.characters = settings.characters.filter(id => CHARACTERS.some(c => c.id === id));
if (!settings.characters.length || friend) settings.characters = defaults; // friend builds are locked to their own character

let win, tray;

function setCharacters(ids) {
  settings.characters = ids;
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
  win.webContents.send('characters', ids);
  buildTrayMenu();
}

function buildTrayMenu() {
  const current = settings.characters.join();
  tray.setContextMenu(Menu.buildFromTemplate([
    ...friend ? [] : [{ label: 'Character', submenu: CHOICES.map(c => ({
      label: c.label, type: 'radio', checked: c.ids.join() === current, click: () => setCharacters(c.ids),
    })) },
    { type: 'separator' }],
    { label: 'Quit', click: () => app.quit() },
  ]));
}

app.whenReady().then(() => {
  // workArea excludes the taskbar, so its bottom edge is the top of the taskbar.
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    x, y: y + height - H, width, height: H,
    transparent: true, frame: false, resizable: false, hasShadow: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.setAlwaysOnTop(true, 'screen-saver'); // stay above the taskbar's z-order
  win.setIgnoreMouseEvents(true); // window spans the screen width; let clicks reach what's behind
  win.loadFile('index.html');

  ipcMain.handle('get-characters', () => settings.characters);

  // No taskbar entry, so settings and quit live in the tray.
  tray = new Tray(path.join(__dirname, 'assets/tray.png'));
  tray.setToolTip(friend ? friend.name : 'Desktop Pet');
  buildTrayMenu();
});
