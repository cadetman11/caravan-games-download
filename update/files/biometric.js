'use strict';
/* Biometric checks with the operating system's own API: Touch ID on Mac, Windows Hello on Windows,
   fprintd on Linux. Oasis never sees or stores biometric data; only a yes/no answer comes back. */
const { execFile } = require('child_process');
const os = require('os');

function run(cmd, args, timeout = 60000) {
  return new Promise(resolve => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => resolve({ ok: !err, code: err ? (err.code || 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

const HELLO_PS = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType=WindowsRuntime]
  $null = [Windows.Security.Credentials.UI.UserConsentVerifierAvailability, Windows.Security.Credentials.UI, ContentType=WindowsRuntime]
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  function Await($op, $type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
    $task.Wait(50000) | Out-Null
    $task.Result
  }
  if ($MODE -eq 'check') {
    $avail = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
    Write-Output $avail
  } else {
    $res = Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::RequestVerificationAsync($REASON)) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
    Write-Output $res
  }
} catch { Write-Output ('ERROR:' + $_.Exception.Message) }
`;

function powershell(script, env) {
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], 70000)
    .then(r => r.stdout.trim());
}

function esc(s) { return String(s).replace(/'/g, "''"); }

async function availability(platform = process.platform) {
  if (platform === 'darwin') {
    try {
      const { systemPreferences } = require('electron');
      if (systemPreferences.canPromptTouchID && systemPreferences.canPromptTouchID()) return { available: true, label: 'Touch ID' };
    } catch { /* not in Electron */ }
    return { available: false, label: 'Touch ID' };
  }
  if (platform === 'win32') {
    const ps = `$MODE='check'\n${HELLO_PS}`;
    const out = await powershell(ps);
    return { available: /Available/.test(out) && !/DeviceNotPresent|NotConfiguredForUser|DisabledByPolicy/.test(out), label: 'Windows Hello' };
  }
  if (platform === 'linux') {
    const which = await run('sh', ['-c', 'command -v fprintd-verify || true'], 5000);
    const device = await run('sh', ['-c', 'command -v fprintd-list >/dev/null 2>&1 && fprintd-list "$USER" 2>/dev/null | grep -qi fingerprint || true'], 6000);
    return { available: !!which.stdout.trim() && !!device.stdout.trim(), label: 'Fingerprint' };
  }
  return { available: false, label: '' };
}

async function verify(reason, platform = process.platform) {
  const text = String(reason || 'Confirm it is you').slice(0, 80);
  if (platform === 'darwin') {
    try {
      const { systemPreferences } = require('electron');
      if (!systemPreferences.canPromptTouchID || !systemPreferences.canPromptTouchID()) return { ok: false, unavailable: true, error: 'Touch ID is not set up on this Mac.' };
      await systemPreferences.promptTouchID(text);
      return { ok: true };
    } catch (e) { return { ok: false, error: 'Touch ID was not confirmed.' }; }
  }
  if (platform === 'win32') {
    const ps = `$MODE='verify'\n$REASON='${esc(text)}'\n${HELLO_PS}`;
    const out = await powershell(ps);
    if (/^Verified/.test(out)) return { ok: true };
    if (/ERROR:/.test(out)) return { ok: false, unavailable: /not available|class not registered/i.test(out), error: 'Windows Hello is not available here.' };
    return { ok: false, error: out.includes('Canceled') ? 'Windows Hello was cancelled.' : 'Windows Hello was not confirmed.' };
  }
  if (platform === 'linux') {
    const r = await run('fprintd-verify', [], 45000);
    if (r.ok) return { ok: true };
    if (r.code === 'ENOENT') return { ok: false, unavailable: true, error: 'No fingerprint reader is set up.' };
    return { ok: false, error: 'The fingerprint was not confirmed.' };
  }
  return { ok: false, unavailable: true, error: 'No biometric reader is available on this computer.' };
}

module.exports = { availability, verify, platformName: p => (p === 'darwin' ? 'Touch ID' : p === 'win32' ? 'Windows Hello' : 'Fingerprint'), _powershell: HELLO_PS, _os: os.platform() };
