import type { ConveyorScanResult } from '../api/inventory';
import { getDirectiveBadges } from './pipelineHelpers';
import { readableText } from './displayText';
import { PlacementCalculation } from './PlacementCalculation';

const checkLabels: Record<string, string> = {
  BIN_OPEN: 'Shelf is open',
  SHELF_HANDLING_ALLOWED: 'Handling unit is allowed',
  BIN_CAPACITY: 'Room for this quantity',
  DISPATCH_REACHABLE: 'Open route to dispatch',
};

function checkLabel(rule: string) {
  if (rule.startsWith('FIT_')) return 'Product size fits';
  return checkLabels[rule] ?? rule.replaceAll('_', ' ').toLowerCase();
}

export function ReceivingDecision({ directive, location }: {
  directive: ConveyorScanResult;
  location: (binId: string) => string;
}) {
  const selected = directive.rankedTop3.find(row => row.binId === directive.targetBinId);
  const alternatives = directive.rankedTop3.filter(row => row.binId !== directive.targetBinId);
  const tags = directive.productEventTags;
  const demandRaised = tags?.baseDemand !== undefined && tags.adjustedDemand !== undefined
    && tags.adjustedDemand > tags.baseDemand;
  const badges = selected ? getDirectiveBadges(selected, directive.rankedTop3) : [];
  const signals = [
    ...(badges.includes('Best Fit') ? ['Highest score among the returned shelf options.'] : []),
    ...(badges.includes('Fast Access') ? ['Lowest demand-weighted travel cost among these options.'] : []),
    ...(badges.includes('Low Traffic') ? ['Lowest zone traffic cost among these options.'] : []),
  ];
  const sampleBalanced = selected?.trace.reason.startsWith('Sample package spread to eligible Lane ');

  return <section className="ops-receiving-decision" aria-label="Storage decision explanation">
    <header className="ops-decision-heading">
      <div><h2>Why this shelf?</h2><p>{location(directive.targetBinId)}</p></div>
      <span className="ops-decision-assigned">Assigned destination</span>
    </header>
    {sampleBalanced && <p className="ops-decision-context">Sample scan: goods are spread across eligible lanes before shelves are ranked.</p>}
    {selected ? <>
      <div className="ops-decision-reasons">
        <section><h3>Fit and access</h3>
          {selected.trace.ruleChecksPassed.length > 0
            ? <ul>{selected.trace.ruleChecksPassed.map(rule => <li key={rule}>{checkLabel(rule)}</li>)}</ul>
            : <p>No individual checks were returned.</p>}
        </section>
        <section><h3>Demand</h3>
          <p>{tags === null ? 'AI tags were unavailable. Saved product details were used.'
            : demandRaised ? 'Upcoming events increased expected demand for this product.'
            : 'Product demand and distance to dispatch were included in the ranking.'}</p>
          {tags && tags.tags.length > 0 && <p>The event tags shown in Latest scan were considered before placement.</p>}
        </section>
        <section><h3>Ranking</h3>
          {signals.length > 0 ? <ul>{signals.map(signal => <li key={signal}>{signal}</li>)}</ul>
            : <p>The score balances product-zone preference with travel, traffic, moving and shelf handling costs.</p>}
        </section>
      </div>
      <details className="ops-decision-details"><summary>Decision details</summary>
        <PlacementCalculation candidate={selected} />
        <dl className="ops-decision-scores">
          {[
            ['Placement score', selected.score],
            ['Product-zone preference', selected.components.w],
            ['Demand and travel cost', selected.components.demandDistancePenalty],
            ['Zone traffic cost', selected.components.pressurePenalty],
            ['Moving cost', selected.components.relocationPenalty],
            ['Shelf handling cost', selected.components.shelfHandlingPenalty ?? 0],
          ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{Number(value).toFixed(3)}</dd></div>)}
        </dl>
        <ul className="ops-decision-trace">{readableText(selected.trace.reason).split(/;\s+|(?<=[.!?])\s+(?=[A-Z])/).filter(Boolean)
          .map((reason, index) => <li key={index}>{reason}</li>)}</ul>
        {selected.trace.ruleChecksFailed.length > 0 && <p>Reported failed checks: {selected.trace.ruleChecksFailed.map(checkLabel).join(', ')}</p>}
      </details>
    </> : <p className="ops-decision-context">No detailed ranking was returned for the assigned shelf.</p>}
    {alternatives.length > 0 && <details className="ops-decision-details"><summary>Other shelf options ({alternatives.length})</summary>
      <p className="ops-decision-alternative-note">These are alternatives from the same scan. The assigned destination is shown above.</p>
      <ul className="ops-decision-alternatives">{alternatives.map(row => <li key={row.binId}>
        <span>{location(row.binId)}</span><span>Lane {row.zoneId}</span><span>Alternative</span>
      </li>)}</ul>
    </details>}
  </section>;
}
