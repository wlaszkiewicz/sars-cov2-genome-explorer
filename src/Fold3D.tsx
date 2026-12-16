import { useEffect, useRef, useState } from 'react';

interface Model {
  id: string;
  what: string;
  method: string;
  note: string;
}

const MODELS: Model[] = [
  {
    id: '6XRZ',
    what: 'the element alone',
    method: 'cryo-EM, 6.9 Å',
    note: 'An 88-nucleotide construct, at the time the smallest macromolecule resolved by '
      + 'single-particle cryo-electron microscopy at subnanometre resolution. The model '
      + 'describes a topologically complex fold in which the 5′ end threads through a ring '
      + 'formed inside a three-stem pseudoknot. It is the lowest resolution of the three.',
  },
  {
    id: '7MLX',
    what: 'the pseudoknot with a crystallisation chaperone',
    method: 'X-ray, 2.09 Å',
    note: 'A 65-nucleotide construct determined by chaperone-assisted RNA crystallography. '
      + 'The three stems of the H-type pseudoknot stack in a vertical orientation, '
      + 'stabilised by two base triples at the stem 1 / stem 2 and stem 1 / stem 3 '
      + 'junctions. The antibody fragment bound for crystallisation is omitted here.',
  },
  {
    id: '8VCI',
    what: 'the element with the upstream multibranch loop',
    method: 'cryo-EM, 6.1 Å',
    note: 'A 118-nucleotide construct extending beyond the element to the multibranch loop '
      + 'upstream of it. The pseudoknot is again linear, as in the crystal structure, '
      + 'while the upstream loop is reported as conformationally dynamic.',
  },
];

const BASES = ['A', 'C', 'G', 'U'];

// 5' to 3', so the threading can be followed
const CHAIN = ['#5b7fb5', '#49a2a1', '#86b25c', '#d4b25c', '#c9707f'];

/**
 * The first model of a file that holds several. 3dmol honours its multi-model option for
 * PDB but not for mmCIF, so the file is cut at the first ENDMDL.
 */
const firstModel = (text: string) => {
  const end = text.indexOf('\nENDMDL');
  return end < 0 ? text : text.slice(0, end + 1);
};
const STICKS = '#c2ccd6';

export function Fold3D() {
  const holder = useRef<HTMLDivElement | null>(null);
  const frame = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<any>(null);
  const [pick, setPick] = useState(0);
  const [spin, setSpin] = useState(true);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let dropped = false;
    setBusy(true);
    const start = async () => {
      if (!holder.current) return;
      try {
        const library: any = await import('3dmol');
        const make = library.createViewer ?? library.default?.createViewer;
        if (!make) throw new Error('3dmol has no createViewer');

        // one viewer for the life of the view; a context per model would be three to keep alive
        const viewer = viewerRef.current ?? make(holder.current, {
          backgroundColor: '#fcfcfd',
        });
        viewerRef.current = viewer;

        const here = `${import.meta.env.BASE_URL}data/3d/${MODELS[pick].id}`;

        // PDB first, mmCIF as the fallback
        let answer = await fetch(`${here}.pdb`);
        let kind = 'pdb';
        if (!answer.ok) { answer = await fetch(`${here}.cif`); kind = 'cif'; }
        if (!answer.ok) {
          throw new Error(`${MODELS[pick].id}.pdb is not in public/data/3d`);
        }
        const text = firstModel(await answer.text());
        if (dropped) return;

        viewer.clear();
        viewer.addModel(text, kind);

        // the span of the chain, so the ramp fits this molecule
        const bases = viewer.getModel().selectedAtoms({ resn: BASES });
        const numbers = bases.map((atom: any) => atom.resi as number);
        const first = numbers.length ? Math.min(...numbers) : 0;
        const last = numbers.length ? Math.max(...numbers) : 1;
        const Gradient = library.Gradient ?? library.default?.Gradient;
        const ramp = Gradient?.CustomLinear
          ? new Gradient.CustomLinear(first, last, CHAIN)
          : 'roygb';

        // RNA only: 7MLX carries the Fab it was crystallised with
        viewer.setStyle({}, {});
        viewer.setStyle({ resn: BASES }, {
          cartoon: { colorscheme: { prop: 'resi', gradient: ramp }, thickness: 0.9 },
        });
        viewer.addStyle({ resn: BASES }, { stick: { radius: 0.11, color: STICKS } });
        viewer.zoomTo({ resn: BASES });
        viewer.render();
        viewer.spin(spin ? 'y' : false);
        setTrouble(null);
      } catch (why: any) {
        setTrouble(String(why?.message ?? why));
      }
    };
    // start never rejects, it catches into trouble, so finally is only the end of the wait
    start().finally(() => { if (!dropped) setBusy(false); });
    return () => { dropped = true; };
  }, [pick]);

  // Zooming redraws the whole model and stutters. The gestures are swallowed on a frame of
  // our own, in the capture phase, before 3dmol sees them. One finger still turns.
  useEffect(() => {
    const held = frame.current;
    if (!held) return;
    const swallow = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
    const pinch = (e: TouchEvent) => { if (e.touches.length > 1) swallow(e); };
    held.addEventListener('wheel', swallow, { capture: true, passive: false });
    held.addEventListener('touchmove', pinch, { capture: true, passive: false });
    return () => {
      held.removeEventListener('wheel', swallow, { capture: true });
      held.removeEventListener('touchmove', pinch, { capture: true });
    };
  }, []);

  useEffect(() => () => { try { viewerRef.current?.spin(false); } catch { } }, []);
  useEffect(() => { viewerRef.current?.spin(spin ? 'y' : false); }, [spin]);

  const model = MODELS[pick];
  return (
    <div className="fold3d">
      <div className="fold3d-stage" ref={frame}>
        <div className="fold3d-canvas" ref={holder} />
      </div>
      {busy && <div className="message fold3d-over">loading {MODELS[pick].id}…</div>}
      {trouble && <div className="message fold3d-over">{trouble}</div>}

      <div className="float panel fold3d-panel">
        <h2>Frameshifting element</h2>
        <p className="muted mono">13,474 to 13,542, slippery site 13,462 to 13,468</p>
        <nav className="fold3d-buttons mono">
          {MODELS.map((one, i) => (
            <button
              key={one.id}
              className={i === pick ? 'picked' : ''}
              onClick={() => setPick(i)}
            >
              {one.id}
            </button>
          ))}
        </nav>
        <p className="muted"><b>{model.what}</b>, {model.method}</p>
        <p className="muted fold3d-ends">
          <span>5′</span>
          <i style={{ background: `linear-gradient(to right, ${CHAIN.join(', ')})` }} />
          <span>3′</span>
        </p>
        <p className="muted">{model.note}</p>
        <div className="fold3d-buttons mono">
          <button onClick={() => setSpin(!spin)}>{spin ? 'hold still' : 'turn'}</button>
        </div>
      </div>

      <div className="float note fold3d-note">
        <p>
          The pseudoknot at the ORF1a/ORF1b junction induces programmed ribosomal
          frameshifting, allowing the downstream portion of the replicase to be expressed.
          It is one of the few structures in this genome with an established function.
        </p>
        <p>
          The pseudoknot itself was excluded from the analysis and Hypothesis V examined
          the long-range arch enclosing the element instead.
        </p>
        <p>
          Rather than settling into a single fold, the element is conformationally
          heterogeneous, with the canonical three-stemmed pseudoknot accounting for under
          1% of the predicted ensemble.
        </p>
        <p className="muted">
          Structural coordinates are taken from the Protein Data Bank (6XRZ, 7MLX, and
          8VCI).
        </p>
      </div>
    </div>
  );
}
