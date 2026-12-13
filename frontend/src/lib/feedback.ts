// Local, gesture-initiated sound effects. Never connect to a recording stream.
const preference = "zhizhen-sound";
let context: AudioContext | undefined;
let enabled = true;

export function readSound() {
  try { enabled = localStorage.getItem(preference) !== "off"; } catch { /* in-memory setting */ }
  return enabled;
}

export function setSound(next: boolean) {
  enabled = next;
  try { localStorage.setItem(preference, next ? "on" : "off"); } catch { /* in-memory setting */ }
}

// Call synchronously from a user gesture. Loading a page never creates audio.
export function prepareSound() {
  if (!readSound()) return;
  try {
    context ??= new AudioContext();
    if (context.state === "suspended") void context.resume().catch(() => {});
  } catch { /* Audio is optional. */ }
}

const cues = {
  click:     { from: 620, to: 450, length: .044, gain: .019 },
  success:   { from: 540, to: 780, length: .156, gain: .026 },
  error:     { from: 345, to: 235, length: .145, gain: .025 },
  submitted: { from: 415, to: 555, length: .205, gain: .018 },
};

export function playSound(cue: keyof typeof cues) {
  if (!context || !readSound()) return;
  try {
    const { from, to, length, gain } = cues[cue];
    const start = context.currentTime;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + length * .7);
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(gain, start + .008);
    envelope.gain.exponentialRampToValueAtTime(.00001, start + length);
    oscillator.connect(envelope).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + length);
  } catch { /* A missing audio device must not interrupt the action. */ }
}
