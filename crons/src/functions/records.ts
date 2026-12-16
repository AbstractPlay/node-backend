'use strict';

import {
    DeleteObjectCommand,
    S3Client,
} from "@aws-sdk/client-s3";
import { Handler } from "aws-lambda";
import { addResource } from '@abstractplay/gameslib';
import { type APGameRecord } from '@abstractplay/recranks';
import { type GameRec, type Tournament, type OrgEvent, type OrgEventGame } from "types/index.js";
import i18next from "i18next";
import type { i18n } from "i18next";
import { enApgames, enApresults } from "../utils/gameslibEnLocaleBundles.js";
import { findTournamentForGame } from "../utils/recordTournament.js";
import { ladderEventLabelForGame, type LadderDumpRow } from "../utils/recordLadder.js";
import { tournamentRecordRound } from "../utils/tournamentRecordRound.js";
import { getRecordsJson, putRecordsJson } from "../utils/recordsJson.js";
import { skipCompletedGameWithoutState } from "../utils/completedGameRec.js";
import { buildGameRecordForDumpRow } from "../utils/archiveGameRecord.js";
import { pruneOrphanMetaShards } from "../utils/pruneMetaShards.js";
import {
    aiaiBotRecordsCanonicalPlayerId,
    canonicalRecordsPlayerId,
    LEGACY_AIAI_BOT_PLAYER_ID,
    seedRegisteredBotIdsForRecords,
} from "../utils/recordsPlayerAlias.js";
import type {
    LadderEventRecord,
    LadderGameRecord,
    LadderPlayerRecord,
    LadderRecord,
} from "@backend/lib/ladders/types.js";
import { buildLadderStats } from "./summarizeLadder.js";
import {
    readDumpExport,
    streamDumpExportItems,
    writeLatestDumpExportPointer,
} from "../utils/dumpExport.js";
import {
    resolveIngestPlan,
    shouldRunIngestBuilder,
    type ResolvedIngestPlan,
} from "../ingest/ingestPlan.js";
import {
    shouldCollectGameForMoveTimes,
} from "../ingest/moveTimesIngest.js";
import { writeTtmAndMoveTimesOutputs } from "../ingest/timingIngest.js";
import { updateIngestStatusAfterRecordsPass } from "../utils/ingestStatus.js";
import {
    buildCooccurArtifactFromState,
    cooccurIngestStats,
    createCooccurIngestState,
    COOCCUR_RECORDS_KEY,
    ingestCooccurDumpItem,
} from "../ingest/cooccurIngest.js";
import {
    buildTournamentIngestOutputs,
    createTournamentIngestState,
    ingestTournamentDumpItem,
    writeTournamentIngestOutputs,
} from "../ingest/tournamentIngest.js";
import {
    buildRecEventsIngestArtifact,
    createRecEventsIngestState,
    ingestRecEventsDumpItem,
    writeRecEventsIngestArtifact,
} from "../ingest/recEventsIngest.js";
import {
    buildLayoutEventsIngestArtifact,
    createLayoutEventsIngestState,
    ingestLayoutEventsDumpItem,
    writeLayoutEventsIngestArtifact,
} from "../ingest/layoutEventsIngest.js";
import {
    createThumbnailCandidatesIngestState,
    ingestThumbnailCandidatesDumpItem,
    writeThumbnailCandidatesArtifacts,
} from "../ingest/thumbnailCandidatesIngest.js";
import {
    buildOpsCandidatesIngestArtifact,
    createOpsCandidatesIngestState,
    ingestOpsCandidatesDumpItem,
    writeOpsCandidatesIngestArtifact,
} from "../ingest/opsCandidatesIngest.js";

const DEFAULT_ABANDONED_ACCOUNT_INACTIVE_MS = 365 * 24 * 60 * 60 * 1000;

function inactiveBeforeMsFromEnv(): number {
    const raw = process.env.ABANDONED_ACCOUNT_INACTIVE_MS;
    const ms = raw !== undefined ? Number(raw) : DEFAULT_ABANDONED_ACCOUNT_INACTIVE_MS;
    return Number.isFinite(ms) ? ms : DEFAULT_ABANDONED_ACCOUNT_INACTIVE_MS;
}

const REGION = "us-east-1";
const s3 = new S3Client({region: REGION});
const REC_BUCKET = "records.abstractplay.com";
const OPS_BUCKET = "private-ops-153672715141-us-east-1-an";

