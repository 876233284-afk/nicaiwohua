@echo off
chcp 65001 >nul
title 推送项目到 GitHub
color 0A

echo ==========================================
echo    🎨 你猜我画 - 一键推送到 GitHub
echo ==========================================
echo.

:: 检查 git
git --version >nul 2>&1
if errorlevel 1 (
    echo ❌ 错误：电脑没有安装 Git
    echo 请访问 https://git-scm.com/download/win 下载安装
    echo 安装时全部默认下一步即可
    pause
    exit /b
)

:: 配置 git 身份（如果还没配置）
git config user.name >nul 2>&1
if errorlevel 1 (
    git config user.name "DrawGuess User"
    git config user.email "user@drawguess.game"
)

:: 确保在正确的目录
cd /d "%~dp0"

:: 初始化 git（如果还没初始化）
if not exist ".git" (
    echo 📦 正在初始化 Git 仓库...
    git init
    git add .
    git commit -m "Initial commit"
) else (
    echo 📦 Git 仓库已存在，添加最新修改...
    git add .
    git commit -m "Update" >nul 2>&1
)

echo.
echo ------------------------------------------
set /p USERNAME="👉 请输入你的 GitHub 用户名："
set /p REPO="👉 请输入仓库名称（如 draw-guess-online）："
echo ------------------------------------------
echo.

:: 添加远程仓库
echo 🔗 正在连接 GitHub 仓库...
git remote remove origin >nul 2>&1
git remote add origin https://github.com/%USERNAME%/%REPO%.git

:: 推送
echo 🚀 正在推送代码到 GitHub...
git branch -M main
git push -u origin main

if errorlevel 1 (
    echo.
    echo ❌ 推送失败，可能原因：
    echo    1. 仓库不存在（请先在 GitHub 网页创建仓库）
    echo    2. 用户名或仓库名输错了
    echo    3. 需要登录验证（按提示输入用户名和密码/PAT）
    echo.
    echo 💡 解决方法：
    echo    1. 打开 https://github.com/new 创建仓库，名称填：%REPO%
    echo    2. 创建时勾选 "Add a README file"
    echo    3. 然后重新运行这个脚本
    echo.
    pause
    exit /b
)

echo.
echo ✅ 推送成功！
echo 🌐 仓库地址：https://github.com/%USERNAME%/%REPO%
echo.
echo 接下来请到 Render 部署（详见部署教程.html）
echo.
pause
