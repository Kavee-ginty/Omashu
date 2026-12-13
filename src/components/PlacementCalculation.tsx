import { createElement, type ReactNode } from 'react';
import type { PlacementScore } from '../types';

// Native MathML keeps the formula selectable and accessible without a renderer dependency.
const mi = (value: string) => createElement('mi', null, value);
const mo = (value: string) => createElement('mo', null, value);
const sub = (base: string, index: string) => createElement('msub', null, mi(base), mi(index));
const score = () => createElement('mrow', null, mi('S'), mo('('), mi('i'), mo(','), mi('l'), mo(')'));
const preference = () => createElement('mrow', null, mi('w'), mo('('), mi('i'), mo(','), mi('z'), mo(')'));
const numeric = (value: number) => createElement('mn', null, value.toFixed(3));

function MathLine({ label, children }: { label: string; children: ReactNode }) {
  return createElement('math', { xmlns: 'http://www.w3.org/1998/Math/MathML', display: 'block', 'aria-label': label }, children);
}

export function PlacementCalculation({ candidate }: { candidate: PlacementScore }) {
  const {w, demandDistancePenalty: demand, pressurePenalty: traffic, relocationPenalty: moving, shelfHandlingPenalty = 0} = candidate.components;
  const terms = [w, demand, traffic, moving, shelfHandlingPenalty].map(value => value.toFixed(3));
  const calculationLabel = `Placement score approximately ${terms[0]} minus ${terms[1]} minus ${terms[2]} minus ${terms[3]} minus ${terms[4]}, approximately ${candidate.score.toFixed(3)}.`;

  return <div className="ops-placement-calculation">
    <figure><figcaption>Score formula</figcaption>
      <div className="ops-math-line" tabIndex={0} aria-label="Placement score formula">
        <MathLine label="Placement score equals product-zone preference minus demand and travel cost, traffic cost, moving cost and shelf handling cost.">
          {createElement('mrow', null, score(), mo('='), preference(), mo('−'), sub('c','d'), mo('−'), sub('c','t'), mo('−'), sub('c','m'), mo('−'), sub('c','h'))}
        </MathLine>
      </div>
    </figure>
    <figure><figcaption>This shelf</figcaption>
      <div className="ops-math-line" tabIndex={0} aria-label="Calculation for the assigned shelf">
        <MathLine label={calculationLabel}>
          {createElement('mrow', null, score(), mo('≈'), numeric(w), mo('−'), numeric(demand), mo('−'), numeric(traffic), mo('−'), numeric(moving), mo('−'), numeric(shelfHandlingPenalty), mo('≈'), numeric(candidate.score))}
        </MathLine>
      </div>
    </figure>
    <p className="ops-math-rounding">Values shown to 3 decimal places. The result is the returned placement score.</p>
    <dl className="ops-math-key">
      {[[preference(), 'Product-zone preference'], [sub('c','d'), 'Demand and travel cost'], [sub('c','t'), 'Zone traffic cost'], [sub('c','m'), 'Moving cost'], [sub('c','h'), 'Shelf handling cost']].map(([symbol, label], index) =>
        <div key={index}><dt>{createElement('math', {xmlns:'http://www.w3.org/1998/Math/MathML'}, symbol)}</dt><dd>{label}</dd></div>)}
    </dl>
    <p className="ops-math-rounding">i = product, l = shelf, z = zone.</p>
  </div>;
}
