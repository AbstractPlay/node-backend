'use strict';

import type { S3Client } from '@aws-sdk/client-s3';
import type { GameRec } from 'types/index.js';
import type { APGameRecord } from '@abstractplay/recranks';
import { createGameFactoryCache } from './gameFactoryCache.js';
import {
    accumulateMoveTimesFromGame,
    buildMoveTimesSummary,
    createMoveTimesIngestState,
    histogramOriginMsFromGameRecords,
    type MoveTimesIngestState,
    writeMoveTimesSummary,
} from './moveTimesIngest.js';
import {
    accumulateTtmFromGame,
    createTtmIngestState,
    writeTtmIngestShards,
    type TtmIngestState,
} from './ttmIngest.js';

export function populateTtmIngestFromGames(
    state: TtmIngestState,
    games: GameRec[],
    cache = createGameFactoryCache(),
): void {
    for (const gdata of games) {
        accumulateTtmFromGame(state, gdata, cache.get(gdata));
    }
}

export function populateMoveTimesIngestFromGames(
    state: MoveTimesIngestState,
    games: GameRec[],
    cache = createGameFactoryCache(),
): void {
    for (const gdata of games) {
        accumulateMoveTimesFromGame(state, gdata, cache.get(gdata));
    }
}

export async function writeTtmAndMoveTimesOutputs(
    s3: S3Client,
    opts: {
        runTtm: boolean;
        runMoveTimes: boolean;
        completedGames: GameRec[];
        moveTimeGames: GameRec[];
        histogramAllRecs?: APGameRecord[];
        histogramOriginFallbackMs?: number;
    },
): Promise<void> {
    if (!opts.runTtm && !opts.runMoveTimes) {
        return;
    }

    const cache = createGameFactoryCache();
    if (opts.runTtm) {
        const ttmState = createTtmIngestState();
        populateTtmIngestFromGames(ttmState, opts.completedGames, cache);
        console.log(`ttm: ${ttmState.size} players`);
        await writeTtmIngestShards(s3, ttmState);
        console.log('Response times done');
    }

    if (opts.runMoveTimes) {
        const mtState = createMoveTimesIngestState();
        populateMoveTimesIngestFromGames(mtState, opts.moveTimeGames, cache);
        let histogramOriginMs = opts.histogramOriginFallbackMs ?? mtState.cutoff1y;
        if (opts.histogramAllRecs !== undefined && opts.histogramAllRecs.length > 0) {
            histogramOriginMs = histogramOriginMsFromGameRecords(opts.histogramAllRecs);
        }
        const summary = buildMoveTimesSummary(mtState, histogramOriginMs);
        const bytes = await writeMoveTimesSummary(s3, summary);
        console.log(`Wrote mvtimes.json (${bytes} bytes)`);
    }
}