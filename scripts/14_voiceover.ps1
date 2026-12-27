# 生成 6 段英文配音 WAV（Windows SAPI Zira，离线可用），按 demo_script.md 时间轴放置。
$asm = [Reflection.Assembly]::Load('System.Speech')
$src = Get-Content 'docs/demo_narration_en.md' -Raw
$sections = [regex]::Matches($src, '(?s)## (\d+:\d+–\d+:\d+)\s*\n(.+?)(?=\n## |\z)')
$starts = @(0, 25, 55, 90, 125, 155)
$windows = @(25, 30, 35, 35, 30, 25)
New-Item -ItemType Directory -Force -Path 'evidence/voice' | Out-Null
$t = $asm.GetType('System.Speech.Synthesis.SpeechSynthesizer')
$synth = $t.GetConstructor([type[]]@()).Invoke(@())
$synth.SelectVoice('Microsoft Zira Desktop')
$synth.Rate = 2
for ($i = 0; $i -lt $sections.Count; $i++) {
  $text = ($sections[$i].Groups[2].Value -replace '\s+', ' ').Trim()
  $out = "evidence/voice/seg_$i.wav"
  $synth.SetOutputToWaveFile((Resolve-Path 'evidence/voice').Path + "\seg_$i.wav")
  $synth.Speak($text)
  $synth.SetOutputToNull()
  $ms = [math]::Round((Get-Item $out).Length / 24000.0 / 2)
  Write-Output ("seg {0}: window={1}s audio={2}s start={3}s" -f $i, $windows[$i], $ms, $starts[$i])
}
