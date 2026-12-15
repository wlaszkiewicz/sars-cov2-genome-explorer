import type { Dataset, EventRow } from './dataset';

export type Mode = 'pairing' | 'events' | 'helix' | 'compensation' | 'contacts';

export interface Ramp {
  title: string;
  colours: string[];
  outlines: string[];
}

export interface Palette {
  colours: string[];
  outlines: string[];
  dots: string[];
  ramps: Ramp[];
}

// the thesis palette
const GREEN = ['#dcf5e4', '#a0deb4', '#4fc375', '#2d9951', '#1c6734'];
const PINK = ['#fcebf0', '#f2c4d2', '#e996ae', '#e4527d', '#ae1744'];
const BLUE = ['#e4f0f9', '#b5d4e9', '#7cb4d9', '#318dca', '#1d5d88'];

// five steps, pale to deep, for counts of events
const HEAT = ['#f0f1f4', '#f6c9d8', '#ef9ab8', '#e8537f', '#a81f4a'];

export const STEPS = ['no event', '1', '2', '3-5', '6 or more'];

// a position with no events is paper; its category is the ring around it
const NOTHING = '#eceef2';

/** The ring around a nucleotide, one step deeper than its fill. */
function ringsFor(ramp: string[]): string[] {
  return ramp.map((colour, step) => (
    step === 0 ? ramp[2] : step + 1 < ramp.length ? ramp[step + 1] : darken(colour)));
}

/** Mixed towards black, for the deepest step. */
function darken(hex: string, by = 0.3): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c * (1 - by)).toString(16).padStart(2, '0');
  return `#${mix((n >> 16) & 255)}${mix((n >> 8) & 255)}${mix(n & 255)}`;
}

/** One category, as a scale of events. */
function ramp(title: string, colours: string[]): Ramp {
  return { title, colours: [NOTHING, ...colours.slice(1)], outlines: ringsFor(colours) };
}

/** One category, in one colour. */
function flat(title: string, colour: string, ring: string): Ramp {
  return { title, colours: [colour], outlines: [ring] };
}

/** One category whose ring carries nothing. */
function single(title: string, colours: string[]): Ramp {
  return { title, colours, outlines: colours.map((colour) => darken(colour, 0.45)) };
}

function paletteOf(ramps: Ramp[], dots: string[][]): Palette {
  return {
    colours: ramps.flatMap((r) => r.colours),
    outlines: ramps.flatMap((r) => r.outlines),
    dots: dots.flat(),
    ramps,
  };
}

export const PALETTES: Record<Mode, Palette> = {
  events: paletteOf([single('events at the position', HEAT)], [HEAT]),
  pairing: paletteOf(
    [ramp('unpaired', BLUE), ramp('paired', GREEN)], [BLUE, GREEN]),
  helix: paletteOf(
    [ramp('not in a helix', BLUE), ramp('helix end', PINK),
     ramp('helix interior', GREEN)], [BLUE, PINK, GREEN]),

  // Hypotheses III and V are not scales, so each category gets one colour. The two
  // experiments share the blue family and are told apart by lightness.
  compensation: paletteOf([
    flat('no pair of substitutions', NOTHING, '#d2d4da'),
    flat('the pair stayed broken', '#b5d4e9', '#7aa6c9'),
    flat('the pair was restored', '#318dca', '#1d5d88'),
    flat('restored, and found at 10%', '#e4527d', '#ae1744'),
  ], [[NOTHING], ['#b5d4e9'], ['#318dca'], ['#e4527d']]),

  contacts: paletteOf([
    flat('in no long-range arm', NOTHING, '#d2d4da'),
    flat('an arm reported by Ziv et al.', '#8ccae0', '#4e93ad'),
    flat('an arm reported by Cao et al.', '#3a4f8c', '#222f57'),
    flat('an arm reported by both', '#ddb469', '#9a7430'),
    flat('a base of a covarying pair', '#cf8095', '#92475c'),
  ], [[NOTHING], ['#8ccae0'], ['#3a4f8c'], ['#ddb469'], ['#cf8095']]),
};

/** Events per position, over the substitution types that are switched on. */
export function eventsByType(
  rows: EventRow[], count: number, types: ReadonlySet<string> | null,
): Uint16Array {
  const out = new Uint16Array(count);
  for (const row of rows) {
    if (types && !types.has(row.type)) continue;
    out[row.pos - 1] += row.events;
  }
  return out;
}

/** The step of the scale a count falls in. */
function heatStep(count: number): number {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count <= 5) return 3;
  return 4;
}

/** The ramp a position takes its colour from. */
function category(data: Dataset, mode: Mode, i: number): number {
  if (mode === 'events') return 0;
  if (mode === 'pairing') return data.paired[i] ? 1 : 0;
  if (mode === 'helix') {
    const end = data.helixEnd[i];
    return end === 0 ? 0 : end === 1 ? 1 : 2;
  }
  return 0;
}

/**
 * Palette index per position for Hypothesis V. The two experiments are painted as bit
 * flags, so an overlap falls out as the third category; covarying pairs go over the top.
 */
function contacts(data: Dataset): Uint8Array {
  const out = new Uint8Array(data.layout.count);
  const paint = (from: number, to: number, bit: number) => {
    for (let at = Math.max(1, from); at <= Math.min(out.length, to); at++) {
      out[at - 1] |= bit;
    }
  };
  for (const contact of data.contacts) {
    if (contact.source === 'covarying') continue;
    const bit = contact.source === 'cao2021' ? 2 : 1;
    paint(contact.a1, contact.a2, bit);
    paint(contact.b1, contact.b2, bit);
  }
  for (const contact of data.contacts) {
    if (contact.source !== 'covarying') continue;
    for (const [from, to] of [[contact.a1, contact.a2], [contact.b1, contact.b2]]) {
      for (let at = Math.max(1, from); at <= Math.min(out.length, to); at++) out[at - 1] = 4;
    }
  }
  return out;
}

/** Palette index per position for Hypothesis III. */
function compensation(data: Dataset): Uint8Array {
  const out = new Uint8Array(data.layout.count);
  const mark = (at: number, kind: number) => {
    if (at >= 1 && at <= out.length && kind > out[at - 1]) out[at - 1] = kind;
  };
  for (const pair of data.compensation) {
    if (!pair.main) continue;
    const kind = pair.outcome === 'disrupted_both' ? 1
      : pair.thresholds.includes(10) ? 3 : 2;
    mark(pair.i, kind);
    mark(pair.j, kind);
  }
  return out;
}

/** Palette index per position: category picks the ramp, events the step. */
export function colourIndices(
  data: Dataset, mode: Mode, events: Uint16Array,
): Uint8Array {
  if (mode === 'compensation') return compensation(data);
  if (mode === 'contacts') return contacts(data);
  const { count } = data.layout;
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = category(data, mode, i) * STEPS.length + heatStep(events[i]);
  }
  return out;
}

export const SUBSTITUTION_TYPES = [
  'C>U', 'G>U', 'G>A', 'U>C', 'A>G', 'A>U', 'C>A', 'U>G', 'C>G', 'G>C', 'U>A', 'A>C',
];
