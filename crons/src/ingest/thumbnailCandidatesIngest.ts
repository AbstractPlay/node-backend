'use strict';

import { GameFactory } from '@abstractplay/gameslib';
import type { GameRec } from 'types/index.js';
import type { S3Client } from '@aws-sdk/client-s3';
import { decompressGameState } from '../utils/gameState.js';
import { skipCompletedGameWithoutState } from '../utils/completedGameRec.js';
import { ReservoirSampler } from '../utils/ReservoirSampler.js';
import { putRecordsJson } from '../utils/recordsJson.js';

export const THUMBNAIL_CANDIDATES_MANIFEST_KEY = 'internal/thumbnail-candidates/manifest.json';

export const THUMBNAIL_CANDIDATES_MIN_MOVES = 5;

export type ThumbnailCandidatesSamplerEntry = {
    active: ReservoirSampler<GameRec>;
    completed: ReservoirSampler<GameRec>;
};

export type ThumbnailCandidatesIngestState = Map<string, ThumbnailCandidatesSamplerEntry>;

export type ThumbnailCandidatesManifest = {
    generatedAt: string;
    exportUid: string;
    exportAsOf: string;
    minMoves: number;
    metas: string[];
};

export type ThumbnailCandidatesMetaArtifact = {
    meta: string;
    active: GameRec[];
    completed: GameRec[];
};

export function createThumbnailCandidatesIngestState(): ThumbnailCandidatesIngestState {
    return new Map();
}

export function thumbnailCandidatesMetaKey(meta: string): string {
    return `internal/thumbnail-candidates/${meta}.json`;
}

/**
 * Reservoir-sample playable GAME rows (same rules as legacy `thumbnails` dump scan).
 */
export function ingestThumbnailCandidatesDumpItem(
    state: ThumbnailCandidatesIngestState,
    item: Record<string, unknown>,
    opts?: { minMoves?: number },
): void {
    if (item.pk !== 'GAME' || typeof item.sk !== 'string') {
        return;
    }
    const minMoves = opts?.minMoves ?? THUMBNAIL_CANDIDATES_MIN_MOVES;
    const [meta, cbit] = item.sk.split('#');
    if (meta === undefined || meta.length === 0) {
        return;
    }
    if (cbit === '1' && skipCompletedGameWithoutState(item)) {
        return;
    }
    const stateField = item.state;
    if (stateField === undefined || stateField === '') {
        return;
    }
    const g = GameFactory(meta, decompressGameState(stateField as GameRec['state']));
    if (g === undefined) {
        return;
    }
    if (g.stack.length < minMoves) {
        return;
    }
    const rec = item as GameRec;
    let entry = state.get(meta);
    if (entry === undefined) {
        entry = {
            active: new ReservoirSampler<GameRec>(1),
            completed: new ReservoirSampler<GameRec>(1),
        };
        state.set(meta, entry);
    }
    if (cbit === '1') {
        entry.completed.add(rec);
    } else {
        entry.active.add(rec);
    }
}

export function samplerMapFromThumbnailCandidatesArtifacts(
    artifacts: ThumbnailCandidatesMetaArtifact[],
): ThumbnailCandidatesIngestState {
    const map = createThumbnailCandidatesIngestState();
    for (const artifact of artifacts) {
        const entry: ThumbnailCandidatesSamplerEntry = {
            active: new ReservoirSampler<GameRec>(1),
            completed: new ReservoirSampler<GameRec>(1),
        };
        for (const rec of artifact.active) {
            entry.active.add(rec);
        }
        for (const rec of artifact.completed) {
            entry.completed.add(rec);
        }
        map.set(artifact.meta, entry);
    }
    return map;
}

export async function writeThumbnailCandidatesArtifacts(
    s3: S3Client,
    state: ThumbnailCandidatesIngestState,
    params: { exportUid: string; exportAsOf: string; generatedAt?: string },
): Promise<{ metaCount: number; manifestBytes: number }> {
    const generatedAt = params.generatedAt ?? new Date().toISOString();
    const metas = [...state.keys()].sort();
    for (const meta of metas) {
        const entry = state.get(meta)!;
        const artifact: ThumbnailCandidatesMetaArtifact = {
            meta,
            active: entry.active.getSample(),
            completed: entry.completed.getSample(),
        };
        await putRecordsJson(s3, thumbnailCandidatesMetaKey(meta), artifact);
    }
    const manifest: ThumbnailCandidatesManifest = {
        generatedAt,
        exportUid: params.exportUid,
        exportAsOf: params.exportAsOf,
        minMoves: THUMBNAIL_CANDIDATES_MIN_MOVES,
        metas,
    };
    const manifestBytes = await putRecordsJson(s3, THUMBNAIL_CANDIDATES_MANIFEST_KEY, manifest);
    return { metaCount: metas.length, manifestBytes };
}