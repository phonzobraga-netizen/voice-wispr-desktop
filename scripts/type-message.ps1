param(
  [Parameter(Mandatory = $true)]
  [string]$TextFile,

  [int]$DelayMs = 2800,
  [int]$CharDelayMs = 8,
  [switch]$AutoSend
)

if (-not (Test-Path -LiteralPath $TextFile)) {
  throw "Message text file does not exist: $TextFile"
}

$text = Get-Content -LiteralPath $TextFile -Raw -Encoding UTF8
Start-Sleep -Milliseconds $DelayMs
Add-Type -AssemblyName System.Windows.Forms

foreach ($ch in $text.ToCharArray()) {
  $key = $null

  switch ($ch) {
    "{" { $key = "{{}"; break }
    "}" { $key = "{}}"; break }
    "+" { $key = "{+}"; break }
    "^" { $key = "{^}"; break }
    "%" { $key = "{%}"; break }
    "~" { $key = "{~}"; break }
    "(" { $key = "{(}"; break }
    ")" { $key = "{)}"; break }
    "[" { $key = "{[}"; break }
    "]" { $key = "{]}"; break }
    "`r" { continue }
    "`n" { $key = "{ENTER}"; break }
    default { $key = [string]$ch; break }
  }

  [System.Windows.Forms.SendKeys]::SendWait($key)

  if ($CharDelayMs -gt 0) {
    Start-Sleep -Milliseconds $CharDelayMs
  }
}

if ($AutoSend.IsPresent) {
  [System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
}
