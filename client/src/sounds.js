let audioContext;
let muted = localStorage.getItem("pinki.soundMuted") === "true";

const soundShapes = {
  shuffle: [[180, 0.03], [260, 0.04], [140, 0.03], [320, 0.05]],
  draw: [[540, 0.055], [420, 0.04]],
  discard: [[240, 0.05], [190, 0.04]],
  combo: [[392, 0.06], [494, 0.08], [659, 0.12]],
  merge: [[330, 0.05], [440, 0.08]],
  finish: [[523, 0.08], [659, 0.09], [784, 0.14]],
  error: [[120, 0.08], [95, 0.09]]
};

export function isSoundMuted() {
  return muted;
}

export function setSoundMuted(value) {
  muted = Boolean(value);
  localStorage.setItem("pinki.soundMuted", muted ? "true" : "false");
}

export function playSound(name) {
  if (muted || typeof window === "undefined") return;
  const shape = soundShapes[name];
  if (!shape) return;

  try {
    audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === "suspended") void audioContext.resume();
    const start = audioContext.currentTime;
    shape.forEach(([frequency, duration], index) => {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = name === "shuffle" ? "triangle" : "sine";
      oscillator.frequency.setValueAtTime(frequency, start + index * 0.055);
      gain.gain.setValueAtTime(0.0001, start + index * 0.055);
      gain.gain.exponentialRampToValueAtTime(0.08, start + index * 0.055 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + index * 0.055 + duration);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(start + index * 0.055);
      oscillator.stop(start + index * 0.055 + duration + 0.02);
    });
  } catch {
    // Browsers can block audio before user interaction; keep gameplay unaffected.
  }
}
