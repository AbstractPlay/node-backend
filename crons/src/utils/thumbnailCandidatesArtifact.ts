'use strict';

import type { S3Client } from '@aws-sdk/client-s3';
import { getRecordsJson, tryGetRecordsJson } from './recordsJson.js';
import {
    THUMBNAIL_CANDIDATES_MANIFEST_KEY,
    thumbnailCandidatesMetaKey,
    type ThumbnailCandidatesManifest,
    type ThumbnailCandidatesMetaArtifact,
} from '../ingest/thumbnailCandidatesIngest.js';

export async function tryLoadThumbnailCandidatesFromRecords(
    s3: S3Client,
): Promise<{ manifest: ThumbnailCandidatesManifest; artifacts: ThumbnailCandidatesMetaArtifact[] } | undefined> {
    const manifestResult = await tryGetRecordsJson<ThumbnailCandidatesManifest>(
        s3,
        THUMBNAIL_CANDIDATES_MANIFEST_KEY,
    );
    if (manifestResult === undefined) {
        return undefined;
    }
    const { data: manifest } = manifestResult;
    if (!Array.isArray(manifest.metas) || manifest.metas.length === 0) {
        return { manifest, artifacts: [] };
    }
    const artifacts: ThumbnailCandidatesMetaArtifact[] = [];
    for (const meta of manifest.metas) {
        const { data } = await getRecordsJson<ThumbnailCandidatesMetaArtifact>(
            s3,
            thumbnailCandidatesMetaKey(meta),
        );
        artifacts.push(data);
    }
    return { manifest, artifacts };
}