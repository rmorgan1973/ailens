@echo off
setlocal

if "%~1"=="" (
  echo Usage: %~nx0 ^<16x16 source PNG^>
  exit /b 1
)

set "SRC=%~1"
set "BASENAME=%~n1"
set "OUTDIR=build"

if not exist "%OUTDIR%" md "%OUTDIR%"

rem 1) Generate .ico (all Windows sizes) with point sampling
magick "%SRC%" ^
  -filter point ^
  -define icon:auto-resize=256,128,64,48,32,16 ^
  "%OUTDIR%\%BASENAME%.ico"

rem 2) Generate .icns (all macOS sizes) with point sampling
magick "%SRC%" ^
  -filter point ^
  -background none ^
  -define icns:icon-size=16,32,64,128,256,512 ^
  "%OUTDIR%\%BASENAME%.icns"
  
magick "%SRC%" ^
  -filter point ^
  -resize 184x184 ^
  "%OUTDIR%\%BASENAME%.png"
  
magick "%SRC%" ^
  -filter point ^
  -resize 16x16 ^
  "%OUTDIR%\%BASENAME%_16x16.png"
magick "%SRC%" ^
  -filter point ^
  -resize 24x24 ^
  "%OUTDIR%\%BASENAME%_24x24.png"
magick "%SRC%" ^
  -filter point ^
  -resize 32x32 ^
  "%OUTDIR%\%BASENAME%_32x32.png"
magick "%SRC%" ^
  -filter point ^
  -resize 64x64 ^
  "%OUTDIR%\%BASENAME%_64x64.png"
magick "%SRC%" ^
  -filter point ^
  -resize 96x96 ^
  "%OUTDIR%\%BASENAME%_96x96.png"
magick "%SRC%" ^
  -filter point ^
  -resize 128x128 ^
  "%OUTDIR%\%BASENAME%_128x128.png"

echo.
echo ✅ Icons generated in "%OUTDIR%":
echo    • %BASENAME%.ico
echo    • %BASENAME%.icns
echo.

endlocal
