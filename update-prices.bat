@echo off
cd /d "%~dp0"
if not exist node_modules\axios call npm install --no-save axios puppeteer-core
node collector\run.js || exit /b 1
git add docs/prices.json
git diff --cached --quiet -- docs/prices.json && exit /b 0
git commit -m "data: update prices [skip render]" -- docs/prices.json
git push origin main