function ingestRecordsDumpItem(
    rec: Record<string, unknown>,
    ctx: {
        plan: ResolvedIngestPlan;
        justGames: GameRec[];
        moveTimeGames: GameRec[];
        tournaments: Tournament[];
        ladders: LadderDumpRow[];
        ladderPlayers: LadderPlayerRecord[];
        ladderGames: LadderGameRecord[];
        ladderEvents: LadderEventRecord[];
        events: OrgEvent[];
        eventGames: OrgEventGame[];
        registeredBots: Set<string>;
        cooccur: ReturnType<typeof createCooccurIngestState>;
        tournament: ReturnType<typeof createTournamentIngestState>;
        recEvents: ReturnType<typeof createRecEventsIngestState>;
        layoutEvents: ReturnType<typeof createLayoutEventsIngestState>;
        thumbnailCandidates: ReturnType<typeof createThumbnailCandidatesIngestState>;
        opsCandidates: ReturnType<typeof createOpsCandidatesIngestState>;
    },
): void {
    if (shouldRunIngestBuilder(ctx.plan, 'opsCandidates')) {
        ingestOpsCandidatesDumpItem(ctx.opsCandidates, rec);
    }
    if (shouldRunIngestBuilder(ctx.plan, 'thumbnails')) {
        ingestThumbnailCandidatesDumpItem(ctx.thumbnailCandidates, rec);
    }
    if (shouldRunIngestBuilder(ctx.plan, 'cooccur')) {
        ingestCooccurDumpItem(ctx.cooccur, rec);
    }
    if (shouldRunIngestBuilder(ctx.plan, 'tournament')) {
        ingestTournamentDumpItem(ctx.tournament, rec);
    }
    if (shouldRunIngestBuilder(ctx.plan, 'recEvents')) {
        ingestRecEventsDumpItem(ctx.recEvents, rec);
    }
    if (shouldRunIngestBuilder(ctx.plan, 'layoutEvents')) {
        ingestLayoutEventsDumpItem(ctx.layoutEvents, rec);
    }

    const pk = rec.pk;
    const wantCompletedGame =
        shouldRunIngestBuilder(ctx.plan, 'records')
        || shouldRunIngestBuilder(ctx.plan, 'ttm');
    const wantLadderRows =
        shouldRunIngestBuilder(ctx.plan, 'records')
        || shouldRunIngestBuilder(ctx.plan, 'ladder');
    const wantRecordsContext = shouldRunIngestBuilder(ctx.plan, 'records');

    if (pk === "GAME" && typeof rec.sk === "string" && rec.sk.includes("#1#")) {
        if (skipCompletedGameWithoutState(rec)) {
            return;
        }
        if (wantCompletedGame) {
            ctx.justGames.push(rec as GameRec);
        }
    }
    if (pk === "GAME" && shouldRunIngestBuilder(ctx.plan, 'moveTimes') && shouldCollectGameForMoveTimes(rec)) {
        ctx.moveTimeGames.push(rec as GameRec);
    }
    if (!wantRecordsContext && !wantLadderRows) {
        return;
    }
    if (wantRecordsContext && (pk === "TOURNAMENT" || pk === "COMPLETEDTOURNAMENT")) {
        ctx.tournaments.push(rec as Tournament);
    } else if (wantLadderRows && pk === "LADDER") {
        ctx.ladders.push(rec as LadderDumpRow);
    } else if (wantLadderRows && pk === "LADDERPLAYER") {
        ctx.ladderPlayers.push(rec as LadderPlayerRecord);
    } else if (wantLadderRows && pk === "LADDERGAME") {
        ctx.ladderGames.push(rec as LadderGameRecord);
    } else if (wantLadderRows && pk === "LADDEREVENT") {
        ctx.ladderEvents.push(rec as LadderEventRecord);
    } else if (wantRecordsContext && pk === "ORGEVENT") {
        ctx.events.push(rec as OrgEvent);
    } else if (wantRecordsContext && pk === "ORGEVENTGAME") {
        ctx.eventGames.push(rec as OrgEventGame);
    } else if (wantRecordsContext && pk === "BOT" && typeof rec.sk === "string") {
        ctx.registeredBots.add(rec.sk);
    }
}

