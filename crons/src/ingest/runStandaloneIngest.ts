'use strict';

import type { S3Client } from '@aws-sdk/client-s3';
import {
    readLatestDumpExport,
    streamDumpExportItems,
    writeLatestDumpExportPointer,
} from '../utils/dumpExport.js';
import { putRecordsJson } from '../utils/recordsJson.js';
import {
    buildCooccurArtifactFromState,
    cooccurIngestStats,
    createCooccurIngestState,
    COOCCUR_RECORDS_KEY,
    ingestCooccurDumpItem,
} from './cooccurIngest.js';
import {
    buildTournamentIngestOutputs,
    createTournamentIngestState,
    ingestTournamentDumpItem,
    writeTournamentIngestOutputs,
} from './tournamentIngest.js';
import type { GameRec } from '../types/index.js';
import { skipCompletedGameWithoutState } from '../utils/completedGameRec.js';
import {
    shouldCollectGameForMoveTimes,
} from './moveTimesIngest.js';
import { writeTtmAndMoveTimesOutputs } from './timingIngest.js';
import type { APGameRecord } from '@abstractplay/recranks';
import { getRecordsJson } from '../utils/recordsJson.js';

export async function runStandaloneCooccurIngest(s3: S3Client): Promise<void> {
    const exportRef = await readLatestDumpExport(s3);
    console.log(`Cooccur ingest: export uid ${exportRef.uid}, ${exportRef.dataFiles.length} data file(s)`);

    const state = createCooccurIngestState();
    await streamDumpExportItems(s3, exportRef.dataFiles, item => {
        ingestCooccurDumpItem(state, item);
    });
    await writeLatestDumpExportPointer(s3, exportRef);

    const stats = cooccurIngestStats(state);
    console.log(
        `Co-occurrence input: ${stats.playerCount} players, `
            + `${stats.withCompletedGames} with completed games, ${stats.withStars} with stars`,
    );

    const artifact = buildCooccurArtifactFromState(state, new Date().toISOString());
    await putRecordsJson(s3, COOCCUR_RECORDS_KEY, artifact);
    console.log(`Wrote ${COOCCUR_RECORDS_KEY} (${Object.keys(artifact.games).length} games with PMI neighbors)`);
}

export async function runStandaloneTournamentIngest(s3: S3Client): Promise<void> {
    const exportRef = await readLatestDumpExport(s3);
    console.log(`Tournament ingest: export uid ${exportRef.uid}, ${exportRef.dataFiles.length} data file(s)`);

    const state = createTournamentIngestState();
    await streamDumpExportItems(s3, exportRef.dataFiles, item => {
        ingestTournamentDumpItem(state, item);
    });
    await writeLatestDumpExportPointer(s3, exportRef);

    console.log(`Found ${state.tourneys.length} COMPLETEDTOURNAMENT records`);
    const outputs = buildTournamentIngestOutputs(state);
    console.log(
        `tournament-data: ${outputs.summary.length} summary entries; `
            + `${outputs.individual.size} individual entries`,
    );
    await writeTournamentIngestOutputs(s3, outputs);
}

export async function runStandaloneTtmIngest(s3: S3Client): Promise<void> {
    const exportRef = await readLatestDumpExport(s3);
    console.log(`TTM ingest: export uid ${exportRef.uid}, ${exportRef.dataFiles.length} data file(s)`);

    const justGames: GameRec[] = [];
    await streamDumpExportItems(s3, exportRef.dataFiles, item => {
        if (item.pk !== 'GAME' || typeof item.sk !== 'string' || !item.sk.includes('#1#')) {
            return;
        }
        if (skipCompletedGameWithoutState(item)) {
            return;
        }
        justGames.push(item as GameRec);
    });
    await writeLatestDumpExportPointer(s3, exportRef);
    console.log(`Found ${justGames.length} completed GAME records`);

    await writeTtmAndMoveTimesOutputs(s3, {
        runTtm: true,
        runMoveTimes: false,
        completedGames: justGames,
        moveTimeGames: [],
    });
}

export async function runStandaloneMoveTimesIngest(s3: S3Client): Promise<void> {
    const exportRef = await readLatestDumpExport(s3);
    console.log(`Move-times ingest: export uid ${exportRef.uid}, ${exportRef.dataFiles.length} data file(s)`);

    const moveTimeGames: GameRec[] = [];
    await streamDumpExportItems(s3, exportRef.dataFiles, item => {
        if (shouldCollectGameForMoveTimes(item)) {
            moveTimeGames.push(item as GameRec);
        }
    });
    await writeLatestDumpExportPointer(s3, exportRef);
    console.log(`Found ${moveTimeGames.length} GAME rows for move-times`);

    let histogramAllRecs: APGameRecord[] | undefined;
    let histogramOriginFallbackMs: number | undefined;
    try {
        const { data } = await getRecordsJson<APGameRecord[]>(s3, 'ALL.json');
        histogramAllRecs = data;
    } catch (err) {
        console.log(`Could not load ALL.json for weekly mover bucket origin; using 1y cutoff: ${err}`);
        histogramOriginFallbackMs = Date.now() - 365 * 24 * 60 * 60 * 1000;
    }

    await writeTtmAndMoveTimesOutputs(s3, {
        runTtm: false,
        runMoveTimes: true,
        completedGames: [],
        moveTimeGames,
        histogramAllRecs,
        histogramOriginFallbackMs,
    });
}