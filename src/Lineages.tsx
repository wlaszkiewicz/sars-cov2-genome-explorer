import { useMemo, useState } from 'react';
import type { Lineage } from './dataset';

interface Props {
  lineages: Lineage[];
  picked: string | null;
  onPick: (path: string | null) => void;
}

// children drawn at once
const SHOWN = 15;

// rows the drawing may take before the rest is folded away
const ROWS = 18;

// the space a row is given, and the box that takes the pointer
const ROW = 32;
const HIT = 23;

// where the node on the left sits, and each generation under it
const ROOT = 150;
const COLUMN = [330, 580, 830];
const WIDE = 1040;

// children drawn under one node, and the rows below which two generations are too few
const UNDER = 4;
const THIN = 9;

// size of the names, and of what stands under them
const NAME = 11.5;
const SUB = 10;

/** Where a run of text ends. The face is monospaced, six tenths of its size per character. */
const after = (text: string, size: number) => text.length * size * 0.6;
const DOT = 3.5;
const APART = '\u00a7recombinant';

// highest ECDC category held: 268 lineages reached VOC, 156 VOI, 11 VUM, 77 never listed.
// Ordered, so one ramp rather than four hues.
const CATEGORIES = ['VOC', 'VOI', 'VUM'];
const CATEGORY_HUE: Record<string, string> = {
  VOC: '#1d5d88', VOI: '#318dca', VUM: '#7cb4d9',
};
const PLAIN = '#b7bac2';

function childrenOf(lineages: Lineage[]): Map<string | null, Lineage[]> {
  const out = new Map<string | null, Lineage[]>();
  for (const node of lineages) {
    const here = out.get(node.parent);
    if (here) here.push(node); else out.set(node.parent, [node]);
  }
  for (const here of out.values()) {
    here.sort((a, b) => b.sequences - a.sequences || a.name.localeCompare(b.name));
  }
  return out;
}

/** Lineages under a node, counted once. */
function sizeOf(children: Map<string | null, Lineage[]>, path: string | null): number {
  let total = 0;
  for (const child of children.get(path) ?? []) {
    total += (child.recorded ? 1 : 0) + sizeOf(children, child.path);
  }
  return total;
}

