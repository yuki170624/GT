param(
  [int]$Port = 8765,
  # Defaults to the project folder that contains this tools\ directory,
  # so the game runs from any PC / USB drive letter without editing.
  [string]$Root = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Continue'
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
Write-Output "LOS_METRO_V_SERVER_READY http://127.0.0.1:$Port serving $Root"

$mimeMap = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'application/javascript; charset=utf-8'
  '.mjs'  = 'application/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.jpeg' = 'image/jpeg'
  '.svg'  = 'image/svg+xml'
  '.glb'  = 'model/gltf-binary'
  '.gltf' = 'model/gltf+json'
  '.hdr'  = 'application/octet-stream'
  '.wasm' = 'application/wasm'
  '.ico'  = 'image/x-icon'
}

try {
  while ($true) {
    $client = $listener.AcceptTcpClient()
    try {
      $stream = $client.GetStream()
      $stream.ReadTimeout = 5000
      $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 4096, $true)
      $reqLine = $reader.ReadLine()
      if ([string]::IsNullOrEmpty($reqLine)) { $client.Close(); continue }
      while ($true) {
        $hline = $reader.ReadLine()
        if ([string]::IsNullOrEmpty($hline)) { break }
      }
      $parts = $reqLine.Split(' ')
      $rawPath = if ($parts.Length -ge 2) { $parts[1] } else { '/' }
      $cleanPath = [System.Uri]::UnescapeDataString(($rawPath -split '\?')[0])
      if ($cleanPath -eq '/') { $cleanPath = '/index.html' }
      $relPath = $cleanPath.TrimStart('/').Replace('/', '\')
      $fullPath = [System.IO.Path]::GetFullPath((Join-Path $Root $relPath))

      if (-not $fullPath.StartsWith([System.IO.Path]::GetFullPath($Root), [System.StringComparison]::OrdinalIgnoreCase)) {
        $hdr = [System.Text.Encoding]::ASCII.GetBytes("HTTP/1.1 403 Forbidden`r`nContent-Length: 0`r`nConnection: close`r`n`r`n")
        $stream.Write($hdr, 0, $hdr.Length)
      } elseif (Test-Path $fullPath -PathType Leaf) {
        $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
        $mime = if ($mimeMap.ContainsKey($ext)) { $mimeMap[$ext] } else { 'application/octet-stream' }
        $bytes = [System.IO.File]::ReadAllBytes($fullPath)
        $hdrStr = "HTTP/1.1 200 OK`r`nContent-Type: $mime`r`nContent-Length: $($bytes.Length)`r`nCache-Control: no-cache`r`nAccess-Control-Allow-Origin: *`r`nConnection: close`r`n`r`n"
        $hdr = [System.Text.Encoding]::ASCII.GetBytes($hdrStr)
        $stream.Write($hdr, 0, $hdr.Length)
        $stream.Write($bytes, 0, $bytes.Length)
      } else {
        $msg = [System.Text.Encoding]::UTF8.GetBytes("Not Found: $cleanPath")
        $hdrStr = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($msg.Length)`r`nConnection: close`r`n`r`n"
        $hdr = [System.Text.Encoding]::ASCII.GetBytes($hdrStr)
        $stream.Write($hdr, 0, $hdr.Length)
        $stream.Write($msg, 0, $msg.Length)
      }
      $stream.Flush()
    } catch {
      # Ignore client disconnect
    } finally {
      $client.Close()
    }
  }
} finally {
  $listener.Stop()
}
