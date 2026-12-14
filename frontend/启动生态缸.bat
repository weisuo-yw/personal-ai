@echo off
chcp 65001 >nul
title Terrarium Studio
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch-terrarium.ps1" %*
if errorlevel 1 pause
