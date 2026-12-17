@echo off
title DJ NEXO - Consola Profesional Radio Nexo
set ELECTRON_RUN_AS_NODE=
cd /d "%~dp0ronindj"
start "" ".\node_modules\electron\dist\electron.exe" .
exit
