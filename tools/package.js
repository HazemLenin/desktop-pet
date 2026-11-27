// Builds one Windows .msi per friend, named for them and showing their own character by default.
// Usage: npm run package   -> dist/<Name>.msi
const fs = require('fs'), path = require('path');
const { build, Platform } = require('electron-builder');

const FRIENDS = [
  { id: 'jailan', name: "Jailan's Corner" },
  { id: 'alaa', name: "Alaa's Corner" },
];
const root = path.join(__dirname, '..'), friendFile = path.join(root, 'friend.json');

(async () => {
  try {
    for (const f of FRIENDS) {
      fs.writeFileSync(friendFile, JSON.stringify(f));
      await build({
        targets: Platform.WINDOWS.createTarget('msi'),
        config: {
          appId: `com.desktoppet.${f.id}`,
          productName: f.name,
          artifactName: `${f.name.replace(/'/g, '')}.msi`,
          directories: { output: 'dist' },
          files: ['main.js', 'preload.js', 'index.html', 'friend.json', 'assets/**/*'],
          win: { icon: 'assets/logo.png' },
          msi: { oneClick: true, createDesktopShortcut: true, runAfterFinish: true },
        },
      });
    }
  } finally {
    fs.rmSync(friendFile, { force: true }); // keep `npm start` showing everyone
  }
})().catch(e => { console.error(e); process.exit(1); });
