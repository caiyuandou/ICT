param(
    [string] $EvidenceDir,
    [string] $ItemDir,
    [Parameter(Mandatory)] [string] $OutputDir,
    [string] $SigningKey,
    [string] $AndroidPlayer = 'C:/Program Files/Unity/Hub/Editor/2022.3.62f3c1/Editor/Data/PlaybackEngines/AndroidPlayer',
    [string] $ReplayAssetsDir,
    [switch] $ArPreview
)

$ErrorActionPreference = 'Stop'
$project = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $project '../..')).Path
$hasReplayInputs = [bool]$EvidenceDir -and [bool]$ItemDir
if (([bool]$EvidenceDir -ne [bool]$ItemDir) -or ($ReplayAssetsDir -and $hasReplayInputs)) {
    throw 'Supply both EvidenceDir and ItemDir, or supply ReplayAssetsDir.'
}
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
$dependencyCache = (New-Item -Path (Join-Path $repo 'build/outfit-camera-ar/deps') -ItemType Directory -Force).FullName
$liteBase = 'https://dl.google.com/dl/android/maven2/com/google/ai/edge/litert'
$arDependencies = @(
    @{ Name = 'litert.aar'; Uri = "$liteBase/litert/1.4.2/litert-1.4.2.aar"; Sha256 = '9B02CDF9DB0A698B341B59E75C54AB8221D6304577CC43830D01024CAF1FCA74' }
    @{ Name = 'litert-api.aar'; Uri = "$liteBase/litert-api/1.4.2/litert-api-1.4.2.aar"; Sha256 = '66C2BA8086BD5CBF89BEC2BD81C3DE6C1A852312829CD55BC30C9DD26FFA357C' }
    @{ Name = 'movenet.tflite'; Uri = 'https://tfhub.dev/google/lite-model/movenet/singlepose/lightning/tflite/float16/4?lite-format=tflite'; Sha256 = '0FAC2226112D0371903CA86E3853CEC24EF603A0B2F96F589B180F0EBDD135AB' }
)
foreach ($dependency in $arDependencies) {
    $cached = Join-Path $dependencyCache $dependency.Name
    if (!(Test-Path -LiteralPath $cached)) {
        Invoke-WebRequest -UseBasicParsing -Uri $dependency.Uri -OutFile "$cached.download" -TimeoutSec 90
        if ((Get-FileHash -LiteralPath "$cached.download" -Algorithm SHA256).Hash -ne $dependency.Sha256) {
            throw "Unexpected checksum for $($dependency.Name)."
        }
        Move-Item -LiteralPath "$cached.download" -Destination $cached
    }
    if ((Get-FileHash -LiteralPath $cached -Algorithm SHA256).Hash -ne $dependency.Sha256) {
        throw "Unexpected checksum for $($dependency.Name)."
    }
}
Copy-Item -LiteralPath (Join-Path $dependencyCache 'movenet.tflite') -Destination (Join-Path $assets 'ar-movenet.tflite')
Copy-Item -LiteralPath (Join-Path $project 'ar/jacket-486816-38.png') -Destination (Join-Path $assets 'ar-jacket-486816-38.png')
Add-Type -AssemblyName System.IO.Compression.FileSystem
$runtime = (New-Item -Path (Join-Path $work 'litert') -ItemType Directory).FullName
$api = (New-Item -Path (Join-Path $work 'litert-api') -ItemType Directory).FullName
[IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $dependencyCache 'litert.aar'), $runtime)
[IO.Compression.ZipFile]::ExtractToDirectory((Join-Path $dependencyCache 'litert-api.aar'), $api)
$runtimeJars = @((Join-Path $runtime 'classes.jar'), (Join-Path $api 'classes.jar'))
Copy-Item -LiteralPath (Join-Path $runtime 'LICENSE') -Destination (Join-Path $assets 'ar-LICENSE-LiteRT')
$nativeRoot = (New-Item -Path (Join-Path $work 'native') -ItemType Directory).FullName
Copy-Item -LiteralPath (Join-Path $runtime 'jni') -Destination (Join-Path $nativeRoot 'lib') -Recurse
Get-ChildItem -LiteralPath (Join-Path $repo 'public/seed/models') -Filter '*.jpg' -File |
    ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $assets ('model-' + $_.Name)) }
