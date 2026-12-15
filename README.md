# SARS-CoV-2 genome explorer

Interactive presentation of the results of the bachelor thesis *Impact of Secondary,
Tertiary, and Quaternary Structures of the SARS-CoV-2 Genome on Its Evolution* (Weronika
Łaszkiewicz, Wrocław University of Science and Technology, 2026; supervisor dr Anna
Górska).

Live at **https://wlaszkiewicz.github.io/sars-cov2-genome-explorer/**. The analysis itself,
its input data and its results are in
[sars-cov2-structure-evolution](https://github.com/wlaszkiewicz/sars-cov2-structure-evolution).

## Views

1. **Structure.** NC_045512.2, 29,903 nt, drawn as one strand on an open ring with the
   helices of the consensus secondary structure of Tavares et al. The genome can be coloured
   by substitution events per position, by pairing state (Hypothesis I), by position in the
   helix (Hypothesis II), by compensatory substitutions (Hypothesis III) or by long-range
   contacts (Hypothesis V). A selected position reports its base, gene, pairing partner,
   distance from the end of the helix, Shannon entropy and events by substitution type, with
   the compensated pairs and contact arms that cover it.
2. **Lineages.** The 512 analysed Pango lineages, drawn as a tree walked one level at a time
   and coloured by the highest ECDC category each lineage has held. A selected lineage
   reports its sequence count, its substitutions at 1 % and at 10 %, and its Nextstrain
   clade, WHO label and ECDC status.
3. **Variants.** The monthly share of the sequenced European genomes by Nextstrain clade,
   with the number of sequences per month drawn above it on a logarithmic scale.
4. **3D.** The three published models of the frameshifting element, 6XRZ, 7MLX and 8VCI,
   which the thesis did not analyse.

Counts and estimates shown in the application are those of the thesis: 4,111 independent
events across 512 lineages and 8,804,711 sequences, at a within-lineage frequency threshold
of 10 %.

## Data

`public/data` holds the exported results of the analysis and is committed, so the site
serves them directly. The analysis that produces them, with its inputs and its full results,
is in
[sars-cov2-structure-evolution](https://github.com/wlaszkiewicz/sars-cov2-structure-evolution).

| file | holds |
| --- | --- |
| `panels.json`, `coords.bin` | the layout of the ring, one point per position |
| `paired.bin`, `partner.bin`, `helix_end.bin`, `entropy.bin` | the reference secondary structure |
| `sequence.bin`, `gene.bin`, `genes.json` | the reference genome and its genes |
| `events.bin`, `events.json` | independent events, by position and by substitution type |
| `lineages.json` | the Pango tree with its annotations |
| `compensation.json`, `contacts.json` | Hypotheses III and V |
| `prevalence.json` | clade shares per month |
| `3d/` | coordinates from the Protein Data Bank |
