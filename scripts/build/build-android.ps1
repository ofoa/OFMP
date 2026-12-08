param(
    [string]$Output = 'release/android/OFMP-debug.apk',
    [switch]$Release
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$sdk = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:ANDROID_HOME) {
    $env:ANDROID_HOME
} else { Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
$env:JAVA_HOME = if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'C:/Program Files/Android/Android Studio/jbr' }
$platform = Get-ChildItem (Join-Path $sdk 'platforms') -Directory |
    Sort-Object { [version](($_.Name -replace '^android-', '') + $(if ($_.Name -notmatch '\.') { '.0' })) } -Descending |
    Select-Object -First 1
$buildTools = Get-ChildItem (Join-Path $sdk 'build-tools') -Directory |
    Sort-Object Name -Descending | Select-Object -First 1
$androidJar = Join-Path $platform.FullName 'android.jar'
$tools = $buildTools.FullName
$work = Join-Path ([System.IO.Path]::GetTempPath()) ('ofmp-android-' + [guid]::NewGuid())
$assets = Join-Path $work 'assets'
$classes = Join-Path $work 'classes'
$dex = Join-Path $work 'dex'
New-Item -ItemType Directory -Path $assets,$classes,$dex | Out-Null

function Invoke-Checked($program, [string[]]$arguments) {
    & $program @arguments
    if ($LASTEXITCODE) { throw "$program failed ($LASTEXITCODE)" }
}

$outputPath = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($root, $Output))
$unsigned = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$keyStore = Join-Path $env:USERPROFILE '.android/ofmp-debug.keystore'
try {
    $exclusions = Get-Content (Join-Path $PSScriptRoot 'runtime-exclusions.json') -Raw | ConvertFrom-Json
    Copy-Item -LiteralPath (Join-Path $root 'index.html') -Destination $assets
    New-Item -ItemType Directory -Path (Join-Path $assets 'assets') | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'LICENSE') -Destination (Join-Path $assets 'assets/LICENSE')
    $manifest = Join-Path $root 'android/AndroidManifest.xml'
    if ($Release) {
        $manifest = Join-Path $work 'AndroidManifest.xml'
        $manifestText = (Get-Content (Join-Path $root 'android/AndroidManifest.xml') -Raw).Replace('android:debuggable="true"', 'android:debuggable="false"')
        [IO.File]::WriteAllText($manifest, $manifestText)
        $keyStore = $env:OFMP_ANDROID_RELEASE_KEYSTORE
        $alias = $env:OFMP_ANDROID_RELEASE_ALIAS
        if (!$keyStore -or !(Test-Path -LiteralPath $keyStore -PathType Leaf) -or !$alias -or !$env:OFMP_ANDROID_RELEASE_PASSWORD) {
            throw 'Set OFMP_ANDROID_RELEASE_KEYSTORE, OFMP_ANDROID_RELEASE_ALIAS and OFMP_ANDROID_RELEASE_PASSWORD to sign a release.'
        }
    }
    foreach ($entry in @('assets', 'src')) {
        $directories = @($exclusions.directories | Where-Object { $_.StartsWith("$entry/") } | ForEach-Object { Join-Path $root $_ })
        $files = @($exclusions.files | Where-Object { $_.StartsWith("$entry/") } | ForEach-Object { Join-Path $root $_ })
        $copyArgs = @((Join-Path $root $entry), (Join-Path $assets $entry), '/E', '/XJ', '/NFL', '/NDL', '/NJH', '/NJS', '/NP',
            '/XD', 'node_modules', '.npm-cache', '.idea', '.git') + $directories
        if ($files.Count) { $copyArgs += @('/XF') + $files }
        & robocopy @copyArgs
        if ($LASTEXITCODE -ge 8) { throw "Could not copy Android assets ($LASTEXITCODE)" }
    }
    Invoke-Checked 'node' @((Join-Path $PSScriptRoot 'prepare-android-legacy.mjs'), $assets)
    Push-Location $work
    try {
        $resources = Join-Path $work 'resources.zip'
        $javaResources = Join-Path $work 'generated'
        Invoke-Checked (Join-Path $tools 'aapt2.exe') @('compile', '--dir', (Join-Path $root 'android/res'), '-o', $resources)
        Invoke-Checked (Join-Path $tools 'aapt2.exe') @('link', '-I', $androidJar, '--manifest',
            $manifest, '--java', $javaResources, '-o', $unsigned, $resources)
        Invoke-Checked (Join-Path $env:JAVA_HOME 'bin/javac.exe') @('--release', '8', '-classpath', $androidJar,
            '-d', $classes, (Join-Path $root 'android/EditorActivity.java'), (Join-Path $root 'android/RasterImages.java'), (Join-Path $javaResources 'org/ofmp/editor/R.java'))
        $bytecode = @(Get-ChildItem $classes -Recurse -Filter '*.class' | Select-Object -ExpandProperty FullName)
        Invoke-Checked (Join-Path $tools 'd8.bat') (@('--min-api', '23', '--lib', $androidJar, '--output', $dex) + $bytecode)
        Invoke-Checked (Join-Path $env:JAVA_HOME 'bin/jar.exe') @('uf', $unsigned, '-C', $work, 'assets', '-C', $dex, 'classes.dex')
        Invoke-Checked (Join-Path $tools 'zipalign.exe') @('-f', '4', $unsigned, $aligned)
        if (!$Release -and !(Test-Path -LiteralPath $keyStore)) {
            New-Item -ItemType Directory -Force -Path (Split-Path $keyStore) | Out-Null
            Invoke-Checked (Join-Path $env:JAVA_HOME 'bin/keytool.exe') @('-genkeypair', '-keystore', $keyStore,
                '-storepass', 'android', '-keypass', 'android', '-alias', 'androiddebugkey', '-keyalg', 'RSA',
                '-keysize', '2048', '-validity', '10000', '-dname', 'CN=OFMP Debug')
        }
        New-Item -ItemType Directory -Force -Path (Split-Path $outputPath) | Out-Null
        $signing = if ($Release) {
            @('--ks-key-alias', $alias, '--ks-pass', 'env:OFMP_ANDROID_RELEASE_PASSWORD')
        } else { @('--ks-pass', 'pass:android') }
        Invoke-Checked (Join-Path $tools 'apksigner.bat') (@('sign', '--ks', $keyStore) + $signing + @('--out', $outputPath, $aligned))
        Invoke-Checked (Join-Path $tools 'apksigner.bat') @('verify', $outputPath)
    } finally { Pop-Location }
    Write-Output $outputPath
} finally {
    $resolved = (Resolve-Path -LiteralPath $work).Path
    $tempPrefix = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
    if ($resolved.StartsWith($tempPrefix, [StringComparison]::OrdinalIgnoreCase) -and
        (Split-Path $resolved -Leaf) -match '^ofmp-android-[a-f0-9-]{36}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
