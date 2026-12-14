'use strict';

import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import {
    createAbandonedAccountDumpCollector,
    finalizeAbandonedAccountDumpCandidates,
    finalizeDashboardCruftUserIds,
    processAbandonedAccountDumpItem,
    type AbandonedAccountDumpCollectorState,
    type AbandonedAccountDumpResult,
} from '@backend/lib/abandonedAccountDumpCandidates.js';

export const OPS_CANDIDATES_INGEST_KEY = 'internal/ops-candidates/latest.json';

export type OpsCandidatesIngestArtifact = {
    generatedAt: string;
    exportUid: string;
    exportAsOf: string;
    inactiveBeforeMs: number;
    dashboardCruftUserIds: string[];
    abandonedAccountDeletion: AbandonedAccountDumpResult;
};

export type OpsCandidatesIngestState = AbandonedAccountDumpCollectorState;

export function createOpsCandidatesIngestState(): OpsCandidatesIngestState {
    return createAbandonedAccountDumpCollector();
}

export function ingestOpsCandidatesDumpItem(
    state: OpsCandidatesIngestState,
    item: Record<string, unknown>,
): void {
    processAbandonedAccountDumpItem(state, item);
}

export function buildOpsCandidatesIngestArtifact(
    state: OpsCandidatesIngestState,
    params: {
        exportUid: string;
        exportAsOf: string;
        inactiveBeforeMs: number;
        generatedAt?: string;
    },
): OpsCandidatesIngestArtifact {
    return {
        generatedAt: params.generatedAt ?? new Date().toISOString(),
        exportUid: params.exportUid,
        exportAsOf: params.exportAsOf,
        inactiveBeforeMs: params.inactiveBeforeMs,
        dashboardCruftUserIds: finalizeDashboardCruftUserIds(state, params.inactiveBeforeMs),
        abandonedAccountDeletion: finalizeAbandonedAccountDumpCandidates(
            state,
            params.inactiveBeforeMs,
            { trackOpenChallengeDefer: true },
        ),
    };
}

export async function writeOpsCandidatesIngestArtifact(
    s3: S3Client,
    opsBucket: string,
    artifact: OpsCandidatesIngestArtifact,
): Promise<number> {
    const body = JSON.stringify(artifact);
    await s3.send(new PutObjectCommand({
        Bucket: opsBucket,
        Key: OPS_CANDIDATES_INGEST_KEY,
        Body: body,
        ContentType: 'application/json',
    }));
    return Buffer.byteLength(body, 'utf8');
}