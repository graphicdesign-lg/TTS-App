# Natural Read: lists the speech voices installed in Windows (including "Natural" voices) as JSON.
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]

$voices = @()
foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) {
    $voices += [pscustomobject]@{
        id     = $v.Id
        name   = $v.DisplayName
        lang   = $v.Language
        gender = [string]$v.Gender
    }
}
ConvertTo-Json -InputObject $voices -Compress
