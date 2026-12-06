param(
    [Parameter(Mandatory)] [string] $EvidenceDir,
    [Parameter(Mandatory)] [string] $ItemDir,
    [Parameter(Mandatory)] [string] $OutputDir,
    [string] $SigningKey,
    [string] $AndroidPlayer = 'C:/Program Files/Unity/Hub/Editor/2022.3.62f3c1/Editor/Data/PlaybackEngines/AndroidPlayer'
)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $project '../..')).Path
$evidence = (Resolve-Path -LiteralPath $EvidenceDir).Path
$items = (Resolve-Path -LiteralPath $ItemDir).Path
$destination = (New-Item -Path $OutputDir -ItemType Directory -Force).FullName
$work = (New-Item -Path (Join-Path $destination ('build-' + [Guid]::NewGuid().ToString('N'))) -ItemType Directory).FullName
$tools = Join-Path $AndroidPlayer 'SDK/build-tools/34.0.0'
$platform = Join-Path $AndroidPlayer 'SDK/platforms/android-35/android.jar'
$env:JAVA_HOME = Join-Path $AndroidPlayer 'OpenJDK'
$javaBin = Join-Path $env:JAVA_HOME 'bin'

function Invoke-BuildTool([string] $Tool, [string[]] $Arguments) {
    & $Tool @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$(Split-Path -Leaf $Tool) ended with exit code $LASTEXITCODE" }
}

$assets = (New-Item -Path (Join-Path $work 'assets') -ItemType Directory).FullName
$generated = (New-Item -Path (Join-Path $work 'generated') -ItemType Directory).FullName
$classes = (New-Item -Path (Join-Path $work 'classes') -ItemType Directory).FullName
$dex = (New-Item -Path (Join-Path $work 'dex') -ItemType Directory).FullName
Copy-Item -LiteralPath (Join-Path $project 'replay.html') -Destination $assets

Push-Location $repo
try {
    $imageScript = @'
import sharp from 'sharp';
import { join } from 'node:path';
const [evidence, items, output] = process.argv.slice(1);
for (const color of ['black', 'brown']) {
  await sharp(join(items, `${color}.png`)).resize({ width: 420 }).jpeg({ quality: 88 }).toFile(join(output, `${color}-item.jpg`));
  await sharp(join(evidence, `${color}-generated.jpg`)).resize({ width: 665 }).jpeg({ quality: 90 }).toFile(join(output, `${color}-result.jpg`));
}
'@
    Invoke-BuildTool 'node' @('--input-type=module', '-e', $imageScript, $evidence, $items, $assets)
} finally { Pop-Location }

$unsigned = Join-Path $work 'universal-unsigned.apk'
$aligned = Join-Path $work 'universal-aligned.apk'
$apk = Join-Path $destination 'Daleme-TryOn-Android-Test.apk'
Invoke-BuildTool (Join-Path $tools 'aapt2.exe') @('link', '-I', $platform, '--manifest', (Join-Path $project 'AndroidManifest.xml'),
    '--java', $generated, '-A', $assets, '-o', $unsigned)

$sources = @(Get-ChildItem -Path (Join-Path $project 'src'),$generated -Recurse -Filter '*.java' | ForEach-Object FullName)
Invoke-BuildTool (Join-Path $javaBin 'javac.exe') (@('-encoding', 'UTF-8', '--release', '8', '-classpath', $platform, '-d', $classes) + $sources)
$classFiles = @(Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class' | ForEach-Object FullName)
Invoke-BuildTool (Join-Path $tools 'd8.bat') (@('--lib', $platform, '--min-api', '26', '--output', $dex) + $classFiles)
Invoke-BuildTool (Join-Path $javaBin 'jar.exe') @('uf', $unsigned, '-C', $dex, 'classes.dex')
Invoke-BuildTool (Join-Path $tools 'zipalign.exe') @('-f', '-p', '4', $unsigned, $aligned)

$key = if ($SigningKey) { (Resolve-Path -LiteralPath $SigningKey).Path } else { Join-Path $destination 'tryon-test.keystore' }
if (!(Test-Path -LiteralPath $key)) {
    Invoke-BuildTool (Join-Path $javaBin 'keytool.exe') @('-genkeypair', '-keystore', $key, '-storepass', 'android', '-keypass', 'android',
        '-dname', 'CN=Daleme Android Test', '-alias', 'daleme-test', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000')
}
Invoke-BuildTool (Join-Path $tools 'apksigner.bat') @('sign', '--ks', $key, '--ks-key-alias', 'daleme-test', '--ks-pass', 'pass:android',
    '--key-pass', 'pass:android', '--out', $apk, $aligned)
Invoke-BuildTool (Join-Path $tools 'apksigner.bat') @('verify', '--verbose', $apk)
Invoke-BuildTool (Join-Path $tools 'zipalign.exe') @('-c', '-p', '4', $apk)
Get-Item -LiteralPath $apk | Select-Object FullName,Length
