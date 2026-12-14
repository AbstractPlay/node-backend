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