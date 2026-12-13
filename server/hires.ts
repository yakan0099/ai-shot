// Windows runs Node's timers at the default 15.6 ms system tick, so a 60 Hz loop fires in bursts
// (two ticks every ~31 ms): snapshots arrive in pairs, the client's jitter buffer grows and remote
// players stutter. Ask Windows for 1 ms timers and opt this process out of power throttling.
// Uses the optional 'koffi' FFI package; without it the server still works, just with coarser timing.
import os from 'node:os';
import { createRequire } from 'node:module';

export function setupHighResTimers(): string {
  const notes: string[] = [];
  try { os.setPriority(process.pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); notes.push('priority above-normal'); } catch { /* not allowed: fine */ }
  if (process.platform !== 'win32') return notes.join(', ');
  try {
    const koffi = createRequire(import.meta.url)('koffi');
    const winmm = koffi.load('winmm.dll');
    const timeBeginPeriod = winmm.func('uint32 __stdcall timeBeginPeriod(uint32 uPeriod)');
    if (timeBeginPeriod(1) === 0) notes.push('timer 1ms');
    const k32 = koffi.load('kernel32.dll');
    const State = koffi.struct('PROCESS_POWER_THROTTLING_STATE', { Version: 'uint32', ControlMask: 'uint32', StateMask: 'uint32' });
    const GetCurrentProcess = k32.func('void * __stdcall GetCurrentProcess()');
    const SetProcessInformation = k32.func('int __stdcall SetProcessInformation(void *h, int cls, _In_ PROCESS_POWER_THROTTLING_STATE *info, uint32 size)');
    // ProcessPowerThrottling = 4; control EXECUTION_SPEED (1) | IGNORE_TIMER_RESOLUTION (4), state 0 = never throttle
    if (SetProcessInformation(GetCurrentProcess(), 4, { Version: 1, ControlMask: 1 | 4, StateMask: 0 }, 12)) notes.push('no power throttling');
  } catch (e) {
    notes.push('timer default (koffi unavailable: ' + String((e as Error).message ?? e).slice(0, 80) + ')');
  }
  return notes.join(', ');
}
