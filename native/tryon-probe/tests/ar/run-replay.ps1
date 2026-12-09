param(
    [Parameter(Mandatory)] [string] $FramesDir,
    [Parameter(Mandatory)] [string] $AppBuildDir,
    [Parameter(Mandatory)] [string] $SigningKey,
    [Parameter(Mandatory)] [string] $OutputDir,
    [Parameter(Mandatory)] [string] $Serial,
    [string] $AndroidPlayer = 'C:/Program Files/Unity/Hub/Editor/2022.3.62f3c1/Editor/Data/PlaybackEngines/AndroidPlayer',
    [string] $Adb = 'D:/MuMuPlayer/nx_main/adb.exe',
    [ValidateSet('motion', 'raise')] [string] $Scenario = 'motion',
    [ValidateSet('cn.daleme.tryonprobe', 'cn.daleme.tryonprobe.arpreview')]
    [string] $TargetPackage = 'cn.daleme.tryonprobe.arpreview'
)

$ErrorActionPreference = 'Stop'
$work = (New-Item -Path $OutputDir -ItemType Directory -Force).FullName
$build = (Resolve-Path -LiteralPath $AppBuildDir).Path
$signer = (Resolve-Path -LiteralPath $SigningKey).Path
$tools = Join-Path $AndroidPlayer 'SDK/build-tools/34.0.0'
$platform = Join-Path $AndroidPlayer 'SDK/platforms/android-35/android.jar'
$env:JAVA_HOME = Join-Path $AndroidPlayer 'OpenJDK'
$java = Join-Path $env:JAVA_HOME 'bin'

function Invoke-Checked([string] $Command, [string[]] $Arguments) {
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE" }
}

$assets = (New-Item -Path (Join-Path $work 'replay-assets') -ItemType Directory -Force).FullName
$classes = (New-Item -Path (Join-Path $work 'classes') -ItemType Directory -Force).FullName
$dex = (New-Item -Path (Join-Path $work 'dex') -ItemType Directory -Force).FullName
Get-ChildItem -LiteralPath $FramesDir -Filter 'frame*.jpg' -File | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $assets }

$manifest = Join-Path $work 'AndroidManifest.xml'
(@'
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="cn.daleme.tryonprobe.archeck">
  <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="34" />
  <application android:testOnly="true" />
  <instrumentation android:name="cn.daleme.tryonprobe.ArReplayCheck" android:targetPackage="TARGET_PACKAGE" />
</manifest>
'@).Replace('TARGET_PACKAGE', $TargetPackage) | Set-Content -LiteralPath $manifest -Encoding utf8

$unsigned = Join-Path $work 'replay-temp.apk'
$aligned = Join-Path $work 'replay-aligned.apk'
$apk = Join-Path $work 'replay-test.apk'
$cp = @($platform, (Join-Path $build 'classes')) -join [IO.Path]::PathSeparator
Invoke-Checked (Join-Path $tools 'aapt2.exe') @('link', '-I', $platform, '--manifest', $manifest, '-A', $assets, '-o', $unsigned)
Invoke-Checked (Join-Path $java 'javac.exe') @('-encoding', 'UTF-8', '--release', '8', '-classpath', $cp, '-d', $classes, (Join-Path $PSScriptRoot 'ArReplayCheck.java'))
$files = @(Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class' | ForEach-Object FullName)
Invoke-Checked (Join-Path $tools 'd8.bat') (@('--lib', $platform, '--min-api', '26', '--output', $dex) + $files)
Invoke-Checked (Join-Path $java 'jar.exe') @('uf', $unsigned, '-C', $dex, 'classes.dex')
Invoke-Checked (Join-Path $tools 'zipalign.exe') @('-f', '4', $unsigned, $aligned)
Invoke-Checked (Join-Path $tools 'apksigner.bat') @('sign', '--ks', $signer, '--ks-pass', 'pass:android', '--key-pass', 'pass:android', '--out', $apk, $aligned)
Invoke-Checked $Adb @('-s', $Serial, 'install', '--no-incremental', '-r', '-t', $apk)
$report = & $Adb -s $Serial shell am instrument -r -w -e scenario $Scenario 'cn.daleme.tryonprobe.archeck/cn.daleme.tryonprobe.ArReplayCheck'
$report | Set-Content -LiteralPath (Join-Path $work 'report.txt') -Encoding utf8
$report
if ($LASTEXITCODE -ne 0 -or !($report -match '^\s*INSTRUMENTATION_CODE:\s*-1\s*$')) { throw 'Android AR replay failed.' }
$replayFolder = if ($Scenario -eq 'raise') { 'ar-replay-raise' } else { 'ar-replay' }
Invoke-Checked $Adb @('-s', $Serial, 'pull', "/sdcard/Android/data/$TargetPackage/files/$replayFolder", $work)
