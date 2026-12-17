import { describe, expect, it } from 'vitest';
import {
    assertIngestReadyForSummarize,
    mergeIngestStatusUpdate,
    type IngestStatus,
} from './ingestStatus.js';
import { resolveIngestPlan } from '../ingest/ingestPlan.js';

describe('ingestStatus', () => {
    it('mergeIngestStatusUpdate sets core only on core pass', () => {
        const plan = resolveIngestPlan({
            builders: ['records', 'ladder', 'cooccur', 'tournament', 'recEvents', 'layoutEvents', 'thumbnails', 'opsCandidates'],
        });
        const status = mergeIngestStatusUpdate(null, {
            exportUid: 'export-a',
            exportAsOf: '2026-12-16T00:03:00.000Z',
            plan,
            completedAtIso: '2026-12-16T03:15:00.000Z',
        });
        expect(status.coreCompletedAt).toBe('2026-12-16T03:15:00.000Z');
        expect(status.timingCompletedAt).toBeNull();
    });

    it('mergeIngestStatusUpdate preserves timing on partial core rerun', () => {
        const prev: IngestStatus = {
            exportUid: 'export-a',
            exportAsOf: '2026-12-16T00:03:00.000Z',
            coreCompletedAt: '2026-12-16T03:15:00.000Z',
            timingCompletedAt: '2026-12-16T03:55:00.000Z',
        };
        const plan = resolveIngestPlan({ builders: ['records'] });
        const status = mergeIngestStatusUpdate(prev, {
            exportUid: 'export-a',
            exportAsOf: '2026-12-16T00:03:00.000Z',
            plan,
            completedAtIso: '2026-12-16T04:00:00.000Z',
        });
        expect(status.timingCompletedAt).toBe('2026-12-16T03:55:00.000Z');
        expect(status.coreCompletedAt).toBe('2026-12-16T03:15:00.000Z');
    });

    it('mergeIngestStatusUpdate clears timing on new export', () => {
        const prev: IngestStatus = {
            exportUid: 'export-old',
            exportAsOf: '2026-12-15T00:03:00.000Z',
            coreCompletedAt: '2026-12-15T03:15:00.000Z',
            timingCompletedAt: '2026-12-15T03:55:00.000Z',
        };
        const plan = resolveIngestPlan({ builders: ['ttm', 'moveTimes'] });
        const status = mergeIngestStatusUpdate(prev, {
            exportUid: 'export-new',
            exportAsOf: '2026-12-16T00:03:00.000Z',
            plan,
            completedAtIso: '2026-12-16T03:55:00.000Z',
        });
        expect(status.exportUid).toBe('export-new');
        expect(status.coreCompletedAt).toBeNull();
        expect(status.timingCompletedAt).toBe('2026-12-16T03:55:00.000Z');
    });

    it('assertIngestReadyForSummarize rejects stale mvtimes', () => {
        const status: IngestStatus = {
            exportUid: 'export-a',
            exportAsOf: '2026-12-16T00:03:00.000Z',
            coreCompletedAt: '2026-12-16T03:15:00.000Z',
            timingCompletedAt: '2026-12-16T03:55:00.000Z',
        };
        expect(() => assertIngestReadyForSummarize(status, {
            allJson: { lastModifiedMs: Date.parse('2026-12-16T03:20:00.000Z') },
            mvtimesJson: { lastModifiedMs: Date.parse('2026-12-15T16:48:00.000Z') },
        })).toThrow(/mvtimes.json older/);
    });

    it('assertIngestReadyForSummarize passes when artifacts match timing', () => {
        const status: IngestStatus = {
            exportUid: 'export-a',
            exportAsOf: '2026-12-16T00:03:00.000Z',
            coreCompletedAt: '2026-12-16T03:15:00.000Z',
            timingCompletedAt: '2026-12-16T03:55:00.000Z',
        };
        expect(() => assertIngestReadyForSummarize(status, {
            allJson: { lastModifiedMs: Date.parse('2026-12-16T03:20:00.000Z') },
            mvtimesJson: { lastModifiedMs: Date.parse('2026-12-16T03:56:00.000Z') },
        })).not.toThrow();
    });

    it('assertIngestReadyForSummarize allows ALL.json written before coreCompletedAt', () => {
        const status: IngestStatus = {
            exportUid: 'export-a',
            exportAsOf: '2026-12-17T00:02:55.000Z',
            coreCompletedAt: '2026-12-17T03:12:41.758Z',
            timingCompletedAt: '2026-12-17T03:57:09.361Z',
        };
        expect(() => assertIngestReadyForSummarize(status, {
            allJson: { lastModifiedMs: Date.parse('2026-12-17T03:10:01.000Z') },
            mvtimesJson: { lastModifiedMs: Date.parse('2026-12-17T03:57:10.000Z') },
        })).not.toThrow();
    });

    it('assertIngestReadyForSummarize rejects ALL.json from before export', () => {
        const status: IngestStatus = {
            exportUid: 'export-a',
            exportAsOf: '2026-12-17T00:02:55.000Z',
            coreCompletedAt: '2026-12-17T03:12:41.758Z',
            timingCompletedAt: '2026-12-17T03:57:09.361Z',
        };
        expect(() => assertIngestReadyForSummarize(status, {
            allJson: { lastModifiedMs: Date.parse('2026-12-16T19:31:35.000Z') },
            mvtimesJson: { lastModifiedMs: Date.parse('2026-12-17T03:57:10.000Z') },
        })).toThrow(/ALL.json older than dump export/);
    });
});