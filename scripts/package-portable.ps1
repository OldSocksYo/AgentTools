# Build a zip-ready portable folder: dist/AgentTools-portable/
# After first run (and with Jianguoyun):
#
#   AgentTools-portable/
#     agenttools.exe
#     data/                 ← library, synced with this folder

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "Building frontend + release binary..."
npm run tauri -- build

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

把整个文件夹放进坚果云（或任意目录），双击 agenttools.exe 即可，无需安装。
程序内同步可选「不同步」，靠坚果云同步本文件夹。

  AgentTools-portable/
    agenttools.exe
    data/                 ← 首次运行自动创建（库；随本文件夹同步）

本机档案在 %APPDATA%\AgentTools\（各电脑自己的 Agent/MCP 路径），不要放进网盘。
换电脑后：等 data 同步完再打开。槽位目录已经存在的 Agent 会自动登记一次；其余在主界面点登记。本机库路径若指着别处，主界面会请你选择，不会自动改，也不会搬动文件。

要求：Windows 10/11 + WebView2 运行时（Win11 一般自带）。
"@
Set-Content -Path (Join-Path $out "使用说明.txt") -Value $readme -Encoding UTF8

Write-Host "Portable package ready: $out"
