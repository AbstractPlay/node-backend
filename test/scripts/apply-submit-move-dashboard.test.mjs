import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSubmitMoveDashboardBody } from '../../scripts/apply-submit-move-dashboard.mjs';

describe('apply-submit-move-dashboard', () => {
  it('builds valid dashboard JSON for stage', () => {
    const body = buildSubmitMoveDashboardBody('prod', 'us-east-1');
    const parsed = JSON.parse(body);
    assert.equal(parsed.widgets.length, 4);
    const metricWidget = parsed.widgets[1];
    assert.equal(metricWidget.properties.metrics[0][3], 'prod');
    assert.equal(metricWidget.properties.region, 'us-east-1');
  });
});