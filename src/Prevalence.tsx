import { useEffect, useMemo, useRef, useState } from 'react';
import type { Prevalence as Data } from './dataset';

// pixels: the bars of sequences per month, above the stack
const STRIP = 65;
const PAD = { left: 58, right: 17, top: 12, bottom: 31 };

// a band this tall carries its name
const INSIDE = 18;

// how far the bands not under the pointer step back
const DIM = 0.66;
const PAPER = '#fcfcfd';
const LINE = '#dcdfe5';
const INK = '#262730';
const SOFT = '#6b7682';

// one ramp, so the stack reads bottom to top as time
const RAMP = ['#9dbdd6', '#76abc0', '#73b3a2', '#9cc08c', '#cfc583',
              '#dfa97f', '#d58b8b', '#c38aae', '#a98cc8', '#8f9ad2'];

function ramp(at: number): string {
  const x = Math.max(0, Math.min(1, at)) * (RAMP.length - 1);
  const i = Math.min(RAMP.length - 2, Math.floor(x)), f = x - i;
  const a = RAMP[i].match(/\w\w/g)!.map((h) => parseInt(h, 16));
  const b = RAMP[i + 1].match(/\w\w/g)!.map((h) => parseInt(h, 16));
  const mix = a.map((v, k) => Math.round(v + (b[k] - v) * f));
  return `rgb(${mix[0]}, ${mix[1]}, ${mix[2]})`;
}

const darker = (colour: string, by = 0.72) => {
  const [r, g, b] = colour.match(/\d+/g)!.map(Number);
  return `rgb(${Math.round(r * by)}, ${Math.round(g * by)}, ${Math.round(b * by)})`;
};

// "2021-04" as "Apr 2021", the year alone for a January
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (key: string) => `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(0, 4)}`;

