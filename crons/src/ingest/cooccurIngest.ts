'use strict';

import { shouldPublishStats } from '@abstractplay/gameslib';
import type { GameRec } from 'types/index.js';
import {
    buildCooccurArtifact,
    DEFAULT_MIN_COOCCURRENCE,
    unionCoPlaySet,
    type CooccurArtifact,
} from '../utils/cooccurPmi.js';
import { skipCompletedGameWithoutState, resolveGameMetaGame } from '../utils/completedGameRec.js';

export const COOCCUR_RECORDS_KEY = 'recommendations/cooccur.json';

type UserRec = {
    pk: string;
    sk: string;
    stars?: string[];
};

export type CooccurIngestState = {
    playedByPlayer: Map<string, Set<string>>;
    starredByPlayer: Map<string, Set<string>>;
};

function pushToSetMap(map: Map<string, Set<string>>, key: string, value: string): void {
    const existing = map.get(key);
    if (existing !== undefined) {
        existing.add(value);
    } else {
        map.set(key, new Set([value]));
    }
}

export function createCooccurIngestState(): CooccurIngestState {
    return {
        playedByPlayer: new Map(),
        starredByPlayer: new Map(),
    };
}

export function ingestCooccurDumpItem(state: CooccurIngestState, item: Record<string, unknown>): void {
    const pk = item.pk;
    if (pk === 'GAME' && typeof item.sk === 'string' && item.sk.includes('#1#')) {
        if (skipCompletedGameWithoutState(item)) {
            return;
        }
        const gdata = item as GameRec;
        const metaGame = resolveGameMetaGame(gdata);
        if (!metaGame || !Array.isArray(gdata.players)) {
            return;
        }
        if (!shouldPublishStats(metaGame)) {
            return;
        }
        for (const player of gdata.players) {
            pushToSetMap(state.playedByPlayer, player.id, metaGame);
        }
        return;
    }
    if (pk === 'USER') {
        const user = item as UserRec;
        if (!Array.isArray(user.stars)) {
            return;
        }
        for (const meta of user.stars) {
            if (typeof meta !== 'string' || meta.length === 0) {
                continue;
            }
            if (!shouldPublishStats(meta)) {
                continue;
            }
            pushToSetMap(state.starredByPlayer, user.sk, meta);
        }
    }
}

export function buildCooccurArtifactFromState(
    state: CooccurIngestState,
    generatedAt: string,
): CooccurArtifact {
    const playerIds = new Set<string>([
        ...state.playedByPlayer.keys(),
        ...state.starredByPlayer.keys(),
    ]);
    const playerCoPlaySets: Set<string>[] = [];
    for (const playerId of playerIds) {
        const played = state.playedByPlayer.get(playerId) ?? new Set<string>();
        const starred = state.starredByPlayer.get(playerId) ?? new Set<string>();
        playerCoPlaySets.push(unionCoPlaySet(played, starred));
    }

    return buildCooccurArtifact(playerCoPlaySets, {
        minCooccurrence: DEFAULT_MIN_COOCCURRENCE,
        includeStarredBoost: true,
        generatedAt,
    });
}

export function cooccurIngestStats(state: CooccurIngestState): {
    playerCount: number;
    withCompletedGames: number;
    withStars: number;
} {
    return {
        playerCount: new Set([
            ...state.playedByPlayer.keys(),
            ...state.starredByPlayer.keys(),
        ]).size,
        withCompletedGames: state.playedByPlayer.size,
        withStars: state.starredByPlayer.size,
    };
}