import { useEffect, useMemo, useRef, useState } from 'react';
import type { Contact, Dataset } from './dataset';

interface Props {
  data: Dataset;
  colours: Uint8Array;
  palette: string[];
  outlines: string[];
  dots: string[];
  events: Uint16Array;
  onHover: (position: number | null) => void;
  onPick: (position: number | null) => void;
  picked: number | null;
  marks: { pos: number; colour: string }[];
  ribbons: Contact[] | null;
  interior: boolean;
}

interface View { at: number; scale: number; offset: number }

// slices the ring is measured in
const BUCKETS = 1024;

interface Camera { a: number; b: number; c: number; d: number; e: number; f: number }

const PAPER = '#fcfcfd';

// nucleotide radius as a share of the spacing: dot far out, circle close in
const DOT = 0.30;
const CIRCLE = 0.34;

// pixels per nucleotide: above this a position is a circle, below it a dot
const DETAIL = 6;

// below this a position is one colour instead of a fill inside a ring
const SOLID = 8.5;

// how far into the ring the contacts view may travel
const INTERIOR = 0.55;

// pixels of paper before the first nucleotide at startup
const EDGE = 48;

// pixels per nucleotide at which the base is written in its circle
const LETTERS = 13;

/** The shorter way round from one angle to another. */
function shorterTurn(from: number, to: number) {
  let turn = to - from;
  while (turn > Math.PI) turn -= 2 * Math.PI;
  while (turn < -Math.PI) turn += 2 * Math.PI;
  return turn;
}

// and at which position numbers are written
const NUMBERS = 31;

// height of the strip at the foot of the stage
const MINIMAP = 55;

// where the strand sits on the stage, as a share of its height
const HORIZON = 0.72;
const BACKBONE = '#b0b3bb';
const BOND = '#a4a7b0';

// source, colour, fill alpha, edge alpha, line width before the zoom is divided out
const INK: [string, string, number, number, number][] = [
  ['ziv2020', '140, 202, 224', 0.05, 0.32, 0.7],
  ['cao2021', '58, 79, 140', 0.07, 0.55, 1.0],
  ['covarying', '207, 128, 149', 0.10, 0.85, 1.3],
  ['both', '221, 180, 105', 0.12, 0.92, 1.3],
];

// how far a chord is pulled inside the line between its arms
const BOW = 0.85;
const KNOT = '#5b8ff0';

/** Drawing coordinates to stage coordinates. */
function camera(view: View, lift: number, radius: number, w: number, h: number): Camera {
  const theta = view.at / radius;
  const beta = -(theta + Math.PI / 2);
  const cos = Math.cos(beta), sin = Math.sin(beta);
  const a = view.scale * cos, b = view.scale * sin;
  const c = -view.scale * sin, d = view.scale * cos;
  const px = radius * Math.cos(theta), py = radius * Math.sin(theta);
  return {
    a, b, c, d,
    e: w / 2 - (a * px + c * py),
    f: h * HORIZON + lift - (b * px + d * py),
  };
}

const toStage = (m: Camera, x: number, y: number) =>
  [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f] as const;

interface Box { x0: number; y0: number; x1: number; y1: number }

const overlaps = (a: Box, b: Box) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Whether a line passes through a box. Liang-Barsky. */
function through(box: Box, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = x1 - x0, dy = y1 - y0;
  let from = 0, to = 1;
  const edges: [number, number][] = [
    [-dx, x0 - box.x0], [dx, box.x1 - x0], [-dy, y0 - box.y0], [dy, box.y1 - y0],
  ];
  for (const [p, q] of edges) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > to) return false; if (t > from) from = t; }
    else { if (t < from) return false; if (t < to) to = t; }
  }
  return true;
}

/** The inverse of the camera. */
function toDrawing(m: Camera, sx: number, sy: number) {
  const det = m.a * m.d - m.b * m.c;
  const dx = sx - m.e, dy = sy - m.f;
  return [(m.d * dx - m.c * dy) / det, (m.a * dy - m.b * dx) / det] as const;
}

