import React, { useMemo } from 'react';

/*
 * The troupe: every profile wears a mask cut from the Trouply logo. A hash of its id picks the
 * paint and the eyes, so a profile keeps its face; the mouth says how it is doing — laughing
 * while it runs, the tragic mask after an error, at rest otherwise. A colour the operator
 * picked for the profile always paints the left half.
 */

/** Also the choices in the profile drawer. */
export const PAINT = ['#ff5b4a', '#ffb238', '#43c97d', '#56b0f5', '#e2c799', '#ff9aa8', '#3cc2b5', '#9aa1ac'];
const INK = '#1b1c1f';

/* On the logo's own grid: the mask spans x 16–184, y 40–188 and splits at x = 100. Every shape
   is drawn for the left side; the right side is its mirror image. */
const HALF = 'M100 56C77 56 55 51.5 38 43C26.5 37.2 16 44 16 57V98C16 147 57.5 188 100 188Z';
const MIRROR = 'matrix(-1 0 0 1 200 0)';

const EYES = {
  happy: 'M36 104A24.5 24.5 0 0 1 85 104A6 6 0 0 1 73 104A12.5 12.5 0 0 0 48 104A6 6 0 0 1 36 104Z',
  watching: 'M40.4 87H80.6A4 4 0 0 1 84.5 91.8A24.5 24.5 0 0 1 36.5 91.8A4 4 0 0 1 40.4 87Z',
  wide: 'M46.5 96A14 14 0 0 1 74.5 96A14 14 0 0 1 46.5 96Z',
  harlequin: 'M60.5 74L77 96L60.5 118L44 96Z',
  asleep: 'M43 90H78A6 6 0 0 1 78 102H43A6 6 0 0 1 43 90Z',
};
/** The closed eye, tilted 20 degrees up towards the nose: both eyes of the tragic mask. */
const GRIEF = 'M42 96.35L74.89 84.38A6 6 0 0 1 79 95.65L46.11 107.62A6 6 0 0 1 42 96.35Z';
type Eye = keyof typeof EYES;

const MOUTHS = {
  laugh: 'M100 126H65.5A6 6 0 0 0 59.6 133A41 41 0 0 0 100 167Z',
  smile: 'M100 158A40 40 0 0 1 63.75 134.9A6 6 0 0 1 74.6 129.8A28 28 0 0 0 100 146Z',
  flat: 'M100 137H74A6 6 0 0 0 74 149H100Z',
  oh: 'M100 130A13 13 0 0 0 100 156Z',
  sad: 'M100 126A40 40 0 0 0 63.75 149.1A6 6 0 0 0 74.6 154.2A28 28 0 0 1 100 138Z',
};
type Mouth = keyof typeof MOUTHS;
type Mood = 'rest' | 'laugh' | 'oh' | 'sad';

/** FNV-1a, then mulberry32: small, stable, well spread. */
function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(r: () => number, xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
const EYE_NAMES = Object.keys(EYES) as Eye[];

function faceOf(seed: string, color?: string) {
  const r = rng(seed);
  // Every draw happens even when a colour is given: skipping one would shift the later ones,
  // so choosing a colour would swap the whole face.
  const hashed = pick(r, PAINT);
  const left = color || hashed;
  const other = pick(r, PAINT.filter((c) => c !== left.toLowerCase()));
  // The right half: the logo's light one, a second colour, or the left one in shadow.
  const [right, ink] = pick(r, [
    ['var(--txt)', 'var(--bg)'],
    ['var(--txt)', 'var(--bg)'],
    [other, INK],
    [other, INK],
    [`color-mix(in srgb, ${left} 62%, ${INK})`, INK],
  ]);
  const eye = pick(r, EYE_NAMES);
  return { left, right, ink, eyes: [eye, r() < 0.5 ? eye : pick(r, EYE_NAMES)], mouth: pick(r, ['smile', 'smile', 'flat', 'oh'] as Mouth[]) };
}

const Mask: React.FC<{ id: string; color?: string; mood?: Mood; size: number }> = ({ id, color, mood = 'rest', size }) => {
  const f = useMemo(() => faceOf(id, color), [id, color]);
  // Eye and mouth in one shape: a page of profiles draws a hundred of these.
  const ink = (eye: Eye) => (mood === 'sad' ? GRIEF : EYES[eye]) + MOUTHS[mood === 'rest' ? f.mouth : mood];
  return (
    <svg className="avatar" width={size} height={Math.round((size * 148) / 168)} viewBox="16 40 168 148" aria-hidden="true">
      <path d={HALF} style={{ fill: f.left }} />
      <path d={HALF} style={{ fill: f.right }} transform={MIRROR} />
      <path d={ink(f.eyes[0])} fill={INK} />
      <path d={ink(f.eyes[1])} style={{ fill: f.ink }} transform={MIRROR} />
    </svg>
  );
};

const MOOD: Record<string, Mood> = { live: 'laugh', queued: 'oh', error: 'sad' };

/** A profile's mask. Give it the status too where there is one: the mouth follows it. */
export const Avatar: React.FC<{ s: { id: string; color?: string; status?: string }; size?: number }> = ({ s, size = 30 }) => (
  <Mask id={s.id} color={s.color || undefined} mood={MOOD[s.status || '']} size={size} />
);

/** Small illustration for empty states: masks with a mood to match. */
export const FaceHuddle: React.FC<{ mood?: 'waiting' | 'puzzled' | 'calm' }> = ({ mood = 'waiting' }) => (
  <div className="huddle" aria-hidden="true">
    {mood === 'waiting' && <Mask id="huddle-a" color={PAINT[1]} size={52} />}
    <Mask id="huddle-b" color={PAINT[0]} mood={mood === 'waiting' ? 'laugh' : mood === 'puzzled' ? 'sad' : 'rest'} size={mood === 'waiting' ? 76 : 64} />
    {mood !== 'puzzled' && <Mask id="huddle-c" color={PAINT[7]} size={mood === 'waiting' ? 52 : 64} />}
  </div>
);
