// The live input of the Faust tab (proposals/faust-web/PROPOSAL.md, phase 4): a microphone or an audio interface
// through getUserMedia. The browser's echo cancellation, noise suppression and automatic gain are off, so the
// program gets the signal as it is. Page only: the player (player.ts) takes the stream.

/** The processing a browser applies to a voice call, all off: each would change the signal the circuit gets. Two
 *  channels when the device has them, so the input of an interface can be picked. */
export const LIVE_CONSTRAINTS: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } };

export interface LiveInput {
  stream: MediaStream;
  label: string;
  deviceId: string;
  /** 1 or 2. */
  channels: number;
  /** The input's own latency, in seconds, when the browser reports it. */
  latency: number;
  /** The processing as the browser applies it: false when it is off, as asked. */
  settings: { echoCancellation?: boolean | string; noiseSuppression?: boolean; autoGainControl?: boolean };
}

/** Why the page cannot get an audio input here, or null. */
export function liveUnavailable(): string | null {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    if (typeof window !== 'undefined' && window.isSecureContext === false) return 'The live input needs a secure page: https, or the app itself.';
    return 'This browser or webview gives the page no audio input.';
  }
  const pp = (document as unknown as { permissionsPolicy?: { allowsFeature(f: string): boolean }; featurePolicy?: { allowsFeature(f: string): boolean } });
  const policy = pp.permissionsPolicy ?? pp.featurePolicy;
  if (policy && !policy.allowsFeature('microphone')) return "The site's permissions policy blocks the microphone.";
  return null;
}

/** Opens the audio input `deviceId` (the system's default when empty), at the rate `sampleRate` if the device has it.
 *  Rejects with the browser's error. */
export async function openLiveInput(deviceId = '', sampleRate?: number): Promise<LiveInput> {
  const audio: MediaTrackConstraints = {
    ...LIVE_CONSTRAINTS,
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    ...(sampleRate ? { sampleRate: { ideal: sampleRate } } : {}),
  };
  const stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
  const track = stream.getAudioTracks()[0];
  const s = (track?.getSettings() ?? {}) as MediaTrackSettings & { latency?: number };
  return {
    stream,
    label: track?.label || 'Audio input',
    deviceId: s.deviceId ?? deviceId,
    channels: Math.min(2, Math.max(1, s.channelCount ?? 1)),
    latency: typeof s.latency === 'number' && Number.isFinite(s.latency) ? s.latency : 0,
    settings: { echoCancellation: s.echoCancellation, noiseSuppression: s.noiseSuppression, autoGainControl: s.autoGainControl },
  };
}

/** Releases the input: the browser's recording indicator goes off. */
export function closeLiveInput(l: LiveInput | null) {
  l?.stream.getTracks().forEach(t => t.stop());
}

/** The audio inputs, named once the user has allowed one (before that the browser hides the names). */
export async function audioInputs(): Promise<{ id: string; label: string }[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const ds = await navigator.mediaDevices.enumerateDevices();
  return ds.filter(d => d.kind === 'audioinput' && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` }));
}

/** The processing the browser kept on although it was asked to turn it off. */
export function liveProcessing(l: LiveInput): string[] {
  const s = l.settings, on: string[] = [];
  if (s.echoCancellation !== undefined && s.echoCancellation !== false) on.push('echo cancellation');
  if (s.noiseSuppression) on.push('noise suppression');
  if (s.autoGainControl) on.push('automatic gain');
  return on;
}

/** What a getUserMedia failure, or a stream the audio graph refuses, means, and what to do. */
export function liveErrorText(e: unknown): string {
  const name = (e as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'The audio input was refused. Allow the microphone for this page, or for the app in the system privacy settings.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No audio input was found. Connect a microphone or an audio interface, or pick another input.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The audio input could not start: another program may hold it.';
  if (name === 'NotSupportedError') return 'The input and the output run at different sample rates, which this browser cannot join. Set both to one rate.';
  return `The audio input could not open: ${(e as Error)?.message || String(e)}.`;
}
