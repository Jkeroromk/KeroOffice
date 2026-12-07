@echo off
rem Kero Engine: the animals of Kero Office on your own Claude. Config: %USERPROFILE%\.kero\engine.json
title Kero Engine
cd /d "%~dp0"
node kero-engine.mjs
pause