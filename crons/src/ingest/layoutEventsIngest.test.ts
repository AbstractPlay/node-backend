import { describe, expect, it } from 'vitest';
import {
    buildLayoutEventsIngestArtifact,
    createLayoutEventsIngestState,
    ingestLayoutEventsDumpItem,
} from './layoutEventsIngest.js';

describe('layoutEventsIngest', () => {
    it('collects LAYOUTEVT# rows including anonymous partitions', () => {
        const state = createLayoutEventsIngestState();
        ingestLayoutEventsDumpItem(state, { pk: 'USER', sk: 'u1' });
        ingestLayoutEventsDumpItem(state, {
            pk: 'LAYOUTEVT#user-1',
            sk: '1700000000000#abc',
            event: 'session_start',
            sessionId: 'sess',
            layout: 'classic',
            resolvedFrom: 'default',
            metaGame: 'go',
            ts: 1700000000000,
            isLoggedIn: true,
            userHash: 'deadbeef',
        });
        ingestLayoutEventsDumpItem(state, {
            pk: 'LAYOUTEVT#anon#sess-2',
            sk: '1700000001000#def',
            event: 'layout_switch',
            sessionId: 'sess-2',
            layout: 'strip',
            resolvedFrom: 'url',
            metaGame: 'hex',
            ts: 1700000001000,
            isLoggedIn: false,
            from: 'classic',
            to: 'strip',
        });
        expect(state.events).toHaveLength(2);
        expect(state.events[1]?.pk).toBe('LAYOUTEVT#anon#sess-2');
    });

    it('builds artifact metadata', () => {
        const state = createLayoutEventsIngestState();
        ingestLayoutEventsDumpItem(state, {
            pk: 'LAYOUTEVT#u',
            sk: '1#a',
            event: 'session_start',
            sessionId: 's',
            layout: 'card',
            resolvedFrom: 'localStorage',
            metaGame: 'go',
            ts: 1,
        });
        const artifact = buildLayoutEventsIngestArtifact(state, {
            exportUid: 'export-1',
            exportAsOf: '2026-12-14T03:00:00.000Z',
        });
        expect(artifact.eventCount).toBe(1);
        expect(artifact.exportUid).toBe('export-1');
    });
});