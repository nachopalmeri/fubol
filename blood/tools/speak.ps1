# Renders each line of a JSON list to a 16 kHz mono WAV with a local Windows voice.
param([Parameter(Mandatory)][string]$Lines, [Parameter(Mandatory)][string]$Voice, [Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.SelectVoice($Voice)
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$i = 0
foreach ($line in (Get-Content -Raw -Encoding utf8 $Lines | ConvertFrom-Json)) {
  $synth.SetOutputToWaveFile((Join-Path $Out "$i.wav"), $format)
  $synth.Speak($line)
  $i++
}
$synth.Dispose()
