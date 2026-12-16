@echo off
setlocal
echo Open chrome://extensions in the Chrome profile you use for Star Cineplex.
echo Enable Developer mode, click Load unpacked and select this folder:
echo %~dp0Chrome-Extension
echo Keep the extension folder in place after installation.
start "" explorer.exe /select,"%~dp0Chrome-Extension"
start "" chrome.exe "chrome://extensions/"
pause
