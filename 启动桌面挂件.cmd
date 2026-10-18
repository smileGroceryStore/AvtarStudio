@echo off
cd /d "%~dp0"
if exist "%~dp0release\AvatarStudio\AvatarStudio.exe" (
  start "" "%~dp0release\AvatarStudio\AvatarStudio.exe" --widget
) else (
  uv run --extra desktop python desktop.py --widget
)
