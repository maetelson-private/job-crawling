@echo off
rem Double-click: starts the app server and opens its window (same as the desktop icon).
cd /d "%~dp0"
start "" pythonw app.pyw
