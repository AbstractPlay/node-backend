import { describe, expect, it } from 'vitest';
import { resolveIngestPlan, shouldRunIngestBuilder } from './ingestPlan.js';

describe('ingestPlan', () => {
    it('defaults to all builders when event is empty', () => {
        const plan = resolveIngestPlan({});
        expect(plan.builders.size).toBe(10);
        expect(shouldRunIngestBuilder(plan, 'ttm')).toBe(true);
    });

    it('accepts move-times alias', () => {
        const plan = resolveIngestPlan({ builders: ['move-times'] });
        expect(shouldRunIngestBuilder(plan, 'moveTimes')).toBe(true);
        expect(shouldRunIngestBuilder(plan, 'records')).toBe(false);
    });

    it('forwards exportUid', () => {
        const plan = resolveIngestPlan({ exportUid: '01797206419992-b4cc2993' });
        expect(plan.exportUid).toBe('01797206419992-b4cc2993');
    });
});