export function Lineages({ lineages, picked, onPick }: Props) {
  const [root, setRoot] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);

  const byPath = useMemo(
    () => new Map(lineages.map((node) => [node.path, node])), [lineages]);
  const children = useMemo(() => childrenOf(lineages), [lineages]);
  const below = useMemo(() => {
    const out = new Map<string, number>();
    for (const node of lineages) out.set(node.path, sizeOf(children, node.path));
    return out;
  }, [lineages, children]);

  const found = useMemo(() => {
    const wanted = query.trim().toLowerCase();
    if (!wanted) return [];
    return lineages
      .filter((node) => node.recorded && node.name.toLowerCase().includes(wanted))
      .sort((a, b) => b.sequences - a.sequences)
      .slice(0, 8);
  }, [lineages, query]);

  // each lineage carries its own category; nothing is passed up, or every branch near a
  // root would turn VOC
  const peakOf = useMemo(
    () => new Map(lineages
      .filter((node) => node.peak)
      .map((node) => [node.path, node.peak as string])),
    [lineages]);

  const hueOf = (path: string) => CATEGORY_HUE[peakOf.get(path) ?? ''] ?? PLAIN;

  const here = root === null || root === APART ? null : byPath.get(root) ?? null;

  // recombinants have two parents, so each X root heads its own subtree
  const forest = children.get(null) ?? [];
  const kids = root === APART
    ? forest.filter((node) => node.path.startsWith('X'))
    : root === null
      ? forest.filter((node) => !node.path.startsWith('X'))
      : children.get(root) ?? [];

  // a child takes a row per grandchild, so what fits is a count of rows, not of children
  const drawn = useMemo(() => {
    if (all) return kids;
    const out: Lineage[] = [];
    let rows = 0;
    for (const node of kids.slice(0, SHOWN)) {
      const takes = Math.max(1, Math.min(UNDER, (children.get(node.path) ?? []).length));
      if (out.length && rows + takes > ROWS) break;
      out.push(node);
      rows += takes;
    }
    return out;
  }, [kids, all, children]);
  const folded = kids.length - drawn.length;
  const apart = root === null ? forest.filter((node) => node.path.startsWith('X')) : [];

  /** Where each node stands. Two generations where the branches are broad, three where not. */
  const laid = useMemo(() => {
    const place = (deep: number) => {
      const out: {
        node: Lineage | null; depth: number; y: number; parent: string | null;
        more: number; opens: boolean;
      }[] = [];
      let row = 0;
      const walk = (list: Lineage[], depth: number, parent: string | null) => {
        for (const node of list) {
          const kids = children.get(node.path) ?? [];
          const shown = depth < deep ? kids.slice(0, UNDER) : [];
          const entry = {
            node,
            depth,
            y: 0,
            parent,
            more: kids.length - shown.length,
            opens: kids.length > 0,
          };
          out.push(entry);
          if (shown.length) {
            const first = row;
            walk(shown, depth + 1, node.path);

            // siblings that did not fit take a row of their own
            if (entry.more > 0) {
              out.push({
                node: null,
                depth: depth + 1,
                y: (row + 0.5) * ROW,
                parent: node.path,
                more: entry.more,
                opens: false,
              });
              row += 1;
            }
            entry.y = ((first + row) / 2) * ROW;
          } else {
            entry.y = (row + 0.5) * ROW;
            row += 1;
          }
        }
      };
      walk(drawn, 1, null);
      return { out, rows: row };
    };

    const two = place(2);
    return two.rows >= THIN ? two : place(3);
  }, [drawn, children]);

  // the chevron the note points at: the first past the top column with room beside it
  const opener = useMemo(
    () => laid.out.find((entry) => entry.node && entry.opens && entry.depth > 1) ?? null,
    [laid]);

  const atY = useMemo(() => {
    const out = new Map<string, number>();
    for (const entry of laid.out) if (entry.node) out.set(entry.node.path, entry.y);
    return out;
  }, [laid]);

  const used = laid.rows;

  // the way back: every ancestor of the node on the left
  const trail = useMemo(() => {
    const out: (Lineage | null | 'apart')[] = [null];
    if (root === APART) { out.push('apart'); return out; }
    if (!here) return out;
    const steps = here.path.split('.');
    for (let depth = 1; depth <= steps.length; depth++) {
      const node = byPath.get(steps.slice(0, depth).join('.'));
      if (node) out.push(node);
    }
    if (here.path.startsWith('X')) out.splice(1, 0, 'apart');
    return out;
  }, [here, byPath, root]);

  const descend = (path: string) => {
    if ((children.get(path) ?? []).length) {
      setRoot(path);
      setAll(false);
    }
  };

  const ascend = () => {
    if (root === APART) { setRoot(null); setAll(false); return; }
    if (!here) return;
    setRoot(here.path.startsWith('X') && !here.parent ? APART : here.parent);
    setAll(false);
  };

  // room for the note, which is drawn only at the top of the tree
  const lead = root === null ? 34 : 0;
  const height = (Math.max(used, 1) + (apart.length ? 1 : 0)) * ROW + 56 + lead;
  const middle = height / 2 - 20;

  return (
    <div className="tree">
      <div className="tree-head">
        <nav className="trail mono">
          {trail.map((node, step) => (
            <span key={node === 'apart' ? 'apart' : node ? node.path : 'all'}>
              {step > 0 && <i>›</i>}
              {step === trail.length - 1 ? (
                <span className="now">
                  {node === 'apart' ? 'recombinants' : node ? node.name : 'all lineages'}
                </span>
              ) : (
                <button
                  className="link"
                  onClick={() => {
                    setRoot(node === 'apart' ? APART : node ? node.path : null);
                    setAll(false);
                  }}
                >
                  {node === 'apart' ? 'recombinants' : node ? node.name : 'all lineages'}
                </button>
              )}
            </span>
          ))}
        </nav>
        <input
          className="mono"
          value={query}
          placeholder="find a lineage"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {found.length > 0 && (
        <div className="hits mono">
          {found.map((node) => (
            <button
              key={node.path}
              className="link"
              onClick={() => {
                onPick(node.path);
                setRoot(node.parent);
                setAll(true);
                setQuery('');
              }}
            >
              {node.name}
            </button>
          ))}
        </div>
      )}

      <div className="tree-stage">
        <svg
          viewBox={`0 0 ${WIDE} ${height}`}
          width="100%"
          role="img"
          aria-label={`The Pango lineages under ${here ? here.name : 'all roots'}`}
        >
          <defs>
            <marker
              id="tip"
              viewBox="0 0 8 8"
              refX="6"
              refY="4"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path d="M1 1 L6 4 L1 7" fill="none" stroke="#7aa6c9" strokeWidth="1.2" />
            </marker>
          </defs>

          <path className="twig" fill="none" d={`M78 ${middle} H${ROOT - DOT}`} />
          {(here || root === APART) && (
            <text className="on back" x={56} y={middle + 5} onClick={ascend}>‹</text>
          )}
          <g
            className="root"
            onClick={() => here && here.recorded && onPick(here.path)}
          >
            <circle
              className={here && !here.recorded ? 'node hollow' : 'node'}
              cx={ROOT}
              cy={middle}
              r={DOT + 1}
              style={{
                fill: here && !here.recorded ? 'var(--paper)' : hueOf(here?.path ?? ''),
                stroke: hueOf(here?.path ?? ''),
              }}
            />
            <text className="label" x={ROOT - 12} y={middle - 13} textAnchor="end">
              {here ? here.name : 'all lineages'}
            </text>
            <text className="count" x={ROOT - 12} y={middle - 3} textAnchor="end">
              {`${(below.get(here?.path ?? '')
                ?? lineages.filter((n) => n.recorded).length).toLocaleString('en-GB')} lineages`}
            </text>
          </g>

          {laid.out.map(({ node, depth, y, parent, more, opens }) => {
            const x = COLUMN[depth - 1];
            if (!node) {
              return (
                <text
                  key={`${parent}-more`}
                  className="rest"
                  x={x + 9}
                  y={28 + lead + y - 6}
                  onClick={() => descend(parent ?? '')}
                >
                  and {more} more ›
                </text>
              );
            }
            const from = depth === 1 ? ROOT : COLUMN[depth - 2];
            const fromY = depth === 1 ? middle : 28 + lead + (atY.get(parent ?? '') ?? 0);
            const top = 28 + lead + y;
            const bend = (from + x) / 2;
            const kidsOf = below.get(node.path) ?? 0;
            const says = opens && kidsOf > 0;

            // where the row's marks end: the pointer box stops there, short of the chevron
            const ends = x + 15 + after(node.name, NAME)
              + (says ? after(kidsOf.toLocaleString('en-GB'), SUB) + 6 : 0);
            return (
              <g
                key={node.path}
                className={`limb${node.path === picked ? ' picked' : ''}`}
                onClick={() => node.recorded && onPick(node.path)}
              >
                <rect
                  className="hit"
                  x={x - 11}
                  y={top - HIT / 2 - 5}
                  width={Math.max(24, (opens ? ends - 3 : ends + 8) - (x - 11))}
                  height={HIT}
                />
                <path
                  className="twig"
                  fill="none"
                  d={`M${from + DOT} ${fromY} C${bend} ${fromY} ${bend} ${top} ${x - DOT} ${top}`}
                />
                <circle
                  className={node.recorded ? 'node' : 'node hollow'}
                  cx={x}
                  cy={top}
                  r={node.path === picked ? DOT + 1.5 : DOT}
                  style={{
                    fill: node.recorded ? hueOf(node.path) : 'var(--paper)',
                    stroke: hueOf(node.path),
                  }}
                />
                <text
                  className={`${depth > 1 ? 'label small' : 'label'}${node.recorded ? '' : ' step'}`}
                  x={x + 9}
                  y={top - 6}
                >
                  {node.name}
                </text>
                {says && (
                  <text className="count" x={x + 15 + after(node.name, NAME)} y={top - 6}>
                    {kidsOf.toLocaleString('en-GB')}
                  </text>
                )}
                {opens && (
                  <text
                    className="on"
                    x={x + 15 + after(node.name, NAME)
                       + (says ? after(String(kidsOf), SUB) + 6 : 0)}
                    y={top - 6}
                    onClick={(e) => { e.stopPropagation(); descend(node.path); }}
                  >
                    ›
                  </text>
                )}

              </g>
            );
          })}

          {root === null && (() => {
            const first = laid.out.find((entry) => entry.node && (below.get(entry.node.path) ?? 0) > 0);
            if (!first || !first.node) return null;
            const count = (below.get(first.node.path) ?? 0).toLocaleString('en-GB');
            const cx = COLUMN[0] + 15 + after(first.node.name, NAME) + after(count, SUB) / 2;
            const cy = 28 + lead + first.y - 20;
            return (
              <g className="hint">
                <path
                  fill="none"
                  stroke="#7aa6c9"
                  strokeWidth="1.1"
                  strokeDasharray="4 3"
                  markerEnd="url(#tip)"
                  d={`M${cx + 44} ${cy - 18} C${cx + 18} ${cy - 18} ${cx} ${cy - 12} ${cx} ${cy - 3}`}
                />
                <text className="said" x={cx + 50} y={cy - 14}>
                  lineages on this branch
                </text>
              </g>
            );
          })()}

          {root === null && opener && opener.node && (() => {
            const node = opener.node;
            const x = COLUMN[opener.depth - 1];
            const kids = below.get(node.path) ?? 0;
            const at = x + 15 + after(node.name, NAME)
              + (kids > 0 ? after(kids.toLocaleString('en-GB'), SUB) + 6 : 0);
            const y = 28 + lead + opener.y - 6;

            // under the row and left of it; the branches fan out to the right
            const said = at - 96;
            const low = y + 32;
            return (
              <g className="hint">
                <path
                  fill="none"
                  stroke="#7aa6c9"
                  strokeWidth="1.1"
                  strokeDasharray="4 3"
                  markerEnd="url(#tip)"
                  d={`M${said + 62} ${low - 9} C${said + 86} ${low - 11} ${at - 2} ${low - 14} ${at + 3} ${y + 7}`}
                />
                <text className="said" x={said} y={low}>
                  opens the branch
                </text>
              </g>
            );
          })()}

          {apart.length > 0 && (() => {
            const y = 28 + lead + used * ROW + ROW / 2;
            const bend = (ROOT + COLUMN[0]) / 2;
            const under = apart.reduce(
              (sum, node) => sum + (node.recorded ? 1 : 0) + (below.get(node.path) ?? 0), 0);
            return (
              <g className="limb" onClick={() => { setRoot(APART); setAll(false); }}>
                <rect
                  className="hit"
                  x={COLUMN[0] - 11}
                  y={y - HIT / 2 - 5}
                  width={after('recombinants', NAME) + after(String(under), SUB) + 29}
                  height={HIT}
                />
                <path
                  className="twig"
                  fill="none"
                  d={`M${ROOT + DOT} ${middle} C${bend} ${middle} ${bend} ${y} ${COLUMN[0] - DOT} ${y}`}
                />
                <circle className="node hollow" cx={COLUMN[0]} cy={y} r={DOT} />
                <text className="label" x={COLUMN[0] + 9} y={y - 6}>recombinants</text>
                <text className="count" x={COLUMN[0] + 15 + after('recombinants', NAME)} y={y - 6}>
                  {under.toLocaleString('en-GB')}
                </text>
                <text
                  className="on"
                  x={COLUMN[0] + 21 + after('recombinants', NAME) + after(String(under), SUB)}
                  y={y - 6}
                >
                  ›
                </text>
              </g>
            );
          })()}
        </svg>
      </div>

      <div className="tree-foot">
        <div className="key mono">
          <span><i className="node" /> a lineage in the data</span>
          <span><i className="node hollow" /> a name on the path, with no data of its own</span>
          <span>highest ECDC category</span>
          {CATEGORIES.map((name) => (
            <span key={name}>
              <i
                className="node"
                style={{ background: CATEGORY_HUE[name], borderColor: CATEGORY_HUE[name] }}
              />
              {name}
            </span>
          ))}
          <span><i className="node" /> not listed</span>
        </div>
        {folded > 0 && (
          <button className="link" onClick={() => setAll(true)}>
            {folded} more {folded === 1 ? 'branch' : 'branches'} here
          </button>
        )}
      </div>
    </div>
  );
}

