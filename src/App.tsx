import { useEffect, useMemo, useState } from 'react';
import { loadDataset, type Dataset } from './dataset';
import {
  PALETTES, STEPS, SUBSTITUTION_TYPES, colourIndices, eventsByType, type Mode,
} from './colouring';
import { Viewer } from './Viewer';
import { Details } from './Details';
import { Lineages, LineageFacts } from './Lineages';
import { Prevalence } from './Prevalence';
import { Fold3D } from './Fold3D';

const MODES: { id: Mode; label: string; note: string }[] = [
  { id: 'events', label: 'Substitution events', note: 'independent events per position' },
  { id: 'pairing', label: 'Pairing state', note: 'Hypothesis I' },
  { id: 'helix', label: 'Position in the helix', note: 'Hypothesis II' },
  { id: 'compensation', label: 'Compensatory substitutions', note: 'Hypothesis III' },
  { id: 'contacts', label: 'Long-range contacts', note: 'Hypothesis V' },
];

// claims, outcomes and estimates as the thesis states them
const HYPOTHESES: {
  numeral: string; claim: string; outcome: string; estimate: string; metric: string;
  finding: string;
}[] = [
  {
    numeral: 'I',
    finding: 'The difference is carried by two substitution types: C>U, at 2.45 (2.14\u20132.82), and G>U, at 1.49 (1.18\u20131.89). The remaining ten types together give 0.99 (0.85\u20131.17). Among synonymous substitutions the ratio rises to 1.96 (1.73\u20132.21). The association held across every filtering threshold, counting unit and model specification tested, and across 1,000 random circular shifts of the pairing pattern the null rate ratios stayed between 0.89 and 1.12.',
    claim: 'Substitutions are less frequent at positions that are paired in the reference '
      + 'secondary structure than at unpaired positions.',
    outcome: 'Supported',
    estimate: '1.64 (1.49\u20131.82)',
    metric: 'unpaired to paired rate ratio',
  },
  {
    numeral: 'II',
    finding: 'The difference is in the predicted direction but far smaller than between paired and unpaired positions, and rests on 1,875 events in helices of at least three base pairs. Rates drop at the first interior position and stay flat deeper in the stem. Among synonymous substitutions no difference was detected, at 0.94 (0.78\u20131.14).',
    claim: 'Within a helix, substitutions are less frequent at interior base pairs than at '
      + 'terminal base pairs.',
    outcome: 'Weakly supported',
    estimate: '0.85 (0.73\u20130.99)',
    metric: 'interior to terminal rate ratio',
  },
  {
    numeral: 'III',
    finding: 'At the 1% within-lineage threshold, 21 of 52 pairs with both positions substituted were compensated, against 20.07 expected from the substitution spectrum alone. At the 10% threshold of the main analysis only four such pairs remain, three of them compensated against 1.86 expected, which cannot be distinguished from chance.',
    claim: 'Double substitutions affecting both positions of a base pair preferentially '
      + 'restore canonical pairing.',
    outcome: 'Not supported',
    estimate: '1.05 (0.65\u20131.60)',
    metric: 'observed to expected ratio',
  },
  {
    numeral: 'IV',
    finding: 'Across 2,885 observed substitutions matched against 52,066 unobserved controls, the two free-energy measures ranked observed substitutions below their controls, while the two measures of structural change ranked them slightly above, at 0.543 for base-pair distance at weakened pairs. The energetic difference appears only at paired positions, and only where the substitution breaks or weakens the pair; where pairing is preserved it is absent.',
    claim: 'Observed substitutions occur preferentially at genomic positions where the '
      + 'resulting base change causes minimal disruption to the surrounding RNA secondary '
      + 'structure.',
    outcome: 'Partly supported',
    estimate: '0.476 (0.463\u20130.489)',
    metric: 'mean normalised rank',
  },
  {
    numeral: 'V',
    finding: 'The two sources point in opposite directions, at 0.87 for Cao et al. and 1.30 for Ziv et al., and they agree on a single contact in the whole genome. The arch enclosing the frameshifting element carried fewer substitutions than the genome as a whole, at 1.37 (1.08\u20131.74), but this did not hold against windows of the same length elsewhere.',
    claim: 'Substitutions are less frequent in the arms of long-range contacts than at '
      + 'other positions, beyond what is explained by local secondary structure alone.',
    outcome: 'Not supported (sources conflict)',
    estimate: '1.03 (0.90\u20131.18)',
    metric: 'outside to inside rate ratio',
  },
];