export function Viewer({
  data, colours, palette, outlines, dots, events, onHover, onPick, picked, marks, ribbons,
  interior,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<
    { px: number; py: number; at: number; offset: number } | null>(null);
  const [, repaint] = useState(0);
  const redraw = () => repaint((n) => n + 1);

  const { coords, pairs, knots, layout, sequence } = data;
  const count = layout.count;
  const length = layout.panels[0].width;

  // from the arc the strand covers, not length / 2pi, since the ring is left open
  const radius = useMemo(() => {
    const angleAt = (position: number) =>
      Math.atan2(coords[(position - 1) * 3 + 1], coords[(position - 1) * 3]);
    const turn = (angleAt(count) - angleAt(1) + 4 * Math.PI) % (2 * Math.PI);
    return length / (turn > 0 ? turn : 2 * Math.PI);
  }, [coords, count, length]);
  const viewRef = useRef<View>({ at: 0, scale: 1, offset: 0 });
  const liftRef = useRef(0);

  // how far structures reach out from the strand, slice by slice
  const profile = useMemo(() => {
    const out = new Float32Array(BUCKETS);
    for (let i = 0; i < count; i++) {
      const x = coords[i * 3], y = coords[i * 3 + 1];
      const angle = (Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI);
      const slice = Math.min(BUCKETS - 1, Math.floor((angle / (2 * Math.PI)) * BUCKETS));
      const reach = Math.hypot(x, y) - radius;
      if (reach > out[slice]) out[slice] = reach;
    }
    return out;
  }, [coords, count, radius]);

  // and how far anything dips inside it
  const hollow = useMemo(() => {
    const out = new Float32Array(BUCKETS);
    for (let i = 0; i < count; i++) {
      const x = coords[i * 3], y = coords[i * 3 + 1];
      const angle = (Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI);
      const slice = Math.min(BUCKETS - 1, Math.floor((angle / (2 * Math.PI)) * BUCKETS));
      const dip = radius - Math.hypot(x, y);
      if (dip > out[slice]) out[slice] = dip;
    }
    return out;
  }, [coords, count, radius]);

  // a step between two distant neighbours follows the ring instead of cutting across it
  const backbone = useMemo(() => {
    const path = new Path2D();
    const far = layout.spacing * 3;
    const polar = (i: number) => {
      const x = coords[i * 3], y = coords[i * 3 + 1];
      return [Math.hypot(x, y), Math.atan2(y, x)] as const;
    };

    path.moveTo(coords[0], coords[1]);

    for (let i = 1; i < count; i++) {
      const next = i;
      const o = next * 3;
      const dx = coords[o] - coords[(i - 1) * 3];
      const dy = coords[o + 1] - coords[(i - 1) * 3 + 1];
      if (Math.hypot(dx, dy) <= far) { path.lineTo(coords[o], coords[o + 1]); continue; }

      const [r0, a0] = polar(i - 1);
      const [r1, rawA1] = polar(next);
      let a1 = rawA1;
      while (a1 - a0 > Math.PI) a1 -= 2 * Math.PI;
      while (a0 - a1 > Math.PI) a1 += 2 * Math.PI;
      const pieces = Math.min(60, Math.ceil((Math.abs(a1 - a0) * radius) / far));
      for (let k = 1; k <= pieces; k++) {
        const t = k / pieces;
        const r = r0 + (r1 - r0) * t, a = a0 + (a1 - a0) * t;
        path.lineTo(r * Math.cos(a), r * Math.sin(a));
      }
    }
    return path;
  }, [coords, count, layout.spacing, radius]);

  // Each contact is a band: along the ring over one arm, across the middle, back along the
  // other. The dip is cos(half the turn between the arms), so short contacts keep to the rim.
  const contactPaths = useMemo(() => {
    if (!ribbons) return null;
    const angleOf = (position: number) => {
      const o = (Math.min(Math.max(position, 1), count) - 1) * 3;
      return Math.atan2(coords[o + 1], coords[o]);
    };

    const shorter = shorterTurn;
    const paths = new Map<string, Path2D>();
    for (const contact of ribbons) {

      const band = contact.both ? 'both' : contact.source;
      const path = paths.get(band) ?? new Path2D();
      paths.set(band, path);
      const p = angleOf(contact.a1);
      const q = p + shorter(p, angleOf(contact.a2));
      const r = angleOf(contact.b1);
      const t = r + shorter(r, angleOf(contact.b2));
      const on = (angle: number) =>
        [radius * Math.cos(angle), radius * Math.sin(angle)] as const;
      const [qx, qy] = on(q), [rx, ry] = on(r), [tx, ty] = on(t), [px, py] = on(p);
      const across = Math.abs(shorter((p + q) / 2, (r + t) / 2));
      const pull = Math.max(BOW * Math.cos(across / 2), 0);
      path.moveTo(px, py);
      path.arc(0, 0, radius, p, q, q < p);
      path.bezierCurveTo(qx * pull, qy * pull, rx * pull, ry * pull, rx, ry);
      path.arc(0, 0, radius, r, t, t < r);
      path.bezierCurveTo(tx * pull, ty * pull, px * pull, py * pull, px, py);
      path.closePath();
    }
    return paths;
  }, [ribbons, coords, count, radius]);

  const pairPath = useMemo(() => {
    const path = new Path2D();
    for (let k = 0; k < pairs.length; k += 2) {
      const a = pairs[k] * 3, b = pairs[k + 1] * 3;
      path.moveTo(coords[a], coords[a + 1]);
      path.lineTo(coords[b], coords[b + 1]);
    }
    return path;
  }, [coords, pairs]);

  const knotPath = useMemo(() => {
    const path = new Path2D();
    for (let k = 0; k < knots.length; k += 2) {
      const a = knots[k] * 3, b = knots[k + 1] * 3;
      path.moveTo(coords[a], coords[a + 1]);
      path.lineTo(coords[b], coords[b + 1]);
    }
    return path;
  }, [coords, knots]);

  const dotPaths = useMemo(() => {
    const r = layout.spacing * DOT;
    const paths = dots.map(() => new Path2D());
    for (let i = 0; i < colours.length; i++) {
      const o = i * 3;
      paths[colours[i]].moveTo(coords[o] + r, coords[o + 1]);
      paths[colours[i]].arc(coords[o], coords[o + 1], r, 0, Math.PI * 2);
    }
    return paths;
  }, [coords, colours, dots, layout.spacing]);

  // where the strand starts on the circle and how far it reaches
  const arc = useMemo(() => {
    const at = (position: number) => {
      const o = (position - 1) * 3;
      return Math.atan2(coords[o + 1], coords[o]);
    };
    const from = at(1);
    const turn = (at(count) - from + 4 * Math.PI) % (2 * Math.PI);
    return { from, span: turn > 0 ? turn : 2 * Math.PI };
  }, [coords, count]);

  /** Where a genome position lies along the strand. */
  function arcOf(position: number): number {
    const o = (Math.min(Math.max(position, 1), count) - 1) * 3;
    const angle = Math.atan2(coords[o + 1], coords[o]);
    return (arc.from + ((angle - arc.from + 4 * Math.PI) % (2 * Math.PI))) * radius;
  }

  /** The reverse: where the camera stands, as a share of the strand. */
  function shareOf(at: number): number {
    const turned = (at / radius - arc.from + 4 * Math.PI) % (2 * Math.PI);
    return Math.max(0, Math.min(1, turned / arc.span));
  }

  /** Lines on the stage, four numbers each, for keeping numbers off them. */
  function linesOn(
    m: Camera, seen: number[], seenX: number[], seenY: number[], w: number, h: number,
  ): number[] {
    const lines: number[] = [];
    for (let k = 0; k + 1 < seen.length; k++) {
      if (seen[k + 1] !== seen[k] + 1) continue;
      lines.push(seenX[k], seenY[k], seenX[k + 1], seenY[k + 1]);
    }
    const margin = 240;
    const add = (list: Int32Array) => {
      for (let k = 0; k < list.length; k += 2) {
        const a = list[k] * 3, b = list[k + 1] * 3;
        const [ax, ay] = toStage(m, coords[a], coords[a + 1]);
        const [bx, by] = toStage(m, coords[b], coords[b + 1]);
        if (Math.max(ax, bx) < -margin || Math.min(ax, bx) > w + margin) continue;
        if (Math.max(ay, by) < -margin || Math.min(ay, by) > h + margin) continue;
        lines.push(ax, ay, bx, by);
      }
    };
    add(pairs);
    add(knots);
    return lines;
  }

  /**
   * Position numbers, every tenth, pushed out along the normal and turned aside until they
   * clear the nucleotides, the strand, the bonds and the numbers already placed.
   */
  function label(
    ctx: CanvasRenderingContext2D, m: Camera,
    seen: number[], seenX: number[], seenY: number[], lines: number[],
    r: number, w: number, h: number,
  ) {
    const size = r * 0.8;
    ctx.font = `400 ${size.toFixed(1)}px 'IBM Plex Mono', monospace`;
    ctx.fillStyle = '#82858e';
    const placed: Box[] = [];

    const rings = [r + size * 0.75, r + size * 1.4, r + size * 2.6];

    for (let k = 0; k < seen.length; k++) {
      const i = seen[k];
      if ((i + 1) % 10 !== 0) continue;
      const text = String(i + 1);
      const half = ctx.measureText(text).width / 2 + size * 0.3;
      const tall = size * 0.75;

      const back = (i + count - 1) % count, ahead = (i + 1) % count;
      const [bx, by] = toStage(m, coords[back * 3], coords[back * 3 + 1]);
      const [fx, fy] = toStage(m, coords[ahead * 3], coords[ahead * 3 + 1]);
      let nx = -(fy - by), ny = fx - bx;
      const reach = Math.hypot(nx, ny) || 1;
      nx /= reach; ny /= reach;

      const near = 5 * r;
      let cx = 0, cy = 0, taken = 0;
      for (let j = 0; j < seenX.length; j++) {
        if (Math.abs(seenX[j] - seenX[k]) > near || Math.abs(seenY[j] - seenY[k]) > near) {
          continue;
        }
        cx += seenX[j]; cy += seenY[j]; taken++;
      }
      if (taken && (seenX[k] - cx / taken) * nx + (seenY[k] - cy / taken) * ny < 0) {
        nx = -nx; ny = -ny;
      }

      let written = false;
      for (const reachOut of rings) {
        for (let turn = 0; turn <= 6 && !written; turn++) {
        for (const side of turn === 0 ? [1] : [1, -1]) {
          const angle = side * turn * (Math.PI / 6);
          const cos = Math.cos(angle), sin = Math.sin(angle);
          const dx = nx * cos - ny * sin, dy = nx * sin + ny * cos;
          const lx = seenX[k] + dx * reachOut, ly = seenY[k] + dy * reachOut;
          const box = { x0: lx - half, y0: ly - tall, x1: lx + half, y1: ly + tall };
          if (box.x0 < 0 || box.x1 > w || box.y0 < 0 || box.y1 > h) continue;

          let free = true;
          for (let j = 0; j < seenX.length && free; j++) {
            if (Math.abs(seenX[j] - lx) < half + r && Math.abs(seenY[j] - ly) < tall + r) {
              free = false;
            }
          }
          for (let j = 0; j < placed.length && free; j++) {
            if (overlaps(box, placed[j])) free = false;
          }
          for (let j = 0; j < lines.length && free; j += 4) {
            if (through(box, lines[j], lines[j + 1], lines[j + 2], lines[j + 3])) {
              free = false;
            }
          }
          if (!free) continue;

          ctx.fillText(text, lx, ly);
          placed.push(box);
          written = true;
          break;
        }
        }
        if (written) break;
      }
    }
  }

  const stageHeight = () => (canvasRef.current?.clientHeight ?? 0) - MINIMAP;

  /** The zoom at which the whole ring fits. */
  function widest(): number {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const reach = radius + layout.panels[0].above;
    return Math.min(canvas.clientWidth, stageHeight()) / (2.1 * reach);
  }

  function whole() {
    viewRef.current.scale = widest();
    redraw();
  }

  /** How far structures reach out over the stretch on screen. */
  function reachHere(view: View): number {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const span = canvas.clientWidth / view.scale;
    const first = (view.at - span / 2) / length * BUCKETS;
    const last = (view.at + span / 2) / length * BUCKETS;
    let reach = 0;
    for (let k = Math.floor(first); k <= Math.ceil(last); k++) {
      const value = profile[((k % BUCKETS) + BUCKETS) % BUCKETS];
      if (value > reach) reach = value;
    }
    return reach;
  }

  /** How deep anything on screen reaches inside the ring. */
  function dipHere(view: View): number {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const span = canvas.clientWidth / view.scale;
    const first = (view.at - span / 2) / length * BUCKETS;
    const last = (view.at + span / 2) / length * BUCKETS;
    let dip = 0;
    for (let k = Math.floor(first); k <= Math.ceil(last); k++) {
      const value = hollow[((k % BUCKETS) + BUCKETS) % BUCKETS];
      if (value > dip) dip = value;
    }
    return dip;
  }

  /** How far the view may be nudged up and down. */
  function allowance(view: View): { up: number; down: number } {
    const up = Math.max(0, view.scale * reachHere(view) - stageHeight() * 0.75);
    if (interior) {
      return { up, down: view.scale * radius * INTERIOR + stageHeight() * 0.08 };
    }
    return {
      up,
      down: Math.max(0, view.scale * dipHere(view) - stageHeight() * (1 - HORIZON)),
    };
  }

  /** Hold the camera inside the genome, and its nudge inside the allowance. */
  function settle(view: View) {
    view.at = Math.max(arc.from * radius,
                       Math.min((arc.from + arc.span) * radius, view.at));
    if (view.scale <= widest() * 1.001) { view.offset = 0; return; }
    const room = allowance(view);
    view.offset = Math.max(-room.down, Math.min(room.up, view.offset));
  }

  /** Where the strand sits, from what is on screen. Pulled right out, the ring is centred. */
  function heightOf(view: View): number {
    const h = stageHeight();
    if (view.scale <= widest() * 1.001) return h * (0.5 - HORIZON) - view.scale * radius;

    const band = view.scale * reachHere(view);
    const margin = h * 0.08;
    const strand = band + 2 * margin <= h ? (h + band) / 2 : h - margin;
    return strand - h * HORIZON + view.offset;
  }

  function zoomBy(factor: number) {
    const view = viewRef.current;

    // at most sixty pixels to a nucleotide
    const closest = 72 / layout.spacing;
    view.scale = Math.min(closest, Math.max(widest(), view.scale * factor));

    settle(view);
    redraw();
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const frame = requestAnimationFrame(() => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth, full = canvas.clientHeight, h = full - MINIMAP;
      if (canvas.width !== w * ratio || canvas.height !== full * ratio) {
        canvas.width = w * ratio;
        canvas.height = full * ratio;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const view = viewRef.current;

      const wanted = heightOf(view);
      const settled = Math.abs(wanted - liftRef.current) < 0.5;
      liftRef.current = settled ? wanted : liftRef.current + (wanted - liftRef.current) * 0.2;
      const m = camera(view, liftRef.current, radius, w, h);
      const perNucleotide = view.scale * layout.spacing;
      if (!settled) redraw();

      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, full);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.clip();

      ctx.setTransform(ratio * m.a, ratio * m.b, ratio * m.c, ratio * m.d,
                       ratio * m.e, ratio * m.f);

      if (contactPaths) {
        ctx.save();
        for (const [source, hue, fill, edge, width] of INK) {
          const path = contactPaths.get(source);
          if (!path) continue;
          ctx.fillStyle = `rgba(${hue}, ${fill})`;
          ctx.fill(path);

          ctx.strokeStyle = `rgba(${hue}, ${edge})`;
          ctx.lineWidth = width / view.scale;
          ctx.stroke(path);
        }
        ctx.restore();
      }

      ctx.strokeStyle = BOND;
      ctx.lineWidth = 0.9 / view.scale;
      ctx.stroke(pairPath);

      // pseudoknot pairs thin out with the zoom, or they dominate the whole ring
      const knotWidth = Math.max(0.5, Math.min(1.4, perNucleotide * 0.3));
      ctx.save();
      ctx.strokeStyle = KNOT;
      ctx.lineWidth = knotWidth / view.scale;
      ctx.setLineDash([(4 + 3 * knotWidth) / view.scale, (3 + 2 * knotWidth) / view.scale]);
      ctx.stroke(knotPath);
      ctx.restore();

      ctx.strokeStyle = BACKBONE;
      ctx.lineWidth = 1.1 / view.scale;
      ctx.stroke(backbone);

      if (perNucleotide < DETAIL) {
        dotPaths.forEach((path, index) => {

          ctx.fillStyle = dots[index];
          ctx.fill(path);
        });
      } else {
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

        const solid = perNucleotide < SOLID;
        const r = perNucleotide * CIRCLE;
        ctx.lineWidth = Math.max(1, perNucleotide * 0.05);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const seen: number[] = [], seenX: number[] = [], seenY: number[] = [];

        for (let i = 0; i < count; i++) {
          const [sx, sy] = toStage(m, coords[i * 3], coords[i * 3 + 1]);
          if (sx < -r || sx > w + r || sy < -r || sy > h + r) continue;
          seen.push(i); seenX.push(sx); seenY.push(sy);

          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fillStyle = solid ? dots[colours[i]] : palette[colours[i]];
          ctx.fill();
          if (!solid) {
            ctx.strokeStyle = outlines[colours[i]];
            ctx.stroke();
          }

          if (perNucleotide >= LETTERS) {
            ctx.fillStyle = '#262730';
            ctx.font = `500 ${(r * 1.45).toFixed(1)}px 'IBM Plex Mono', monospace`;
            ctx.fillText(String.fromCharCode(sequence[i]), sx, sy + r * 0.06);
          }
        }

        if (perNucleotide >= NUMBERS) {
          label(ctx, m, seen, seenX, seenY, linesOn(m, seen, seenX, seenY, w, h), r, w, h);
        }
      }

      if (picked !== null && picked >= 1 && picked <= count) {
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        const [sx, sy] = toStage(m, coords[(picked - 1) * 3], coords[(picked - 1) * 3 + 1]);
        const ring = Math.max(8.5, perNucleotide * CIRCLE * 1.7);
        ctx.beginPath();
        ctx.arc(sx, sy, ring, 0, Math.PI * 2);
        ctx.strokeStyle = '#fcfcfd';
        ctx.lineWidth = 3.5;
        ctx.stroke();
        ctx.strokeStyle = '#262730';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();

      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, h, w, MINIMAP);
      ctx.strokeStyle = '#dcdfe5';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h + 0.5);
      ctx.lineTo(w, h + 0.5);
      ctx.stroke();

      const bars = new Float32Array(w);
      for (let i = 0; i < count; i++) {
        const column = Math.min(w - 1, Math.floor((i / count) * w));
        if (events[i] > bars[column]) bars[column] = events[i];
      }
      const tallest = Math.max(1, ...bars);
      ctx.fillStyle = '#8b8e97';
      ctx.font = '12px \'IBM Plex Sans\', system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('event density', 12, h + 6);

      ctx.fillStyle = '#dd6e92';
      for (let column = 0; column < w; column++) {
        if (!bars[column]) continue;
        const bar = (bars[column] / tallest) * (MINIMAP - 29);
        ctx.fillRect(column, h + MINIMAP - 5 - bar, 1, bar);
      }

      for (const mark of marks) {
        const column = Math.min(w - 1, Math.floor(((mark.pos - 1) / count) * w));
        ctx.fillStyle = mark.colour;
        ctx.fillRect(column, h + 23, 2, 8);
      }

      const here = shareOf(view.at) * w;
      ctx.strokeStyle = '#262730';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(here + 0.5, h + 4);
      ctx.lineTo(here + 0.5, h + MINIMAP - 4);
      ctx.stroke();
    });
    return () => cancelAnimationFrame(frame);
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => redraw());
    watch.observe(canvas);
    return () => watch.disconnect();
    /* eslint-disable-next-line */
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // first nucleotide at the left edge, not in the middle
    const scale = stageHeight() / 2600;
    viewRef.current = {
      at: arcOf(1) + (canvas.clientWidth / 2 - EDGE) / scale, scale, offset: 0,
    };
    settle(viewRef.current);
    liftRef.current = heightOf(viewRef.current);
    redraw();
    /* eslint-disable-next-line */
  }, [layout]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const travel = (by: number) => {
      const view = viewRef.current;
      view.at += by;
      settle(view);
      redraw();
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) { zoomBy(Math.exp(-e.deltaY * 0.01)); return; }

      travel((e.deltaY + e.deltaX) / viewRef.current.scale);
    };

    const onKey = (e: KeyboardEvent) => {
      const far = (e.shiftKey ? 600 : 120) / viewRef.current.scale;
      if (e.key === 'ArrowRight') travel(far);
      else if (e.key === 'ArrowLeft') travel(-far);
      else if (e.key === 'ArrowUp') zoomBy(1.4);
      else if (e.key === 'ArrowDown') zoomBy(1 / 1.4);
      else if (e.key === '+' || e.key === '=') zoomBy(1.4);
      else if (e.key === '-') zoomBy(1 / 1.4);
      else if (e.key === '0') whole();
      else return;
      e.preventDefault();
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    return () => {
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
    };
    /* eslint-disable-next-line */
  }, [layout]);

  function nearest(clientX: number, clientY: number): number | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const box = canvas.getBoundingClientRect();
    const view = viewRef.current;
    const m = camera(view, liftRef.current, radius, canvas.clientWidth, stageHeight());
    const [wx, wy] = toDrawing(m, clientX - box.left, clientY - box.top);

    let best = -1;
    let bestDistance = (layout.spacing * 1.2) ** 2;
    for (let i = 0; i < count; i++) {
      const dx = coords[i * 3] - wx, dy = coords[i * 3 + 1] - wy;
      const d = dx * dx + dy * dy;
      if (d < bestDistance) { bestDistance = d; best = i; }
    }
    return best < 0 ? null : best + 1;
  }

  return (
    <div className="stage">
      <canvas
        ref={canvasRef}
        className="viewer"
        onPointerDown={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          if (e.clientY - box.top > stageHeight()) {
            const share = (e.clientX - box.left) / e.currentTarget.clientWidth;
            viewRef.current.at = arcOf(Math.max(1, Math.round(share * count)));
            settle(viewRef.current);
            redraw();
            return;
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            px: e.clientX, py: e.clientY,
            at: viewRef.current.at, offset: viewRef.current.offset,
          };
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (drag) {
            const view = viewRef.current;
            view.at = drag.at + (drag.px - e.clientX) / view.scale;
            settle(view);
            const room = allowance(view);
            view.offset = Math.max(-room.down,
                                   Math.min(room.up, drag.offset + (e.clientY - drag.py)));
            redraw();
            return;
          }
          const box = e.currentTarget.getBoundingClientRect();
          if (e.clientY - box.top > stageHeight()) { onHover(null); return; }
          onHover(nearest(e.clientX, e.clientY));
        }}
        onPointerUp={(e) => {

          const drag = dragRef.current;
          dragRef.current = null;
          if (!drag) return;
          if (Math.hypot(e.clientX - drag.px, e.clientY - drag.py) > 4) return;
          const box = e.currentTarget.getBoundingClientRect();
          if (e.clientY - box.top > stageHeight()) return;
          onPick(nearest(e.clientX, e.clientY));
        }}
        onPointerLeave={() => { dragRef.current = null; onHover(null); }}
        onDoubleClick={whole}
      />
      <div className="controls mono">
        <button onClick={() => zoomBy(1.6)}>+</button>
        <button onClick={() => zoomBy(1 / 1.6)}>−</button>
        <button onClick={whole}>ring</button>
      </div>
    </div>
  );
}
