# Build a zip-ready portable folder: dist/AgentTools-portable/
# Layout after first run:
#   AgentTools-portable/agenttools.exe
#   AgentTools-portable/data/      (library)
#   AgentTools-portable/config/   (machine profile)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "Building frontend + release binary..."
npm run build
npm run tauri -- build -- --no-default-features

$exe = Join-Path $root "src-tauri\target\release\agenttools.exe"
if (-not (Test-Path $exe)) {
    $exe = Join-Path $root "target\release\agenttools.exe"
}
if (-not (Test-Path $exe)) {
    throw "Release exe not found. Expected src-tauri/target/release/agenttools.exe"
}

$out = Join-Path $root "dist\AgentTools-portable"
if (Test-Path $out) {
    Remove-Item -Recurse -Force $out
}
New-Item -ItemType Directory -Path $out | Out-Null
Copy-Item $exe (Join-Path $out "agenttools.exe")

$readme = @"
AgentTools 便携版
================

1. 解压本文件夹到任意位置（U 盘、网盘同步盘、本机目录均可）。
2. 双击 agenttools.exe 运行，无需安装。
3. 首次运行会在本文件夹内生成：
   - data\    技能库与 MCP 正文（可 Git/WebDAV 同步）
   - config\  本机档案（Agent/MCP 登记、快捷键等，不同步）

要求：Windows 10/11，已具备 Microsoft Edge WebView2 运行时。
"@
Set-Content -Path (Join-Path $out "使用说明.txt") -Value $readme -Encoding UTF8

Write-Host "Portable package ready: $out"
