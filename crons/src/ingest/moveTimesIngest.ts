'use strict';

import type { S3Client } from '@aws-sdk/client-s3';
import type { GameRec, MoveRec } from 'types/index.js';
import type { APGameRecord } from '@abstractplay/recranks';
import {
    gameRecHasPlayableState,
    resolveGameMetaGame,
    skipCompletedGameWithoutState,
} from '../utils/completedGameRec.js';
import { computeMoveSeasonality, computeWeeklyActiveMovers, MOVE_SEASONALITY_WINDOW_DAYS } from '../utils/moveSeasonality.js';
import { putRecordsJson } from '../utils/recordsJson.js';
import type { SeasonalityStats } from 'types/stats/SeasonalityStats.js';
import type { WeeklyActiveMovers } from '../utils/moveSeasonality.js';
import type { IngestGameInstance } from './gameFactoryCache.js';

export const MVTIMES_KEY = 'mvtimes.json';

type Entry = {
    metaGame: string;
    score: number;
};

export type MoveTimesSummary = {
    raw1w: Entry[];
    raw1m: Entry[];
    raw6m: Entry[];
    raw1y: Entry[];
    players1w: Entry[];
    players1m: Entry[];
    players6m: Entry[];
    players1y: Entry[];
    playersSum1w: Entry[];
    playersSum1m: Entry[];
    playersSum6m: Entry[];
    playersSum1y: Entry[];
    seasonality: SeasonalityStats;
    weeklyActiveMovers: WeeklyActiveMovers;
};

export type MoveTimesIngestState = {
    mvTimes1w: MoveRec[];
    mvTimes1m: MoveRec[];
    mvTimes6m: MoveRec[];
    mvTimes1y: MoveRec[];
    cutoff1w: number;
    cutoff1m: number;
    cutoff6m: number;
    cutoff1y: number;
};

export function createMoveTimesIngestState(nowMs: number = Date.now()): MoveTimesIngestState {
    return {
        mvTimes1w: [],
        mvTimes1m: [],
        mvTimes6m: [],
        mvTimes1y: [],
        cutoff1w: nowMs - 7 * 24 * 60 * 60 * 1000,
        cutoff1m: nowMs - 30 * 24 * 60 * 60 * 1000,
        cutoff6m: nowMs - 180 * 24 * 60 * 60 * 1000,
        cutoff1y: nowMs - 365 * 24 * 60 * 60 * 1000,
    };
}

/** Same GAME filter as legacy `records-move-times` ION pass. */
export function shouldCollectGameForMoveTimes(item: Record<string, unknown>): boolean {
    if (item.pk !== 'GAME') {
        return false;
    }
    if (skipCompletedGameWithoutState(item)) {
        return false;
    }
    return gameRecHasPlayableState(item as GameRec);
}

export function accumulateMoveTimesFromGame(
    state: MoveTimesIngestState,
    gdata: GameRec,
    g: IngestGameInstance,
): void {
    const metaGame = resolveGameMetaGame(gdata)!;
    for (let i = 1; i < g.stack.length; i++) {
        const time = new Date(g.stack[i]!._timestamp).getTime();
        if (time < state.cutoff1y) {
            continue;
        }
        const pidx = (i - 1) % g.numplayers;
        const player = gdata.players[pidx]?.id;
        if (player === undefined) {
            continue;
        }
        const rec: MoveRec = { metaGame, player, time };
        state.mvTimes1y.push(rec);
        if (time >= state.cutoff6m) {
            state.mvTimes6m.push(rec);
        }
        if (time >= state.cutoff1m) {
            state.mvTimes1m.push(rec);
        }
        if (time >= state.cutoff1w) {
            state.mvTimes1w.push(rec);
        }
    }
}

function assembleRawEntries(lst: MoveRec[]): Entry[] {
    const metas = new Set<string>(lst.map(({ metaGame }) => metaGame));
    const out: Entry[] = [];
    for (const meta of metas) {
        out.push({
            metaGame: meta,
            score: lst.filter(({ metaGame }) => metaGame === meta).length,
        });
    }
    return out;
}

function assemblePlayersEntries(lst: MoveRec[]): Entry[] {
    const metas = new Set<string>(lst.map(({ metaGame }) => metaGame));
    const out: Entry[] = [];
    for (const meta of metas) {
        const recs = lst.filter(({ metaGame }) => metaGame === meta);
        const minTime = Math.min(...recs.map(({ time }) => time));
        const bucketed: { rec: MoveRec; bucket: number }[] = [];
        for (const rec of recs) {
            const timeSince = rec.time - minTime;
            const bucket = Math.floor(timeSince / (24 * 60 * 60 * 1000));
            bucketed.push({ rec, bucket });
        }
        const maxBucket = Math.max(...bucketed.map(({ bucket }) => bucket));
        let score = 0;
        for (let i = 0; i <= maxBucket; i++) {
            const tranche = bucketed.filter(({ bucket }) => bucket === i);
            const players = new Set<string>(tranche.map(({ rec }) => rec.player));
            score += players.size;
        }
        out.push({ metaGame: meta, score });
    }
    return out;
}

function assemblePlayersSumEntries(lst: MoveRec[]): Entry[] {
    const metas = new Set<string>(lst.map(({ metaGame }) => metaGame));
    const out: Entry[] = [];
    for (const meta of metas) {
        const recs = lst.filter(({ metaGame }) => metaGame === meta);
        const uniques = new Set<string>(recs.map(({ player }) => player));
        out.push({ metaGame: meta, score: uniques.size });
    }
    return out;
}

export function histogramOriginMsFromGameRecords(allRecs: APGameRecord[]): number {
    if (allRecs.length === 0) {
        return Date.now() - 365 * 24 * 60 * 60 * 1000;
    }
    return Math.min(
        ...allRecs.map(rec => new Date(rec.header['date-end']).getTime()),
    );
}

export function buildMoveTimesSummary(
    state: MoveTimesIngestState,
    histogramOriginMs: number,
): MoveTimesSummary {
    return {
        raw1w: assembleRawEntries(state.mvTimes1w),
        raw1m: assembleRawEntries(state.mvTimes1m),
        raw6m: assembleRawEntries(state.mvTimes6m),
        raw1y: assembleRawEntries(state.mvTimes1y),
        players1w: assemblePlayersEntries(state.mvTimes1w),
        players1m: assemblePlayersEntries(state.mvTimes1m),
        players6m: assemblePlayersEntries(state.mvTimes6m),
        players1y: assemblePlayersEntries(state.mvTimes1y),
        playersSum1w: assemblePlayersSumEntries(state.mvTimes1w),
        playersSum1m: assemblePlayersSumEntries(state.mvTimes1m),
        playersSum6m: assemblePlayersSumEntries(state.mvTimes6m),
        playersSum1y: assemblePlayersSumEntries(state.mvTimes1y),
        seasonality: computeMoveSeasonality(state.mvTimes1y, MOVE_SEASONALITY_WINDOW_DAYS),
        weeklyActiveMovers: computeWeeklyActiveMovers(state.mvTimes1y, histogramOriginMs),
    };
}

export async function writeMoveTimesSummary(s3: S3Client, summary: MoveTimesSummary): Promise<number> {
    return putRecordsJson(s3, MVTIMES_KEY, summary);
}