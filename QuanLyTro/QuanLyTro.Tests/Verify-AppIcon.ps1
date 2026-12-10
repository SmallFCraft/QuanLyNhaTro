param([string]$Configuration = 'Debug')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path $PSScriptRoot -Parent
$iconPath = Join-Path $root 'Assets/logo.ico'
if (!(Test-Path $iconPath)) { throw 'Missing application icon.' }
$expected = [System.Drawing.Icon]::ExtractAssociatedIcon($iconPath)
try {
    foreach ($app in 'Client', 'Server') {
        $exe = Join-Path $root "QuanLyTro.$app/bin/$Configuration/net8.0-windows/QuanLyTro.$app.exe"
        $actual = [System.Drawing.Icon]::ExtractAssociatedIcon($exe)
        if ($null -eq $actual) { throw "$app executable has no icon." }
        $want = $expected.ToBitmap()
        $got = $actual.ToBitmap()
        try {
            if ($want.Size -ne $got.Size) { throw "$app icon size differs." }
            for ($y = 0; $y -lt $want.Height; $y++) {
                for ($x = 0; $x -lt $want.Width; $x++) {
                    if ($want.GetPixel($x, $y).ToArgb() -ne $got.GetPixel($x, $y).ToArgb()) {
                        throw "$app executable does not contain the application logo."
                    }
                }
            }
            Write-Output "$app executable icon: PASS"
        } finally { $want.Dispose(); $got.Dispose(); $actual.Dispose() }
    }
} finally { $expected.Dispose() }