Copy-Item -LiteralPath (Join-Path $repo 'public/seed/studio/beige-coat-look.jpg') -Destination (Join-Path $assets 'home-coat-look.jpg')
Copy-Item -LiteralPath (Join-Path $project 'local.html') -Destination $assets
# Keep offline resources at the asset root for older Android WebViews.
foreach ($assetFile in 'cover.js', 'trench.webp', 'denim.webp', 'knit.webp') {
    Copy-Item -LiteralPath (Join-Path $repo "public/editorial/$assetFile") -Destination $assets
}
Copy-Item -LiteralPath (Join-Path $repo 'public/atelier.css') -Destination $assets
Copy-Item -LiteralPath (Join-Path $repo 'public/pitch/case.html') -Destination $assets
foreach ($photo in 'dual-black.png', 'dual-brown.png') {
    Copy-Item -LiteralPath (Join-Path $repo "public/pitch/img/$photo") -Destination $assets
}
if ($ReplayAssetsDir -or $hasReplayInputs) {
    Copy-Item -LiteralPath (Join-Path $project 'replay.html') -Destination $assets
}

if ($ReplayAssetsDir) {
    foreach ($name in 'black-item.jpg', 'brown-item.jpg', 'black-result.jpg', 'brown-result.jpg') {
        Copy-Item -LiteralPath (Join-Path $ReplayAssetsDir $name) -Destination $assets
    }
} elseif ($hasReplayInputs) {
    $evidence = (Resolve-Path -LiteralPath $EvidenceDir).Path
    $items = (Resolve-Path -LiteralPath $ItemDir).Path
    $imageScript = @'
import sharp from 'sharp';
import { join } from 'node:path';
const [evidence, items, output] = process.argv.slice(1);
for (const color of ['black', 'brown']) {
  await sharp(join(items, `${color}.png`)).resize({ width: 420 }).jpeg({ quality: 88 }).toFile(join(output, `${color}-item.jpg`));
  await sharp(join(evidence, `${color}-generated.jpg`)).resize({ width: 665 }).jpeg({ quality: 90 }).toFile(join(output, `${color}-result.jpg`));
}
'@
    Push-Location $repo
    try {
        Invoke-BuildTool 'node' @('--input-type=module', '-e', $imageScript, $evidence, $items, $assets)
    } finally { Pop-Location }
}

$unsigned = Join-Path $work 'universal-unsigned.apk'
$aligned = Join-Path $work 'universal-aligned.apk'
$apk = Join-Path $destination $(if ($ArPreview) { 'Daleme-AR-486816.apk' } else { 'Daleme-TryOn-Android-Test.apk' })
$compiledResources = Join-Path $work 'compiled-resources.zip'
$manifest = Join-Path $project 'AndroidManifest.xml'
$manifestOptions = @()
if ($ArPreview) {
    $previewManifest = Join-Path $work 'AndroidManifest.xml'
    (Get-Content -Encoding UTF8 -Raw -LiteralPath $manifest).Replace('android:label="搭了么"', 'android:label="搭了么 AR"') |
        Set-Content -Encoding UTF8 -LiteralPath $previewManifest
    $manifest = $previewManifest
    $manifestOptions = @('--rename-manifest-package', 'cn.daleme.tryonprobe.arpreview')
}
Invoke-BuildTool (Join-Path $tools 'aapt2.exe') @('compile', '--dir', (Join-Path $project 'res'), '-o', $compiledResources)
Invoke-BuildTool (Join-Path $tools 'aapt2.exe') (@('link', '-I', $platform, '--manifest', $manifest,
    '--java', $generated, '-A', $assets, '-o', $unsigned) + $manifestOptions + @($compiledResources))

$sources = @(Get-ChildItem -Path (Join-Path $project 'src'),$generated -Recurse -Filter '*.java' | ForEach-Object FullName)
$compileClassPath = (@($platform) + $runtimeJars) -join [IO.Path]::PathSeparator
Invoke-BuildTool (Join-Path $javaBin 'javac.exe') (@('-encoding', 'UTF-8', '--release', '8', '-classpath', $compileClassPath, '-d', $classes) + $sources)
$classFiles = @(Get-ChildItem -LiteralPath $classes -Recurse -Filter '*.class' | ForEach-Object FullName)
Invoke-BuildTool (Join-Path $tools 'd8.bat') (@('--lib', $platform, '--min-api', '26', '--output', $dex) + $classFiles + $runtimeJars)
Invoke-BuildTool (Join-Path $javaBin 'jar.exe') @('uf', $unsigned, '-C', $dex, 'classes.dex')
Invoke-BuildTool (Join-Path $javaBin 'jar.exe') @('uf', $unsigned, '-C', $nativeRoot, 'lib')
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
