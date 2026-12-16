import { describe, expect, it } from 'vitest';
import {
    DUMP_INGEST_BUILDER_IDS,
    RECORDS_CORE_BUILDERS,
    RECORDS_TIMING_BUILDERS,
    resolveIngestPlan,
    shouldRunIngestBuilder,
} from './ingestPlan.js';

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

    it('core and timing builder lists partition all ingest builders', () => {
        const core = new Set(RECORDS_CORE_BUILDERS);
        const timing = new Set(RECORDS_TIMING_BUILDERS);
        for (const id of DUMP_INGEST_BUILDER_IDS) {
            expect(core.has(id) !== timing.has(id)).toBe(true);
        }
        expect(core.size + timing.size).toBe(DUMP_INGEST_BUILDER_IDS.length);
    });
});