export function Prevalence({ data }: { data: Data }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [on, setOn] = useState<number | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  // cumulative share per band per month
  const tops = useMemo(() => {
    const out: number[][] = [];
    for (let month = 0; month < data.months.length; month++) {
      const column: number[] = [];
      let sum = 0;
      for (const band of data.bands) { sum += band.shares[month]; column.push(sum); }
      out.push(column);
    }
    return out;
  }, [data]);

  const colours = useMemo(
    () => data.bands.map((_, i) => ramp(i / Math.max(1, data.bands.length - 1))),
    [data],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const watch = new ResizeObserver(() => {
      setSize({ w: canvas.clientWidth, h: canvas.clientHeight });
    });
    watch.observe(canvas);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.w || !size.h) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(size.w * ratio);
    canvas.height = Math.round(size.h * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, size.w, size.h);

    const months = data.months.length;
    const plotLeft = PAD.left, plotRight = size.w - PAD.right;
    const wide = plotRight - plotLeft;
    const stackTop = PAD.top + STRIP + 22;
    const stackLow = size.h - PAD.bottom;
    const tall = stackLow - stackTop;
    if (wide <= 0 || tall <= 0) return;
    const x = (month: number) => plotLeft + (months === 1 ? 0 : (month / (months - 1)) * wide);
    const y = (share: number) => stackLow - (share / 100) * tall;

    // sequencing effort spans four orders of magnitude, so the bars are on a log scale
    const most = Math.max(...data.sequences, 1);
    const bar = (value: number) =>
      value <= 0 ? 0 : (Math.log10(value) / Math.log10(most)) * STRIP;
    ctx.fillStyle = '#cfd4db';
    const step = Math.max(1, wide / months);
    for (let month = 0; month < months; month++) {
      const height = bar(data.sequences[month]);
      ctx.fillRect(x(month) - step * 0.35, PAD.top + STRIP - height,
                   Math.max(1, step * 0.7), height);
    }
    ctx.fillStyle = SOFT;
    ctx.font = '12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('genomes sequenced per month (log scale)', plotLeft, PAD.top);

    for (let band = 0; band < data.bands.length; band++) {
      ctx.globalAlpha = on === null || on === band ? 1 : DIM;
      ctx.beginPath();
      ctx.moveTo(x(0), y(band === 0 ? 0 : tops[0][band - 1]));
      for (let month = 0; month < months; month++) ctx.lineTo(x(month), y(tops[month][band]));
      for (let month = months - 1; month >= 0; month--) {
        ctx.lineTo(x(month), y(band === 0 ? 0 : tops[month][band - 1]));
      }
      ctx.closePath();
      ctx.fillStyle = colours[band];
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    for (let band = 0; band < data.bands.length; band++) {

      if (data.bands[band].merged) continue;
      ctx.globalAlpha = on === null || on === band ? 1 : (DIM + 1) / 2;
      let best = -1, room = 0;
      for (let month = 0; month < months; month++) {
        const height = ((tops[month][band] - (band === 0 ? 0 : tops[month][band - 1])) / 100)
          * tall;
        if (height > room) { room = height; best = month; }
      }
      if (room < INSIDE || best < 0) continue;
      const name = data.bands[band].name;
      const half = ctx.measureText(name).width / 2;
      const px = Math.min(plotRight - half - 2, Math.max(plotLeft + half + 2, x(best)));
      const py = (y(tops[best][band]) + y(band === 0 ? 0 : tops[best][band - 1])) / 2;
      ctx.fillStyle = darker(colours[band], 0.42);
      ctx.fillText(name, px, py);
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft - 0.5, stackTop);
    ctx.lineTo(plotLeft - 0.5, stackLow + 0.5);
    ctx.lineTo(plotRight, stackLow + 0.5);
    ctx.stroke();
    ctx.fillStyle = SOFT;
    ctx.font = '12px Inter, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const share of [0, 25, 50, 75, 100]) {
      ctx.fillText(`${share}%`, plotLeft - 8, y(share));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let month = 0; month < months; month++) {
      const key = data.months[month];
      if (!key.endsWith('-01') && month !== 0) continue;
      ctx.fillText(month === 0 ? monthName(key) : key.slice(0, 4), x(month), stackLow + 8);
    }

    if (at !== null && at >= 0 && at < months) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x(at) + 0.5, stackTop);
      ctx.lineTo(x(at) + 0.5, stackLow);
      ctx.stroke();
    }
  }, [data, tops, colours, size, at, on]);

  const month = at !== null && at >= 0 && at < data.months.length ? at : null;
  const column = month === null ? [] : data.bands
    .map((band, i) => ({ band, share: band.shares[month], colour: colours[i] }))
    .filter((row) => row.share >= 0.5)
    .sort((a, b) => b.share - a.share)
    .slice(0, 6);

  return (
    <div className="prevalence">
      <canvas
        ref={canvasRef}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const wide = box.width - PAD.left - PAD.right;
          const across = (e.clientX - box.left - PAD.left) / Math.max(1, wide);
          const months = data.months.length;
          const month = Math.max(0, Math.min(months - 1, Math.round(across * (months - 1))));
          setAt(month);

          const stackTop = PAD.top + STRIP + 22;
          const stackLow = box.height - PAD.bottom;

          // read the stack upwards until a top passes the pointer
          const share = ((stackLow - (e.clientY - box.top)) / (stackLow - stackTop)) * 100;
          if (share < 0 || share > 100) { setOn(null); return; }
          const found = tops[month].findIndex((top) => top >= share);
          setOn(found < 0 ? null : found);
        }}
        onPointerLeave={() => { setAt(null); setOn(null); }}
      />
      {month !== null && (
        <div className="float panel prevalence-panel">
          {on !== null ? (
            <>
              <h2><i style={{ background: colours[on] }} />{data.bands[on].name}</h2>
              <p className="muted">
                {monthName(data.months[month])}: {data.bands[on].shares[month].toFixed(1)}%
                of {data.sequences[month].toLocaleString()} genomes
              </p>
              <p className="muted">
                Largest share in any month {data.bands[on].peak.toFixed(0)}%.
                {data.bands[on].merged
                  ? ` ${data.bands[on].codes.length} clades that never reached `
                    + `${data.minPeak}% on their own.`
                  : data.bands[on].codes.length > 1
                    ? ` Clades ${data.bands[on].codes.join(', ')}.` : ''}
              </p>
            </>
          ) : (
            <>
              <h2>{monthName(data.months[month])}</h2>
              <p className="muted mono">
                {data.sequences[month].toLocaleString()} genomes sequenced
              </p>
              <ul className="column">
                {column.map((row) => (
                  <li key={row.band.name}>
                    <i style={{ background: row.colour }} />
                    <span>{row.band.name}</span>
                    <b className="mono">{row.share.toFixed(0)}%</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </div>
  );
}