/** What the table holds about one lineage. */
export function LineageFacts({ lineages, picked }: {
  lineages: Lineage[]; picked: string | null;
}) {
  const node = useMemo(
    () => lineages.find((entry) => entry.path === picked) ?? null, [lineages, picked]);

  if (!node) {
    return (
      <div className="detail empty">
        <p className="muted">Pick a lineage to see what the data holds about it.</p>
      </div>
    );
  }

  return (
    <div className="detail">
      <div className="detail-head">
        <span className="mono big">{node.name}</span>
      </div>
      <dl className="facts mono">
        <dt>path</dt><dd className="wrap">{node.path}</dd>
        <dt>sequences</dt><dd>{node.sequences.toLocaleString('en-GB')}</dd>
        <dt>substitutions</dt><dd>{node.substitutions.toLocaleString('en-GB')}</dd>
        <dt>carried at 10%</dt><dd>{node.carried.toLocaleString('en-GB')}</dd>
        {node.clade && <><dt>clade</dt><dd>{node.clade}</dd></>}
        {node.group && <><dt>WHO label</dt><dd>{node.group}</dd></>}
        {node.variant && <><dt>ECDC variant</dt><dd>{node.variant}</dd></>}
        {node.category && <><dt>ECDC status</dt><dd>{node.category}</dd></>}
        {node.peak && <><dt>highest held</dt><dd>{node.peak}</dd></>}
        <dt>recombinant</dt><dd>{node.recombinant ? 'yes' : 'no'}</dd>
      </dl>
      <p className="muted small">
        Substitutions were retrieved at a within-lineage frequency of at least 1%. The main
        analysis counts one as carried by the lineage at 10%.
      </p>
    </div>
  );
}
