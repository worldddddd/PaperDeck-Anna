# Opens a .pptx in PowerPoint (hidden) and exports every slide as PNG — a real compatibility check.
param([string]$Pptx, [string]$OutDir)
$ErrorActionPreference = 'Stop'
$Pptx = (Resolve-Path $Pptx).Path
New-Item -ItemType Directory -Force $OutDir | Out-Null
$OutDir = (Resolve-Path $OutDir).Path
$app = New-Object -ComObject PowerPoint.Application
try {
  $pres = $app.Presentations.Open($Pptx, $true, $false, $false)  # ReadOnly, Untitled=false, WithWindow=false
  $i = 0
  foreach ($s in $pres.Slides) {
    $i++
    $s.Export((Join-Path $OutDir ("ppt-{0:D2}.png" -f $i)), 'PNG', 1280, 720)
    $notes = ''
    try { $notes = $s.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text } catch {}
    Write-Output ("slide {0}: shapes={1} notesChars={2}" -f $i, $s.Shapes.Count, $notes.Length)
  }
  $pres.Close()
} finally {
  $app.Quit()
}
