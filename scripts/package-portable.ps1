# Build a zip-ready portable folder: dist/AgentTools-portable/
# Suggested layout after you place it next to a synced data folder:
#
#   <Jianguoyun>/MyBox/
#     AgentTools-portable/    ← this folder (exe)
#     data/                   ← created on first run (sibling of the package)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

Write-Host "Building frontend + release binary..."
npm run build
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

推荐（坚果云等网盘，程序内同步选「不同步」）：

  坚果云/某文件夹/
    AgentTools-portable/     ← 本文件夹（可同步）
      agenttools.exe
    data/                    ← 首次运行自动创建在程序包同级（请同步这个）

本机档案在 %APPDATA%\AgentTools\（各电脑自己的 Agent/MCP 路径），不要放进网盘。

1. 把本文件夹放到坚果云目录（或任意位置）。
2. 双击 agenttools.exe，无需安装。
3. 要求：Windows 10/11 + WebView2 运行时（Win11 一般自带）。
"@
Set-Content -Path (Join-Path $out "使用说明.txt") -Value $readme -Encoding UTF8

Write-Host "Portable package ready: $out"
Write-Host "Place this folder beside a synced 'data' parent, e.g. Jianguoyun/MyBox/AgentTools-portable/"
