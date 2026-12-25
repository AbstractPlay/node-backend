import { PutObjectCommand } from "@aws-sdk/client-s3";
import { Handler } from "aws-lambda";
import { addResource, gameinfo, type APGamesInformation } from "@abstractplay/gameslib";
import { enApgames, enApresults } from "../utils/gameslibEnLocaleBundles.js";
import type { ThumbnailArtifactV1 } from "../utils/thumbnailArtifact.js";
import {
    buildThumbnailForMeta,
    errorMessage,
    logThumbnailProblemReport,
    type ThumbnailUploadFailure,
    type ThumbnailGenerationFailure,
} from "../utils/thumbnailGeneration.js";
import {
    createThumbnailS3Client,
    isProductionThumbnailGame,
    THUMB_BUCKET,
    THUMBNAIL_BROKEN_METAS,
} from "../utils/thumbnailConfig.js";
import { tryLoadThumbnailCandidatesFromRecords } from "../utils/thumbnailCandidatesArtifact.js";
import { buildThumbnailSamplerMapFromDump } from "../utils/thumbnailsDumpScan.js";
import { samplerMapFromThumbnailCandidatesArtifacts } from "../ingest/thumbnailCandidatesIngest.js";
import i18next from "i18next";
import type { i18n } from "i18next";

const s3 = createThumbnailS3Client();
const RENDER_BUCKET = process.env.RENDER_BUCKET;
const THUMBNAIL_CACHE_CONTROL = "public, max-age=86400";
const THUMBNAIL_UPLOAD_CONCURRENCY = 32;

async function runInBatches<T>(items: T[], batchSize: number, fn: (item: T) => Promise<void>): Promise<void> {
    for (let i = 0; i < items.length; i += batchSize) {
        const batch = items.slice(i, i + batchSize);
        await Promise.all(batch.map(fn));
    }
}

async function putThumbnailJson(meta: string, body: string): Promise<void> {
    const objectInput = {
        Body: body,
        CacheControl: THUMBNAIL_CACHE_CONTROL,
        ContentType: "application/json",
    };

    if (!THUMBNAIL_BROKEN_METAS.includes(meta)) {
        if (RENDER_BUCKET === undefined || RENDER_BUCKET === "") {
            throw new Error("Missing RENDER_BUCKET environment variable");
        }
        const prerenderResponse = await s3.send(
            new PutObjectCommand({
                Bucket: RENDER_BUCKET,
                Key: `${meta}.json`,
                ...objectInput,
            }),
        );
        if (prerenderResponse["$metadata"].httpStatusCode !== 200) {
            console.log(prerenderResponse);
        }
    }

    const cdnResponse = await s3.send(
        new PutObjectCommand({
            Bucket: THUMB_BUCKET,
            Key: `${meta}.json`,
            ...objectInput,
        }),
    );
    if (cdnResponse["$metadata"].httpStatusCode !== 200) {
        console.log(cdnResponse);
    }
}

export const handler: Handler = async () => {
    const i18nInstance = i18next as unknown as i18n;
    await i18nInstance
        .init({
            lng: "en",
            fallbackLng: "en",
            debug: true,
        })
        .then(async () => {
            if (!i18nInstance.isInitialized) {
                throw new Error("i18n is not initialized where it should be!");
            }
            const gamesI18n = addResource("en", undefined, {
                bundles: { apgames: enApgames, apresults: enApresults },
            });

            const gameInfoProd = ([...gameinfo.values()] as APGamesInformation[]).filter(
                isProductionThumbnailGame,
            );

            const loaded = await tryLoadThumbnailCandidatesFromRecords(s3);
            const samplerMap = loaded !== undefined
                ? samplerMapFromThumbnailCandidatesArtifacts(loaded.artifacts)
                : await buildThumbnailSamplerMapFromDump(s3);

            if (loaded !== undefined) {
                console.log(
                    `Thumbnail candidates from records ingest: export ${loaded.manifest.exportUid}, `
                        + `${loaded.manifest.metas.length} meta(s) in manifest`,
                );
            } else {
                console.log("Thumbnail candidates artifact missing; used dump fallback scan");
            }
            console.log(`GAME reservoir map: ${samplerMap.size} meta(s)`);

            const renderFailures: ThumbnailGenerationFailure[] = [];
            const generatedAt = new Date().toISOString();
            const allRecs = new Map<string, ThumbnailArtifactV1>();
            for (const [meta, entry] of samplerMap.entries()) {
                const built = buildThumbnailForMeta(
                    meta,
                    entry,
                    (key, params) => String(gamesI18n.t(key, params ?? {})),
                    generatedAt,
                );
                if (built.ok) {
                    allRecs.set(meta, built.artifact);
                } else {
                    renderFailures.push(built.failure);
                    if (built.failure.phase === "sample") {
                        console.log(
                            `No thumbnail for meta "${meta}": ${built.failure.message}`,
                        );
                    }
                }
            }
            console.log(`Generated ${allRecs.size} thumbnails`);

            const metasProd = gameInfoProd.map((rec) => rec.uid);
            const keys = [...allRecs.keys()].filter((id) => !metasProd.includes(id));
            if (keys.length > 0) {
                console.log(
                    `${keys.length} production games do not have active or completed game records, and so no thumbnail was generated: ${JSON.stringify(keys)}`,
                );
            }

            const uploadEntries = [...allRecs.entries()].map(([meta, artifact]) => ({
                meta,
                body: JSON.stringify(artifact),
            }));
            const uploadFailures: ThumbnailUploadFailure[] = [];
            await runInBatches(uploadEntries, THUMBNAIL_UPLOAD_CONCURRENCY, async ({ meta, body }) => {
                try {
                    await putThumbnailJson(meta, body);
                } catch (err) {
                    uploadFailures.push({ meta, message: errorMessage(err) });
                }
            });

            logThumbnailProblemReport({
                renderFailures,
                uploadFailures,
                generatedCount: allRecs.size,
                samplerMetaCount: samplerMap.size,
            });

            console.log("Thumbnails stored");
            console.log("ALL DONE");
        })
        .catch((err) => {
            throw new Error(`An error occurred (final catch):\n${err}`);
        });
};