const TESTS: Partial<Record<Mode, string>> = {
  pairing: 'I', helix: 'II', compensation: 'III', contacts: 'V',
};

const ACCOUNT: Record<Mode, { definition: string; result: string }> = {
  events: {
    definition: 'Independent substitution events, inferred on the Pango lineage hierarchy '
      + 'by maximum parsimony under DELTRAN, counting a substitution inherited across a '
      + 'clade once. 4,111 events were retained across 512 lineages and 8,804,711 '
      + 'sequences, at a within-lineage frequency threshold of 10%.',
    result: 'Events are distributed unevenly along the genome, with higher densities in '
      + 'the structural and accessory genes at the 3\u2032 end than across ORF1a and '
      + 'ORF1b. Of the 89,244 sites, 96.7% carry no event.',
  },
  pairing: {
    definition: 'Positions are split by their state in the consensus secondary structure '
      + 'of Tavares et al., an unconstrained thermodynamic prediction for NC_045512.2 '
      + 'computed in overlapping windows.',
    result: 'Hypothesis I was supported. Substitutions occurred 1.64 times more often at '
      + 'unpaired than at paired positions (95% CI 1.49\u20131.82), and 1.96 times more '
      + 'often among synonymous substitutions. The difference is carried by C>U, at 2.45 '
      + '(2.14\u20132.82), and G>U, at 1.49 (1.18\u20131.89); the remaining ten types '
      + 'together give 0.99 (0.85\u20131.17).',
  },
  helix: {
    definition: 'Paired positions are split by their distance from the end of their helix. '
      + 'A terminal pair stacks on one neighbour only and borders an unpaired loop, '
      + 'whereas an interior pair stacks on both.',
    result: 'Hypothesis II was weakly supported. Interior pairs carried 0.85 times the '
      + 'rate of terminal pairs (95% CI 0.73\u20130.99, p = 0.037), a difference in the '
      + 'predicted direction but far smaller than between paired and unpaired positions. '
      + 'Among synonymous substitutions no difference was detected, at 0.94 '
      + '(0.78\u20131.14).',
  },
  compensation: {
    definition: 'Base pairs of the reference structure whose two positions were both '
      + 'substituted within one lineage, classified from the four bases involved: restored '
      + 'where the two substitutions together form a canonical or wobble pair, left broken '
      + 'where they do not.',
    result: 'Hypothesis III was not supported. At the 1% threshold, 21 of 52 such pairs '
      + 'were compensated against 20.07 expected from the substitution spectrum alone, a '
      + 'ratio of 1.05 (95% CI 0.65\u20131.60). At the 10% threshold of the main analysis '
      + 'four pairs remain, three of them compensated against 1.86 expected, which cannot '
      + 'be distinguished from chance.',
  },
  contacts: {
    definition: 'A position is marked when it lies in an arm of a long-range contact: a '
      + 'replicated chimeric-read cluster of Ziv et al. or an interaction of Cao et al., '
      + 'with the two arms at least 1,000 nucleotides apart. Covarying base pairs reported '
      + 'by either study are marked apart from these; of the 594, only 17 span at least '
      + '1,000 nucleotides, so that set captures local covariation within stems.',
    result: 'Hypothesis V was not supported. The substitution rate outside contact arms '
      + 'was 1.03 times the rate inside them (95% CI 0.90\u20131.18). The two sources '
      + 'point in opposite directions, at 0.87 for Cao et al. and 1.30 for Ziv et al., and '
      + 'they agree on a single contact in the whole genome. The arch enclosing the '
      + 'frameshifting element gave 1.37 (1.08\u20131.74), which did not hold against '
      + 'windows of the same length elsewhere in the genome.',
  },
};

