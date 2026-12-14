'use strict';

import { GetObjectCommand, ListObjectsV2Command, type _Object, type S3Client } from '@aws-sdk/client-s3';
import { GameFactory } from '@abstractplay/gameslib';
import { gunzipSync, strFromU8 } from 'fflate';
import { load as loadIon } from 'ion-js';
import type { BasicRec, GameRec } from 'types/index.js';
import { decompressGameState } from './gameState.js';
import { skipCompletedGameWithoutState } from './completedGameRec.js';
import { ReservoirSampler } from './ReservoirSampler.js';
import {
    createThumbnailCandidatesIngestState,
    THUMBNAIL_CANDIDATES_MIN_MOVES,
    type ThumbnailCandidatesIngestState,
    type ThumbnailCandidatesSamplerEntry,
} from '../ingest/thumbnailCandidatesIngest.js';

const DUMP_BUCKET = 'abstractplay-db-dump';

/**
 * Legacy full dump scan for thumbnail reservoir sampling.
 * Prefer `internal/thumbnail-candidates/*` from unified `records` ingest.
 */
export async function buildThumbnailSamplerMapFromDump(
    s3: S3Client,
): Promise<ThumbnailCandidatesIngestState> {
    const command = new ListObjectsV2Command({ Bucket: DUMP_BUCKET });
    const allContents: _Object[] = [];
    let isTruncatedOuter = true;
    while (isTruncatedOuter) {
        const { Contents, IsTruncated: IsTruncatedInner, NextContinuationToken } = await s3.send(command);
        if (Contents === undefined) {
            throw new Error('Could not list the dump bucket contents');
        }
        allContents.push(...Contents);
        isTruncatedOuter = IsTruncatedInner || false;
        command.input.ContinuationToken = NextContinuationToken;
    }

    const manifests = allContents.filter(c => c.Key?.includes('manifest-summary.json'));
    manifests.sort((a, b) => b.LastModified!.toISOString().localeCompare(a.LastModified!.toISOString()));
    const latest = manifests[0];
    const match = latest?.Key?.match(/^AWSDynamoDB\/(\S+)\/manifest-summary.json$/);
    if (match === null) {
        throw new Error(`Could not extract uid from "${latest?.Key}"`);
    }
    const uid = match[1]!;
    const dataFiles = allContents.filter(
        c => c.Key?.includes(`${uid}/data/`) && c.Key?.endsWith('.ion.gz'),
    );
    console.log(`Thumbnail dump fallback: export ${uid}, ${dataFiles.length} data file(s)`);

    const samplerMap = createThumbnailCandidatesIngestState();
    const minMoves = THUMBNAIL_CANDIDATES_MIN_MOVES;

    for (const file of dataFiles) {
        console.log(`Loading ${file.Key}`);
        const response = await s3.send(new GetObjectCommand({
            Bucket: DUMP_BUCKET,
            Key: file.Key!,
        }));
        const bytes = await response.Body?.transformToByteArray();
        if (bytes === undefined) {
            throw new Error(`Could not load bytes from ${file.Key}`);
        }
        const ion = gunzipSync(bytes);
        let sofar = '';
        let ptr = 0;
        const chunk = 1_000_000;
        while (ptr < ion.length) {
            sofar += strFromU8(ion.slice(ptr, ptr + chunk));
            while (sofar.includes('}}\n')) {
                const idx = sofar.indexOf('}}\n');
                const line = sofar.substring(0, idx + 2);
                sofar = sofar.substring(idx + 3);
                try {
                    const outerRec = loadIon(line);
                    if (outerRec === null) {
                        continue;
                    }
                    const json = JSON.parse(JSON.stringify(outerRec)) as BasicRec;
                    const rec = json.Item;
                    if (rec.pk !== 'GAME') {
                        continue;
                    }
                    const [meta, cbit] = rec.sk.split('#');
                    if (cbit === '1' && skipCompletedGameWithoutState(rec)) {
                        continue;
                    }
                    if (rec.state === undefined || rec.state === '') {
                        continue;
                    }
                    const g = GameFactory(meta, decompressGameState(rec.state));
                    if (g === undefined) {
                        throw new Error(`Error instantiating game record sk=${rec.sk}`);
                    }
                    if (g.stack.length < minMoves) {
                        continue;
                    }
                    let entry = samplerMap.get(meta);
                    if (entry === undefined) {
                        entry = {
                            active: new ReservoirSampler<GameRec>(1),
                            completed: new ReservoirSampler<GameRec>(1),
                        };
                        samplerMap.set(meta, entry);
                    }
                    if (cbit === '1') {
                        entry.completed.add(rec as GameRec);
                    } else {
                        entry.active.add(rec as GameRec);
                    }
                } catch {
                    // skip malformed lines
                }
            }
            ptr += chunk;
        }
    }
    return samplerMap;
}

export type { ThumbnailCandidatesSamplerEntry };