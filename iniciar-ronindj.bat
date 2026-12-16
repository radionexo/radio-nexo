@echo off
title RoninDJ - Consola Profesional Radio Nexo
cd /d "%~dp0ronindj"
start "" ".\node_modules\.bin\electron.cmd" .
exit
