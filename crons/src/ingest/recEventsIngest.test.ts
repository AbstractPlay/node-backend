import { describe, expect, it } from 'vitest';
import {
    buildRecEventsIngestArtifact,
    createRecEventsIngestState,
    ingestRecEventsDumpItem,
} from './recEventsIngest.js';

describe('recEventsIngest', () => {
    it('collects RECOMMENDS# rows from dump items', () => {
        const state = createRecEventsIngestState();
        ingestRecEventsDumpItem(state, { pk: 'GAME', sk: 'x' });
        ingestRecEventsDumpItem(state, {
            pk: 'RECOMMENDS#user-1',
            sk: '1700000000000#abc',
            event: 'rec_click',
            batchId: 'batch-1',
            surface: 'gamePicker',
            tier: 'warm',
            metaGame: 'go',
            position: 0,
            reasonType: 'content',
            expiresAt: 1700000000,
        });
        expect(state.events).toHaveLength(1);
        expect(state.events[0]?.event).toBe('rec_click');
        expect(state.events[0]?.expiresAt).toBe(1700000000);
    });

    it('builds artifact metadata', () => {
        const state = createRecEventsIngestState();
        ingestRecEventsDumpItem(state, {
            pk: 'RECOMMENDS#u',
            sk: '1#a',
            event: 'rec_show',
            batchId: 'b',
            surface: 'gamePicker',
            tier: 'cold',
            gameIds: ['go'],
            reasons: ['content'],
        });
        const artifact = buildRecEventsIngestArtifact(state, {
            exportUid: 'uid-1',
            exportAsOf: '2026-12-14T03:00:00.000Z',
            generatedAt: '2026-12-14T03:10:00.000Z',
        });
        expect(artifact.eventCount).toBe(1);
        expect(artifact.exportUid).toBe('uid-1');
        expect(artifact.events[0]?.gameIds).toEqual(['go']);
    });
});