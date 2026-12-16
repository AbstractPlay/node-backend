import { describe, expect, it } from 'vitest';
import {
    allPipelineSteps,
    recordsPassInvocations,
    RECORDS_CORE_BUILDERS,
    RECORDS_TIMING_BUILDERS,
} from '../../scripts/run-records-pipeline-lib.mjs';

describe('recordsPipelineLib', () => {
    it('recordsPassInvocations emits core then timing by default', () => {
        const invocations = recordsPassInvocations(undefined, undefined);
        expect(invocations).toHaveLength(2);
        expect(invocations[0]!.payload).toEqual({ builders: [...RECORDS_CORE_BUILDERS] });
        expect(invocations[1]!.payload).toEqual({ builders: [...RECORDS_TIMING_BUILDERS] });
    });

    it('allPipelineSteps batch includes two records passes before analytics', () => {
        const steps = allPipelineSteps();
        const batch = steps[0]!;
        expect(batch.id).toBe('batch');
        expect(batch.invocations.map(i => i.functionName)).toEqual([
            'records',
            'records',
            'records-rec-analytics',
        ]);
    });
});