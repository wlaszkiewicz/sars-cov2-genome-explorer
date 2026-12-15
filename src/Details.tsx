import { useMemo } from 'react';
import type { Dataset, EventRow } from './dataset';

interface Props {
  data: Dataset;
  picked: number | null;
  types: ReadonlySet<string>;
  onClear: () => void;
}

/** Substitutions at each position, heaviest first. */
export function rowsByPosition(rows: EventRow[]): Map<number, EventRow[]> {
  const out = new Map<number, EventRow[]>();
  for (const row of rows) {
    const here = out.get(row.pos);
    if (here) here.push(row); else out.set(row.pos, [row]);
  }
  for (const here of out.values()) here.sort((a, b) => b.events - a.events);
  return out;
}

const CONSEQUENCE: Record<string, string> = {
  synonymous: 'synonymous',
  nonsynonymous: 'changes the protein',
  'non-coding': 'outside a gene',
};

const OUTCOME: Record<string, string> = {
  compensated: 'The two substitutions together restore canonical pairing.',
  no_repair_needed: 'Neither substitution disrupts the pair.',
  disrupted_both: 'The pair remains disrupted.',
};

const SOURCE: Record<string, string> = {
  ziv2020: 'Ziv et al.',
  cao2021: 'Cao et al.',
};

const EFFECT: Record<string, string> = {
  unpaired: 'was unpaired',
  disrupted: 'breaks the pair',
  weakened: 'weakens the pair',
  preserved: 'keeps the pair',
};

export function Details({ data, picked, types, onClear }: Props) {
  const byPosition = useMemo(() => rowsByPosition(data.eventRows), [data.eventRows]);

  if (picked === null) {
    return (
      <div className="detail empty">
        <p className="muted">
          Click a nucleotide to hold it here, with everything observed at it.
        </p>
      </div>
    );
  }

  const i = picked - 1;
  const all = byPosition.get(picked) ?? [];
  const rows = all.filter((row) => types.has(row.type));
  const pairs = data.compensation.filter(
    (pair) => pair.main && (pair.i === picked || pair.j === picked));

  // the contact both experiments report is listed seven times; keep one per experiment
  const seen = new Set<string>();
  const contacts = data.contacts
    .filter((contact) => (picked >= contact.a1 && picked <= contact.a2)
      || (picked >= contact.b1 && picked <= contact.b2))
    .filter((contact) => {
      if (!contact.both) return true;
      if (seen.has(contact.source)) return false;
      seen.add(contact.source);
      return true;
    });
  const total = rows.reduce((sum, row) => sum + row.events, 0);
  const heaviest = rows[0];
  const partner = data.partner[i];

  return (
    <div className="detail">
      <div className="detail-head">
        <span className="mono big">{picked}</span>
        <button className="link" onClick={onClear}>clear</button>
      </div>

      <dl className="facts mono">
        <dt>base</dt><dd>{String.fromCharCode(data.sequence[i])}</dd>
        <dt>gene</dt><dd>{data.genes[data.gene[i]]}</dd>
        <dt>pairing</dt>
        <dd>{partner ? `paired with ${partner}` : 'unpaired'}</dd>
        <dt>helix</dt>
        <dd>{data.helixEnd[i] === 0 ? '—'
          : data.helixEnd[i] === 1 ? 'end of a helix'
            : `${data.helixEnd[i]} from the end`}</dd>
        <dt>entropy</dt><dd>{data.entropy[i].toFixed(2)} bits</dd>
        <dt>events</dt><dd>{total}</dd>
      </dl>

      {pairs.map((pair) => {
        const first = pair.i === picked;
        const mine = first ? `${pair.refI}>${pair.altI}` : `${pair.refJ}>${pair.altJ}`;
        const theirs = first ? `${pair.refJ}>${pair.altJ}` : `${pair.refI}>${pair.altI}`;
        return (
          <p className="note" key={pair.nameI + pair.nameJ}>
            Both positions of this base pair were substituted within{' '}
            {pair.lineages === 1 ? 'one lineage' : `${pair.lineages} lineages`}:{' '}
            <span className="mono">{mine}</span> at{' '}
            <span className="mono">{picked}</span> and{' '}
            <span className="mono">{theirs}</span> at{' '}
            <span className="mono">{first ? pair.j : pair.i}</span>.{' '}
            {OUTCOME[pair.outcome] ?? pair.outcome}
            {!pair.thresholds.includes(10) && (
              <>
                {' '}The pair was identified at the 1% threshold, so its substitutions fall
                below the 10% threshold of the main analysis and are not among the events
                counted at this position.
              </>
            )}
          </p>
        );
      })}

      {contacts.map((contact) => {
        const first = picked >= contact.a1 && picked <= contact.a2;
        const mine = first ? [contact.a1, contact.a2] : [contact.b1, contact.b2];
        const other = first ? [contact.b1, contact.b2] : [contact.a1, contact.a2];
        const apart = contact.apart.toLocaleString('en-GB');
        return (
          <p className="note" key={`${contact.source}-${contact.a1}-${contact.b1}`}>
            {contact.source === 'covarying' ? (
              <>
                One position of a covarying base pair, with{' '}
                <span className="mono">{other[0]}</span>,{' '}
                <span className="mono">{apart}</span> nt away.
              </>
            ) : (
              <>
                In the arm <span className="mono">{mine[0]}&ndash;{mine[1]}</span> of a
                long-range contact with{' '}
                <span className="mono">{other[0]}&ndash;{other[1]}</span>,{' '}
                <span className="mono">{apart}</span> nt apart, reported by{' '}
                {contact.both ? 'both experiments' : SOURCE[contact.source] ?? contact.source}
                {}
                // only Ziv clusters are counted in chimeric reads
                {contact.source === 'ziv2020' && contact.support !== null && (
                  <> from <span className="mono">
                    {contact.support.toLocaleString('en-GB')}
                  </span> chimeric reads</>
                )}.
              </>
            )}
          </p>
        );
      })}

      {rows.length === 0 ? (

        // said only when the switches are hiding something; events above covers the rest
        all.length > 0 && (
          <p className="muted">
            Substitutions were observed here, but none of the types now shown.
          </p>
        )
      ) : (
        <>
          <h3>
            Most often {heaviest.ref}&gt;{heaviest.alt}
            {rows.length > 1 && `, ${rows.length} bases seen`}
          </h3>
          <table className="subs mono">
            <tbody>
              {rows.map((row) => (
                <tr key={row.alt}>
                  <td>{row.ref}&gt;{row.alt}</td>
                  <td className="bar">
                    <i style={{ width: `${(row.events / rows[0].events) * 100}%` }} />
                  </td>
                  <td className="count">{row.events}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            {CONSEQUENCE[heaviest.consequence] ?? heaviest.consequence}
            {', '}
            {EFFECT[heaviest.pairEffect] ?? heaviest.pairEffect}
          </p>
        </>
      )}
    </div>
  );
}