export const handler: Handler = async (event: unknown) => {
  const plan = resolveIngestPlan(event);
  const runRecords = shouldRunIngestBuilder(plan, 'records');
  const runLadder = shouldRunIngestBuilder(plan, 'ladder');
  const runTtm = shouldRunIngestBuilder(plan, 'ttm');
  const runMoveTimes = shouldRunIngestBuilder(plan, 'moveTimes');
  console.log(`Dump ingest builders: ${[...plan.builders].join(', ')}`);

  const i18nInstance = i18next as unknown as i18n;
  await (i18nInstance
  .init({
    lng: "en",
    fallbackLng: "en",
    debug: true,
  })
  .then(async function() {
    if (!i18nInstance.isInitialized) {
        throw new Error(`i18n is not initialized where it should be!`);
    }
    addResource("en", undefined, {
        bundles: { apgames: enApgames, apresults: enApresults },
    });

    const exportRef = await readDumpExport(s3, { exportUid: plan.exportUid });
    console.log(
        `Dump export uid ${exportRef.uid} (${exportRef.dataFiles.length} data files); `
            + `asOf ${exportRef.asOfIso}`,
    );

    const justGames: GameRec[] = [];
    const moveTimeGames: GameRec[] = [];
    const tournaments: Tournament[] = [];
    const ladders: LadderDumpRow[] = [];
    const ladderPlayers: LadderPlayerRecord[] = [];
    const ladderGames: LadderGameRecord[] = [];
    const ladderEvents: LadderEventRecord[] = [];
    const events: OrgEvent[] = [];
    const eventGames: OrgEventGame[] = [];
    const registeredBots = seedRegisteredBotIdsForRecords();
    const cooccur = createCooccurIngestState();
    const tournament = createTournamentIngestState();
    const recEvents = createRecEventsIngestState();
    const layoutEvents = createLayoutEventsIngestState();
    const thumbnailCandidates = createThumbnailCandidatesIngestState();
    const opsCandidates = createOpsCandidatesIngestState();

    await streamDumpExportItems(s3, exportRef.dataFiles, item => {
        ingestRecordsDumpItem(item, {
            plan,
            justGames,
            moveTimeGames,
            tournaments,
            ladders,
            ladderPlayers,
            ladderGames,
            ladderEvents,
            events,
            eventGames,
            registeredBots,
            cooccur,
            tournament,
            recEvents,
            layoutEvents,
            thumbnailCandidates,
            opsCandidates,
        });
    });

    await writeLatestDumpExportPointer(s3, exportRef);

    if (shouldRunIngestBuilder(plan, 'recEvents')) {
    const recEventsArtifact = buildRecEventsIngestArtifact(recEvents, {
        exportUid: exportRef.uid,
        exportAsOf: exportRef.asOfIso,
    });
    const recEventsBytes = await writeRecEventsIngestArtifact(s3, OPS_BUCKET, recEventsArtifact);
    console.log(
        `Wrote recommendation ingest artifact (${recEventsBytes} bytes, `
            + `${recEventsArtifact.eventCount} RECOMMENDS# rows from export ${exportRef.uid})`,
    );
    }

    if (shouldRunIngestBuilder(plan, 'layoutEvents')) {
    const layoutEventsArtifact = buildLayoutEventsIngestArtifact(layoutEvents, {
        exportUid: exportRef.uid,
        exportAsOf: exportRef.asOfIso,
    });
    const layoutEventsBytes = await writeLayoutEventsIngestArtifact(s3, OPS_BUCKET, layoutEventsArtifact);
    console.log(
        `Wrote layout events ingest artifact (${layoutEventsBytes} bytes, `
            + `${layoutEventsArtifact.eventCount} LAYOUTEVT# rows from export ${exportRef.uid})`,
    );
    }

    console.log(`Found ${justGames.length} completed GAME records`);
    if (runMoveTimes) {
        console.log(`Found ${moveTimeGames.length} GAME rows for move-times`);
    }
    console.log(`Found ${registeredBots.size} registered bots`);

    if (shouldRunIngestBuilder(plan, 'cooccur')) {
    const cooccurStats = cooccurIngestStats(cooccur);
    console.log(
        `Co-occurrence input: ${cooccurStats.playerCount} players, `
            + `${cooccurStats.withCompletedGames} with completed games, `
            + `${cooccurStats.withStars} with stars`,
    );
    }

    // for each game, generate a game record and categorize it
    const pushToMap = (m: Map<string, any[]>, key: string, value: any) => {
        if (m.has(key)) {
            const current = m.get(key)!;
            m.set(key, [...current, value]);
        } else {
            m.set(key, [value]);
        }
    }
    const allRecs: APGameRecord[] = [];
    const metaRecs = new Map<string, APGameRecord[]>();
    const userRecs = new Map<string, APGameRecord[]>();
    const eventRecs = new Map<string, APGameRecord[]>();
    let recordsOmitted = 0;
    if (runRecords) for (const gdata of justGames) {
        let event: string|null = null;
        let round: string|null = null;
        if (gdata.tournament !== undefined) {
            const trec = findTournamentForGame(tournaments, gdata.tournament, gdata.metaGame);
            if (trec !== undefined) {
                event = `Automated Tournament #${trec.number} (${trec.sk})`
                round = tournamentRecordRound(gdata, trec);
            } else {
                console.log(`Could not find a matching tournament record for game record "${gdata.sk}".`);
            }
        } else if (gdata.event !== undefined) {
            const erec = events.find(e => e.sk === gdata.event);
            const egrec = eventGames.find(eg => eg.sk === [gdata.event, gdata.id].join("#"));
            if (erec !== undefined && egrec !== undefined) {
                event = erec.name;
                round = egrec.round.toString();
            } else {
                console.log(`Could not find a matching event records for game record "${gdata.sk}".`)
            }
        } else if (gdata.ladderId !== undefined) {
            event = ladderEventLabelForGame(
                ladders,
                gdata.ladderId,
                gdata.metaGame,
                gdata.variants,
            );
        }
        const rec = buildGameRecordForDumpRow(gdata, {
            registeredBots,
            event,
            round,
        });
        if (rec === undefined) {
            recordsOmitted++;
            continue;
        }
        // Solo runs archive independently — multiple ALL.json rows per (userid, challenge-seed) are expected.
        allRecs.push(rec);
        pushToMap(metaRecs, gdata.metaGame, rec);
        for (const p of gdata.players) {
            pushToMap(userRecs, canonicalRecordsPlayerId(p.id), rec);
        }
        if (event !== null) {
            let id: string|undefined;
            if (gdata.tournament !== undefined) {
                id = gdata.tournament;
            } else if (gdata.event !== undefined) {
                id = gdata.event;
            } else if (gdata.ladderId !== undefined) {
                id = gdata.ladderId;
            }
            if (id !== undefined) {
                pushToMap(eventRecs, id, rec);
            }
        }
    }
    if (runRecords) {
        console.log(`allRecs: ${allRecs.length}, metaRecs: ${[...metaRecs.keys()].length}, userRecs: ${[...userRecs.keys()].length}, eventRecs: ${[...eventRecs.keys()].length}, recordsOmitted: ${recordsOmitted}`);

        await putRecordsJson(s3, "ALL.json", allRecs);
        console.log("All records done");
        for (const [meta, recs] of metaRecs.entries()) {
            await putRecordsJson(s3, `meta/${meta}.json`, recs);
        }
        console.log("Meta games done");
        for (const [player, recs] of userRecs.entries()) {
            await putRecordsJson(s3, `player/${player}.json`, recs);
        }
        console.log("Player recs done");
        const canonicalAiai = aiaiBotRecordsCanonicalPlayerId();
        if (canonicalAiai.length > 0) {
            const legacyShard = `player/${LEGACY_AIAI_BOT_PLAYER_ID}.json`;
            try {
                await s3.send(new DeleteObjectCommand({
                    Bucket: REC_BUCKET,
                    Key: legacyShard,
                }));
                console.log(`Removed legacy AiAi player shard ${legacyShard} (canonical ${canonicalAiai})`);
            } catch (err) {
                console.error(`Failed to delete legacy player shard ${legacyShard}`, err);
            }
        }
        for (const [eventid, recs] of eventRecs.entries()) {
            await putRecordsJson(s3, `event/${eventid}.json`, recs);
        }
        console.log("Event recs done");

        const pruned = await pruneOrphanMetaShards(s3, REC_BUCKET, new Set(metaRecs.keys()));
        console.log(`Pruned ${pruned.length} orphan meta shard(s)`);
    }

    if (shouldRunIngestBuilder(plan, 'cooccur')) {
        const cooccurArtifact = buildCooccurArtifactFromState(cooccur, new Date().toISOString());
        const cooccurBytes = await putRecordsJson(s3, COOCCUR_RECORDS_KEY, cooccurArtifact);
        console.log(
            `Wrote ${COOCCUR_RECORDS_KEY} (${cooccurBytes} bytes, `
                + `${Object.keys(cooccurArtifact.games).length} games with PMI neighbors)`,
        );
    }

    if (shouldRunIngestBuilder(plan, 'tournament')) {
        const tournamentOutputs = buildTournamentIngestOutputs(tournament);
        console.log(
            `Tournament ingest: ${tournamentOutputs.summary.length} summary entries; `
                + `${tournamentOutputs.individual.size} individual entries`,
        );
        await writeTournamentIngestOutputs(s3, tournamentOutputs);
        console.log("Tournament summary and per-player shards done");
    }

    if (runLadder) {
        console.log("Building ladder stats");
        const dumpExportAsOf = exportRef.asOfIso;
        const asOfMs = exportRef.asOfMs;
        const ladderStats = buildLadderStats({
            ladders: ladders as LadderRecord[],
            players: ladderPlayers,
            games: ladderGames,
            events: ladderEvents,
            dumpExportAsOf,
            dumpExportUid: exportRef.uid,
        }, asOfMs);
        const ladderStatsBytes = await putRecordsJson(s3, "ladder-stats.json", ladderStats);
        console.log(
            `Wrote ladder-stats.json (${ladderStatsBytes} bytes); `
                + `${ladderStats.activeLadderCount} active ladders, `
                + `${ladderStats.uniqueActiveParticipantCount} participants`,
        );
    }

    if (shouldRunIngestBuilder(plan, 'thumbnails')) {
        const thumbWritten = await writeThumbnailCandidatesArtifacts(s3, thumbnailCandidates, {
            exportUid: exportRef.uid,
            exportAsOf: exportRef.asOfIso,
        });
        console.log(
            `Wrote thumbnail candidate artifacts (${thumbWritten.metaCount} metas, `
                + `manifest ${thumbWritten.manifestBytes} bytes)`,
        );
    }

    if (shouldRunIngestBuilder(plan, 'opsCandidates')) {
        const inactiveBeforeMs = inactiveBeforeMsFromEnv();
        const opsArtifact = buildOpsCandidatesIngestArtifact(opsCandidates, {
            exportUid: exportRef.uid,
            exportAsOf: exportRef.asOfIso,
            inactiveBeforeMs,
        });
        const opsBytes = await writeOpsCandidatesIngestArtifact(s3, OPS_BUCKET, opsArtifact);
        console.log(
            `Wrote ops candidates ingest artifact (${opsBytes} bytes; `
                + `${opsArtifact.dashboardCruftUserIds.length} dashboard cruft users, `
                + `${opsArtifact.abandonedAccountDeletion.candidates.length} abandoned-delete candidates `
                + `from export ${exportRef.uid})`,
        );
    }

    if (runTtm || runMoveTimes) {
        let histogramAllRecs: APGameRecord[] | undefined = runRecords ? allRecs : undefined;
        let histogramOriginFallbackMs: number | undefined;
        if (runMoveTimes && !runRecords) {
            try {
                const { data } = await getRecordsJson<APGameRecord[]>(s3, 'ALL.json');
                histogramAllRecs = data;
            } catch (err) {
                console.log(`Could not load ALL.json for weekly mover bucket origin; using 1y cutoff: ${err}`);
                histogramOriginFallbackMs = Date.now() - 365 * 24 * 60 * 60 * 1000;
            }
        }
        await writeTtmAndMoveTimesOutputs(s3, {
            runTtm,
            runMoveTimes,
            completedGames: justGames,
            moveTimeGames,
            histogramAllRecs,
            histogramOriginFallbackMs,
        });
    }

    await updateIngestStatusAfterRecordsPass(s3, REC_BUCKET, {
        exportUid: exportRef.uid,
        exportAsOf: exportRef.asOfIso,
        plan,
    });

    console.log("ALL DONE");
  })
  .catch(err => {
    throw new Error(`records handler failed:\n${err}`);
  }));
};