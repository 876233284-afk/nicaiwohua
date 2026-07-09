@echo off
title Push to GitHub
color 0A

echo ==========================================
echo    Draw Guess - Push to GitHub
echo ==========================================
echo.

git --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Git not found
    echo Download from: https://git-scm.com/download/win
    pause
    exit /b
)

git config user.name >nul 2>&1
if errorlevel 1 (
    git config user.name "DrawGuess"
    git config user.email "user@drawguess.game"
)

cd /d "%~dp0"

if not exist ".git" (
    echo Initializing git repo...
    git init
    git add .
    git commit -m "Initial commit"
) else (
    echo Git repo exists, adding changes...
    git add .
    git commit -m "Update" >nul 2>&1
)

echo.
echo ------------------------------------------
set /p USERNAME="Enter your GitHub username: "
set /p REPO="Enter repository name (e.g. draw-guess-online): "
echo ------------------------------------------
echo.

echo Connecting to GitHub...
git remote remove origin >nul 2>&1
git remote add origin https://github.com/%USERNAME%/%REPO%.git

echo Pushing code to GitHub...
git branch -M main
git push -u origin main

if errorlevel 1 (
    echo.
    echo FAILED. Possible reasons:
    echo    1. Repository does not exist
    echo    2. Wrong username or repo name
    echo    3. Need login (enter PAT as password)
    echo.
    echo Fix: Create repo at https://github.com/new
    echo Name: %REPO%, check "Add a README file"
    echo Then run this script again.
    echo.
    pause
    exit /b
)

echo.
echo SUCCESS!
echo Repo: https://github.com/%USERNAME%/%REPO%
echo.
echo Next: Deploy on Render (see deploy-guide.html)
echo.
pause
