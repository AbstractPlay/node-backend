'use strict';

import type { S3Client } from '@aws-sdk/client-s3';
import type { GameRec } from 'types/index.js';
import { putRecordsJson } from '../utils/recordsJson.js';
import type { IngestGameInstance } from './gameFactoryCache.js';

export type TtmIngestState = Map<string, number[]>;

export function createTtmIngestState(): TtmIngestState {
    return new Map();
}

function pushToMap(m: TtmIngestState, key: string, value: number): void {
    const existing = m.get(key);
    if (existing !== undefined) {
        existing.push(value);
    } else {
        m.set(key, [value]);
    }
}

export function accumulateTtmFromGame(
    state: TtmIngestState,
    gdata: GameRec,
    g: IngestGameInstance,
): void {
    const times: number[] = [];
    for (let i = 0; i < g.stack.length - 1; i++) {
        const t1 = new Date(g.stack[i]!._timestamp).getTime();
        const t2 = new Date(g.stack[i + 1]!._timestamp).getTime();
        times.push(t2 - t1);
    }
    times.forEach((t, i) => {
        const player = gdata.players[i % g.numplayers];
        if (player?.id !== undefined) {
            pushToMap(state, player.id, t);
        }
    });
}

export async function writeTtmIngestShards(s3: S3Client, state: TtmIngestState): Promise<void> {
    for (const [player, lst] of state.entries()) {
        await putRecordsJson(s3, `ttm/${player}.json`, lst);
    }
}