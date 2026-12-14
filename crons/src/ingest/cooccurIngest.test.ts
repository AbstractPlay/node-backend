import { describe, expect, it } from 'vitest';
import {
    buildCooccurArtifactFromState,
    createCooccurIngestState,
    ingestCooccurDumpItem,
} from './cooccurIngest.js';

describe('cooccurIngest', () => {
    it('unions played meta games and starred games per player', () => {
        const state = createCooccurIngestState();
        ingestCooccurDumpItem(state, {
            pk: 'GAME',
            sk: 'go#1#done',
            metaGame: 'go',
            players: [{ id: 'u1', name: 'A' }, { id: 'u2', name: 'B' }],
            state: '{}',
        });
        ingestCooccurDumpItem(state, {
            pk: 'USER',
            sk: 'u1',
            stars: ['hex'],
        });

        const artifact = buildCooccurArtifactFromState(state, '2026-01-01T00:00:00.000Z');
        expect(artifact.includeStarredBoost).toBe(true);
        expect(state.playedByPlayer.get('u1')?.has('go')).toBe(true);
        expect(state.starredByPlayer.get('u1')?.has('hex')).toBe(true);
        expect(artifact.games).toBeTypeOf('object');
    });

    it('skips completed games without playable state', () => {
        const state = createCooccurIngestState();
        ingestCooccurDumpItem(state, {
            pk: 'GAME',
            sk: 'game#1#done',
            metaGame: 'go',
            players: [{ id: 'u1' }],
        });
        expect(state.playedByPlayer.size).toBe(0);
    });
});