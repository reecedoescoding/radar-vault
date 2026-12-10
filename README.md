# Radar Vault

A single web page (`index.html`) that shows the AI radar entries and daily briefings. There is nothing to install or build.

## View it on your machine

**Quickest way:** double-click `index.html`. It opens in your browser.

**Or run it as a local website** (needs Python 3, which is on most Macs and Linux machines):

1. Open a terminal.
2. Download the code: `git clone https://github.com/reecedoescoding/radar-vault`
3. Go into the folder: `cd radar-vault`
4. Start a server: `python3 -m http.server 8000`
5. Open <http://localhost:8000> in your browser.
6. Press `Ctrl+C` in the terminal to stop the server.

If port 8000 is busy, use another number, for example `8080`, in steps 4 and 5.

## Optional: run the UI checks

You need Node.js and Playwright (`npm install playwright`, then `npx playwright install chromium`). Then run `node ui-check.js`.
