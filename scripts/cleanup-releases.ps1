# Deletes old GitHub releases and tags so the Releases page stays short.
#
#   .\scripts\cleanup-releases.ps1                 # dry run: prints the plan
#   .\scripts\cleanup-releases.ps1 -Apply          # actually deletes
#
# Needs a token with "repo" scope (classic) or Contents: read+write + Actions: write:
#   $env:GITHUB_TOKEN = 'ghp_...'
#   .\scripts\cleanup-releases.ps1 -Apply
#
# -Keep            tag(s) to preserve (default: the newest tag)
# -DeleteRuns      also delete finished workflow runs older than -RunDays days
# -RunDays         age threshold for -DeleteRuns (default 30)

[CmdletBinding()]
param(
  [switch]$Apply,
  [string[]]$Keep,
  [switch]$DeleteRuns,
  [int]$RunDays = 30
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
  $remote = (git remote get-url origin) -replace '\.git$', ''
  if ($remote -notmatch 'github\.com[:/](?<owner>[^/]+)/(?<repo>[^/]+)$') {
    throw "origin is not a GitHub remote: $remote"
  }
  $owner = $Matches.owner
  $name = $Matches.repo
} finally { Pop-Location }

$api = "https://api.github.com/repos/$owner/$name"
$headers = @{ 'User-Agent' = 'yt-farsi-cleanup' }
if ($env:GITHUB_TOKEN) { $headers['Authorization'] = "Bearer $($env:GITHUB_TOKEN)" }

if (-not $Keep -or $Keep.Count -eq 0) {
  $tags = (git -C $repoRoot tag --sort=-creatordate) | Select-Object -First 1
  $Keep = @($tags)
}
$keepSet = @{}
$Keep | ForEach-Object { $keepSet[$_] = $true }

Write-Host "repo: $owner/$name"
Write-Host "keep: $($Keep -join ', ')"
if (-not $env:GITHUB_TOKEN) {
  Write-Host "note: no GITHUB_TOKEN set - listing only, deleting will fail" -ForegroundColor Yellow
}

# --- releases (deleting a release leaves its tag behind) -------------------
$releases = Invoke-RestMethod "$api/releases?per_page=100" -Headers $headers
$drop = $releases | Where-Object { -not $keepSet.ContainsKey($_.tag_name) }
foreach ($r in $drop) {
  if ($Apply) {
    Invoke-RestMethod -Method Delete "$api/releases/$($r.id)" -Headers $headers | Out-Null
    Write-Host "deleted release $($r.tag_name)"
  } else {
    Write-Host "would delete release $($r.tag_name)"
  }
}

# --- tags ------------------------------------------------------------------
$refs = Invoke-RestMethod "$api/git/refs/tags" -Headers $headers
$tagNames = $refs | ForEach-Object { $_.ref -replace '^refs/tags/', '' }
foreach ($t in $tagNames) {
  if ($keepSet.ContainsKey($t)) { continue }
  if ($Apply) {
    Invoke-RestMethod -Method Delete "$api/git/refs/tags/$t" -Headers $headers | Out-Null
    Write-Host "deleted tag $t"
  } else {
    Write-Host "would delete tag $t"
  }
}

# --- old workflow runs (they also clutter the repo) ------------------------
if ($DeleteRuns) {
  $runs = Invoke-RestMethod "$api/actions/runs?per_page=100" -Headers $headers
  $cutoff = (Get-Date).ToUniversalTime().AddDays(-$RunDays)
  foreach ($run in $runs.workflow_runs) {
    if ($run.status -ne 'completed') { continue }
    if ($keepSet.ContainsKey($run.head_branch)) { continue } # keep runs of kept tags
    # Compare in UTC: GitHub returns "…Z", which PowerShell would otherwise parse
    # as local time and skip nothing (or everything) depending on the time zone.
    $created = ([datetimeoffset]$run.created_at).UtcDateTime
    if ($created -gt $cutoff) { continue }
    if ($Apply) {
      Invoke-RestMethod -Method Delete "$api/actions/runs/$($run.id)" -Headers $headers | Out-Null
      Write-Host "deleted run $($run.id) ($($run.created_at))"
    } else {
      Write-Host "would delete run $($run.id) ($($run.created_at))"
    }
  }
}

if (-not $Apply) { Write-Host "`nDry run. Add -Apply to delete." -ForegroundColor Cyan }
