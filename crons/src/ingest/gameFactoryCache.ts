'use strict';

import { GameFactory } from '@abstractplay/gameslib';
import type { GameRec } from 'types/index.js';
import { decompressGameState } from '../utils/gameState.js';
import { resolveGameMetaGame } from '../utils/completedGameRec.js';

/** Rules engine instance returned by gameslib `GameFactory`. */
export type IngestGameInstance = NonNullable<ReturnType<typeof GameFactory>>;

export type GameFactoryCache = {
    get(gdata: GameRec): IngestGameInstance;
};

export function createGameFactoryCache(): GameFactoryCache {
    const bySk = new Map<string, IngestGameInstance>();
    return {
        get(gdata: GameRec): IngestGameInstance {
            const existing = bySk.get(gdata.sk);
            if (existing !== undefined) {
                return existing;
            }
            const metaGame = resolveGameMetaGame(gdata) ?? gdata.metaGame;
            const g = GameFactory(metaGame, decompressGameState(gdata.state));
            if (g === undefined) {
                throw new Error(
                    `Unable to instantiate ${metaGame} game ${gdata.id} (sk=${gdata.sk})`,
                );
            }
            bySk.set(gdata.sk, g);
            return g;
        },
    };
}