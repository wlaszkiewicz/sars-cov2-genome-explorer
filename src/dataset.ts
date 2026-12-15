export interface Panel {
  start: number;
  end: number;
  width: number;
  above: number;
  below: number;
}

export interface Layout {
  count: number;

  // between neighbouring nucleotides, in drawing units
  spacing: number;
  compress: number;
  shape: 'ring' | 'line';

  // pairs left out of the layout
  crossing: [number, number][];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  panels: Panel[];
}

export interface EventRow {
  pos: number;
  ref: string;
  alt: string;
  type: string;
  consequence: string;
  pairEffect: string;
  events: number;
}

/** A lineage, or a step of a path that joins others to it. */
export interface Lineage {
  path: string;
  parent: string | null;
  name: string;
  sequences: number;

  // retrieved at 1%, and of those carried at 10%
  substitutions: number;
  carried: number;

  // false for a path step with no data of its own
  recorded: boolean;
  clade?: string | null;
  group?: string | null;
  variant?: string | null;

  // ECDC now, and the highest ever held
  category?: string | null;
  peak?: string | null;
  recombinant?: boolean;
}

export interface Compensated {
  i: number;
  j: number;
  nameI: string;
  nameJ: string;
  outcome: 'compensated' | 'no_repair_needed' | 'disrupted_both';
  refI: string; altI: string; refJ: string; altJ: string;
  geneI: string; geneJ: string;
  helix: number;
  lineages: number;
  overlap: number;

  main: boolean;
  synonymous: boolean;

  thresholds: number[];
}

export interface Contact {
  source: string;
  set: string;
  kind: string;

  // the other experiment reports the same two arms
  both: boolean;

  // the arm nearer the 5' end, 1-based and inclusive
  a1: number; a2: number;
  b1: number; b2: number;
  apart: number;
  support: number | null;
}

export interface Band {
  name: string;
  codes: string[];
  omicron: boolean;
  merged: boolean;
  peak: number;

  shares: number[];
  sequences: number[];
}

export interface Prevalence {

  // YYYY-MM
  months: string[];
  sequences: number[];
  bands: Band[];
  retrieved: string;
  minPeak: number;
  minSequences: number;
}

export interface Dataset {
  layout: Layout;

  // x, y, z per position
  coords: Float32Array;
  paired: Uint8Array;

  // 0 when unpaired
  partner: Int32Array;
  entropy: Float32Array;

  // 1 at a terminal pair, larger inside a helix, 0 when unpaired
  helixEnd: Uint8Array;
  gene: Uint8Array;
  events: Uint16Array;
  sequence: Uint8Array;
  genes: string[];
  eventRows: EventRow[];

  // two 0-based indices per pair, each pair once
  pairs: Int32Array;
  knots: Int32Array;
  lineages: Lineage[];
  compensation: Compensated[];
  contacts: Contact[];
  prevalence: Prevalence;
}

const BASE = `${import.meta.env.BASE_URL}data`;

async function binary<T>(name: string, make: (b: ArrayBuffer) => T): Promise<T> {
  const response = await fetch(`${BASE}/${name}`);
  if (!response.ok) throw new Error(`cannot load ${name} (${response.status})`);
  return make(await response.arrayBuffer());
}

async function json<T>(name: string): Promise<T> {
  const response = await fetch(`${BASE}/${name}`);
  if (!response.ok) throw new Error(`cannot load ${name} (${response.status})`);
  return response.json() as Promise<T>;
}

/** Each base pair once. The crossing pairs are held apart: the layout never saw them. */
function pairLists(partner: Int32Array, crossing: [number, number][]) {
  const apart = new Set(crossing.map(([i, j]) => `${i}:${j}`));
  const nested: number[] = [], knotted: number[] = [];
  for (let i = 0; i < partner.length; i++) {
    const j = partner[i] - 1;
    if (j <= i) continue;
    (apart.has(`${i + 1}:${j + 1}`) ? knotted : nested).push(i, j);
  }
  return { pairs: Int32Array.from(nested), knots: Int32Array.from(knotted) };
}

export async function loadDataset(): Promise<Dataset> {
  const [layout, genes, eventRows, lineages, compensation, contacts, prevalence, coords,
    paired, partner, entropy, helixEnd, gene, events, sequence] = await Promise.all([
      json<Layout>('panels.json'),
      json<string[]>('genes.json'),
      json<EventRow[]>('events.json'),
      json<Lineage[]>('lineages.json'),
      json<Compensated[]>('compensation.json'),
      json<Contact[]>('contacts.json'),
      json<Prevalence>('prevalence.json'),
      binary('coords.bin', (b) => new Float32Array(b)),
      binary('paired.bin', (b) => new Uint8Array(b)),
      binary('partner.bin', (b) => new Int32Array(b)),
      binary('entropy.bin', (b) => new Float32Array(b)),
      binary('helix_end.bin', (b) => new Uint8Array(b)),
      binary('gene.bin', (b) => new Uint8Array(b)),
      binary('events.bin', (b) => new Uint16Array(b)),
      binary('sequence.bin', (b) => new Uint8Array(b)),
    ]);

  if (coords.length !== layout.count * 3) {
    throw new Error(`coords.bin holds ${coords.length / 3} positions, expected ${layout.count}`);
  }

  return {
    layout, coords, paired, partner, entropy, helixEnd, gene, events, sequence,
    genes, eventRows, lineages, compensation, contacts, prevalence,
    ...pairLists(partner, layout.crossing ?? []),
  };
}
