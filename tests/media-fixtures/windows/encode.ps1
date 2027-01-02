# Makes vc1.wmv and wmv9.wmv with the encoder of Windows, as FFmpeg can only decode these codecs.
# Run in Windows PowerShell with an MP4 of the picture and sound that the other fixtures have:
#
#   ffmpeg -f lavfi -i testsrc2=size=320x180:rate=24 -f lavfi -i sine=440:r=48000 -t 4 -c:v libx264 -crf 12 -pix_fmt yuv420p -c:a aac -ac 2 source.mp4
#   powershell -ExecutionPolicy Bypass -File encode.ps1 C:\full\path\source.mp4
param([Parameter(Mandatory)] [string] $source)
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFolder, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Transcoding.MediaTranscoder, Windows.Media.Transcoding, ContentType = WindowsRuntime]
$null = [Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
  Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 }
function Wait-Result($operation, [type] $result, $kind = 'IAsyncOperation`1') {
  $method = $asTask | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq $kind } | Select-Object -First 1
  $task = $method.MakeGenericMethod($result).Invoke($null, @($operation))
  $task.Wait()
  if ($kind -eq 'IAsyncOperation`1') { $task.Result }
}

$inputFile = Wait-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($source)) ([Windows.Storage.StorageFile])
$folder = Wait-Result ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($PSScriptRoot)) ([Windows.Storage.StorageFolder])

function Convert-Source($name, $videoType, $audioType) {
  $output = Wait-Result ($folder.CreateFileAsync($name, 'ReplaceExisting')) ([Windows.Storage.StorageFile])
  $format = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateWmv('Qvga')
  $format.Video.Subtype = $videoType
  $format.Video.Width = 320
  $format.Video.Height = 180
  $format.Video.Bitrate = 300000
  $format.Video.FrameRate.Numerator = 24
  $format.Video.FrameRate.Denominator = 1
  $format.Audio.Subtype = $audioType
  $format.Audio.SampleRate = 48000
  $format.Audio.ChannelCount = 2
  $format.Audio.Bitrate = 64000
  # WMA 9 with 24 bits is WMA Pro.
  if ($audioType -eq 'WMA9') { $format.Audio.BitsPerSample = 24 }
  $transcoder = New-Object Windows.Media.Transcoding.MediaTranscoder
  $transcoder.HardwareAccelerationEnabled = $false
  $transcoder.AlwaysReencode = $true
  $ready = Wait-Result ($transcoder.PrepareFileTranscodeAsync($inputFile, $output, $format)) ([Windows.Media.Transcoding.PrepareTranscodeResult, Windows.Media.Transcoding, ContentType = WindowsRuntime])
  if (-not $ready.CanTranscode) { throw "$name`: $($ready.FailureReason)" }
  Wait-Result ($ready.TranscodeAsync()) ([double]) 'IAsyncActionWithProgress`1'
}

Convert-Source 'vc1.wmv' 'WVC1' 'WMA8'
Convert-Source 'wmv9.wmv' 'WMV3' 'WMA9'