// nucleotides a covarying pair must span to be drawn as a chord, the floor the analysis uses
const CHORD_APART = 1000;

// below this the drawing has no room, and the page says so instead
const NARROW = '(max-width: 760px)';

export default function App() {
  const [data, setData] = useState<Dataset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('events');
  const [types, setTypes] = useState<Set<string>>(new Set(SUBSTITUTION_TYPES));
  const [hover, setHover] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [view, setView] = useState<'structure' | 'lineages' | 'prevalence' | 'fold3d'>('structure');
  const [info, setInfo] = useState(false);
  const [shelf, setShelf] = useState(true);
  const [lineage, setLineage] = useState<string | null>(null);
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);

  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const answer = () => setNarrow(query.matches);
    query.addEventListener('change', answer);
    return () => query.removeEventListener('change', answer);
  }, []);

  useEffect(() => {
    loadDataset().then(setData).catch((e: Error) => setError(e.message));
  }, []);

  const events = useMemo(
    () => (data ? eventsByType(data.eventRows, data.layout.count, types) : null),
    [data, types],
  );
  const colours = useMemo(
    () => (data && events ? colourIndices(data, mode, events) : null),
    [data, mode, events],
  );

  // positions worth finding on the strip: a few dozen, under a pixel at ring zoom
  const marks = useMemo(() => {
    if (!data) return [];
    const out: { pos: number; colour: string }[] = [];
    if (mode === 'compensation') {
      const palette = PALETTES.compensation.colours;
      for (const pair of data.compensation) {
        if (!pair.main) continue;
        const kind = pair.outcome === 'disrupted_both' ? 1
          : pair.thresholds.includes(10) ? 3 : 2;
        out.push({ pos: pair.i, colour: palette[kind] },
                 { pos: pair.j, colour: palette[kind] });
      }
    } else if (mode === 'contacts' && colours) {
      const palette = PALETTES.contacts.colours;
      for (let at = 0; at < colours.length; at++) {
        if (colours[at] === 3) out.push({ pos: at + 1, colour: palette[3] });
      }
    }
    return out;
  }, [data, mode, colours]);

  const chords = useMemo(
    () => (data
      ? data.contacts.filter((c) => c.source !== 'covarying' || c.apart >= CHORD_APART)
      : null),
    [data],
  );

  if (narrow) {
    return (
      <div className="narrow">
        <p className="title">RNA structure and substitutions in SARS-CoV-2</p>
        <p>
          The application draws the whole 29,903 nucleotide genome on one ring and a tree
          of 512 lineages, which needs room.
        </p>
        <p className="turn">
          Turn your phone sideways. For the best experience, open it on a laptop.
        </p>
        <p className="wider">Open it on a laptop, or widen the window.</p>
        <p className="muted">
          Engineering thesis, Weronika Łaszkiewicz, Wrocław University of Science and
          Technology.
        </p>
      </div>
    );
  }

  if (error) return <div className="message">{error}</div>;
  if (!data || !colours || !events) return <div className="message">loading…</div>;

  const palette = PALETTES[mode];
  const index = hover ? hover - 1 : -1;
  const shown = SUBSTITUTION_TYPES.filter((t) => types.has(t)).length;
  const total = events.reduce((sum, value) => sum + value, 0);

  return (
    <div className={view === 'structure' && shelf ? 'app' : 'app wide'}>
      <header>
        <span className="title">RNA structure and substitutions in SARS-CoV-2</span>
        <span className="byline">
          Engineering thesis, Weronika Łaszkiewicz, Wrocław University of Science and
          Technology
        </span>
        <nav className="views">
          <button
            className={view === 'structure' ? 'picked' : ''}
            onClick={() => setView('structure')}
          >
            Structure
          </button>
          <button
            className={view === 'lineages' ? 'picked' : ''}
            onClick={() => setView('lineages')}
          >
            Lineages
          </button>
          <button
            className={view === 'prevalence' ? 'picked' : ''}
            onClick={() => setView('prevalence')}
          >
            Variants
          </button>
          <button
            className={view === 'fold3d' ? 'picked' : ''}
            onClick={() => setView('fold3d')}
          >
            3D
          </button>
        </nav>
      </header>

      {view === 'structure' && shelf && (
      <aside>
        <>
        <section>
          <h2>Annotation</h2>
          {MODES.map((m) => (
            <button
              key={m.id}
              className={m.id === mode ? 'picked' : ''}
              onClick={() => setMode(m.id)}
            >
              {m.label}
              <small>{m.note}</small>
            </button>
          ))}
        </section>

        {TESTS[mode] && (() => {
          const test = HYPOTHESES.find((one) => one.numeral === TESTS[mode])!;
          return (
            <section className="verdict">
              <h2>Hypothesis {test.numeral}</h2>
              <p className="claim">{test.claim}</p>
              <p>
                <span className={`outcome ${test.outcome.split(' ')[0].toLowerCase()}`}>
                  {test.outcome}
                </span>
                <span className="mono estimate">{test.estimate}</span>
              </p>
              <p className="muted metric">{test.metric}</p>
            </section>
          );
        })()}

        <section>
          <h2>Legend</h2>
          {palette.ramps.map((ramp) => (ramp.colours.length === 1 ? (
            <div className="ramp one" key={ramp.title}>
              <i style={{ background: ramp.colours[0], borderColor: ramp.outlines[0] }} />
              <span>{ramp.title}</span>
            </div>
          ) : (
            <div className="ramp" key={ramp.title}>
              <span className="ramp-title">{ramp.title}</span>
              <div className="swatches">
                {ramp.colours.map((colour, step) => (
                  <i
                    key={ramp.title + step}
                    style={{ background: colour, borderColor: ramp.outlines[step] }}
                    title={STEPS[step]}
                  />
                ))}
              </div>
            </div>
          )))}
          {palette.ramps[0].colours.length === STEPS.length && (
            <div className="scale mono">
              <span>{STEPS[0]}</span>
              <span>{STEPS[STEPS.length - 1]}</span>
            </div>
          )}
        </section>

        {mode === 'events' && (
          <section>
            <h2>Substitution types</h2>
            <p className="muted">
              The whole pairing effect is carried by C&gt;U and G&gt;U. Switch those two
              off and the remaining ten sit at a rate ratio of 0.99.
            </p>
            <div className="types">
              {SUBSTITUTION_TYPES.map((type) => (
                <button
                  key={type}
                  className={types.has(type) ? 'picked mono' : 'mono'}
                  onClick={() => {
                    const next = new Set(types);
                    if (next.has(type)) next.delete(type); else next.add(type);
                    setTypes(next);
                  }}
                >
                  {type}
                </button>
              ))}
            </div>
            <p className="muted mono">
              {shown} of 12 types, {total} events
            </p>
          </section>
        )}
        </>
      </aside>
      )}

      <main>
        {view === 'structure' && (
          <button
            className="fold"
            onClick={() => setShelf(!shelf)}
            aria-label={shelf ? 'fold the panel away' : 'bring the panel back'}
          >
            {shelf ? '‹' : '›'}
          </button>
        )}
        {}
        {view !== 'fold3d' && (
          <button
            className={view === 'lineages' ? 'info under' : 'info'}
            onClick={() => setInfo(!info)}
            aria-label="what this view shows"
          >
            i
          </button>
        )}
        {info && view !== 'fold3d' && (
          <div className={view === 'lineages' ? 'float note under' : 'float note'}>
            {view === 'prevalence' ? (
              <>
                <p className="mono">
                  {data.prevalence.months[0]} to{' '}
                  {data.prevalence.months[data.prevalence.months.length - 1]},{' '}
                  {data.prevalence.bands.length} bands
                </p>
                <p>
                  The share of the sequenced European genomes assigned to each Nextstrain
                  clade in each month. A clade is drawn on its own where it exceeded{' '}
                  {data.prevalence.minPeak}% of sequences in some month; the rest are
                  grouped as other Omicron and other earlier clades.
                </p>
                <p>
                  Prevalence here is the share of sequenced genomes. It indicates which
                  clades were circulating but does not quantify infections, since
                  sequencing effort varied between countries and over time, so the strip
                  above gives the genomes each month rests on.
                </p>
              </>
            ) : view === 'lineages' ? (
              <>
                <p>
                  The 512 analysed Pango lineages, each with at least 1,000 sequences in
                  INSDC. A lineage sits under the one it descends from, read from the
                  alias-expanded name; a hollow node is a step of a path that was not
                  itself retrieved.
                </p>
                <p>
                  Recombinant lineages inherit from two parents, so each is treated as the
                  root of its own subtree rather than placed under B. Seventy-four of the
                  analysed lineages belong to seven such subtrees.
                </p>
              </>
            ) : (
              <>
                <p className="mono">NC_045512.2, {data.layout.count} nt</p>
                <p><b>{MODES.find((m) => m.id === mode)?.label}</b></p>
                <p>{ACCOUNT[mode].definition}</p>
                {TESTS[mode] && (
                  <p>{HYPOTHESES.find((one) => one.numeral === TESTS[mode])!.finding}</p>
                )}
                <p>
                  The reference genome, laid out as a single strand bent into an open ring,
                  with every helix of the consensus secondary structure standing out from
                  it. The ring is left open between the 3′ and 5′ ends, since the genome is
                  linear.
                </p>
                <p>
                  The base pairs that cross another pair cannot be held in a dot-bracket
                  string and were kept out of the layout; they are drawn as dashed lines.
                  In the reference structure they are confined to one region of ORF1a
                  between positions 2,710 and 3,155.
                </p>
              </>
            )}
          </div>
        )}
        {view === 'fold3d' ? (
          <Fold3D />
        ) : view === 'prevalence' ? (
          <Prevalence data={data.prevalence} />
        ) : view === 'lineages' ? (
          <Lineages
            lineages={data.lineages}
            picked={lineage}
            onPick={setLineage}
          />
        ) : (
        <Viewer
          data={data}
          colours={colours}
          palette={palette.colours}
          outlines={palette.outlines}
          dots={palette.dots}
          events={events}
          onHover={setHover}
          onPick={setPicked}
          picked={picked}
          marks={marks}
          ribbons={mode === 'contacts' ? chords : null}
          interior={mode === 'contacts'}
        />
        )}

        {view === 'lineages' && lineage && (
          <div className="float panel">
            <LineageFacts lineages={data.lineages} picked={lineage} />
            <button className="shut" onClick={() => setLineage(null)}>×</button>
          </div>
        )}
        {view === 'structure' && picked && (
          <div className="float panel">
            <Details data={data} picked={picked} types={types} onClear={() => setPicked(null)} />
          </div>
        )}
      </main>

      {view === 'structure' && (
      <footer className="mono">
        <span>{index >= 0 ? hover : '\u2014'}</span>
        <span>{index >= 0 ? data.genes[data.gene[index]] : '\u2014'}</span>
        <span>
          {index >= 0 ? (data.paired[index] ? 'paired' : 'unpaired') : '\u2014'}
        </span>
      </footer>
      )}

    </div>
  );
}
