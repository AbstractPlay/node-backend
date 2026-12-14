import { describe, expect, it } from 'vitest';
import {
    buildOpsCandidatesIngestArtifact,
    createOpsCandidatesIngestState,
    ingestOpsCandidatesDumpItem,
} from './opsCandidatesIngest.js';

const INACTIVE_BEFORE = 1_000_000;
const OLD = 500_000;

describe('opsCandidatesIngest', () => {
    it('builds dashboard and abandoned candidate lists from stream state', () => {
        const state = createOpsCandidatesIngestState();
        ingestOpsCandidatesDumpItem(state, { pk: 'USER', sk: 'u-dash', lastSeen: OLD });
        ingestOpsCandidatesDumpItem(state, { pk: 'USERS', sk: 'u-dash', name: 'Dash' });
        ingestOpsCandidatesDumpItem(state, { pk: 'USER', sk: 'u-del', lastSeen: OLD });
        ingestOpsCandidatesDumpItem(state, { pk: 'USERS', sk: 'u-del', name: 'DeleteMe' });

        const artifact = buildOpsCandidatesIngestArtifact(state, {
            exportUid: 'export-1',
            exportAsOf: '2026-12-14T00:00:00.000Z',
            inactiveBeforeMs: INACTIVE_BEFORE,
        });

        expect(artifact.dashboardCruftUserIds).toEqual(['u-dash', 'u-del']);
        expect(artifact.abandonedAccountDeletion.candidates.map(c => c.userId).sort()).toEqual([
            'u-dash',
            'u-del',
        ]);
    });
});