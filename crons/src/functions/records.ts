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
import { putRecordsJson } from "../utils/recordsJson.js";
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
    readLatestDumpExport,
    streamDumpExportItems,
    writeLatestDumpExportPointer,
} from "../utils/dumpExport.js";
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

const REGION = "us-east-1";
const s3 = new S3Client({region: REGION});
const REC_BUCKET = "records.abstractplay.com";
const OPS_BUCKET = "private-ops-153672715141-us-east-1-an";

function ingestRecordsDumpItem(
    rec: Record<string, unknown>,
    ctx: {
        justGames: GameRec[];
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
    },
): void {
    ingestCooccurDumpItem(ctx.cooccur, rec);
    ingestTournamentDumpItem(ctx.tournament, rec);
    ingestRecEventsDumpItem(ctx.recEvents, rec);
    ingestLayoutEventsDumpItem(ctx.layoutEvents, rec);

    const pk = rec.pk;
    if (pk === "GAME" && typeof rec.sk === "string" && rec.sk.includes("#1#")) {
        if (skipCompletedGameWithoutState(rec)) {
            return;
        }
        ctx.justGames.push(rec as GameRec);
    } else if (pk === "TOURNAMENT" || pk === "COMPLETEDTOURNAMENT") {
        ctx.tournaments.push(rec as Tournament);
    } else if (pk === "LADDER") {
        ctx.ladders.push(rec as LadderDumpRow);
    } else if (pk === "LADDERPLAYER") {
        ctx.ladderPlayers.push(rec as LadderPlayerRecord);
    } else if (pk === "LADDERGAME") {
        ctx.ladderGames.push(rec as LadderGameRecord);
    } else if (pk === "LADDEREVENT") {
        ctx.ladderEvents.push(rec as LadderEventRecord);
    } else if (pk === "ORGEVENT") {
        ctx.events.push(rec as OrgEvent);
    } else if (pk === "ORGEVENTGAME") {
        ctx.eventGames.push(rec as OrgEventGame);
    } else if (pk === "BOT" && typeof rec.sk === "string") {
        ctx.registeredBots.add(rec.sk);
    }
}

export const handler: Handler = async (event: any, context?: any) => {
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

    const exportRef = await readLatestDumpExport(s3);
    console.log(
        `Dump export uid ${exportRef.uid} (${exportRef.dataFiles.length} data files); `
            + `asOf ${exportRef.asOfIso}`,
    );

    const justGames: GameRec[] = [];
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

    await streamDumpExportItems(s3, exportRef.dataFiles, item => {
        ingestRecordsDumpItem(item, {
            justGames,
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
        });
    });

    const recEventsArtifact = buildRecEventsIngestArtifact(recEvents, {
        exportUid: exportRef.uid,
        exportAsOf: exportRef.asOfIso,
    });
    const recEventsBytes = await writeRecEventsIngestArtifact(s3, OPS_BUCKET, recEventsArtifact);
    console.log(
        `Wrote recommendation ingest artifact (${recEventsBytes} bytes, `
            + `${recEventsArtifact.eventCount} RECOMMENDS# rows from export ${exportRef.uid})`,
    );

    const layoutEventsArtifact = buildLayoutEventsIngestArtifact(layoutEvents, {
        exportUid: exportRef.uid,
        exportAsOf: exportRef.asOfIso,
    });
    const layoutEventsBytes = await writeLayoutEventsIngestArtifact(s3, OPS_BUCKET, layoutEventsArtifact);
    console.log(
        `Wrote layout events ingest artifact (${layoutEventsBytes} bytes, `
            + `${layoutEventsArtifact.eventCount} LAYOUTEVT# rows from export ${exportRef.uid})`,
    );

    await writeLatestDumpExportPointer(s3, exportRef);

    console.log(`Found ${justGames.length} completed GAME records`);
    console.log(`Found ${registeredBots.size} registered bots`);

    const cooccurStats = cooccurIngestStats(cooccur);
    console.log(
        `Co-occurrence input: ${cooccurStats.playerCount} players, `
            + `${cooccurStats.withCompletedGames} with completed games, `
            + `${cooccurStats.withStars} with stars`,
    );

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
    for (const gdata of justGames) {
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
    console.log(`allRecs: ${allRecs.length}, metaRecs: ${[...metaRecs.keys()].length}, userRecs: ${[...userRecs.keys()].length}, eventRecs: ${[...eventRecs.keys()].length}, recordsOmitted: ${recordsOmitted}`);

    // write files to S3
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

    const cooccurArtifact = buildCooccurArtifactFromState(cooccur, new Date().toISOString());
    const cooccurBytes = await putRecordsJson(s3, COOCCUR_RECORDS_KEY, cooccurArtifact);
    console.log(
        `Wrote ${COOCCUR_RECORDS_KEY} (${cooccurBytes} bytes, `
            + `${Object.keys(cooccurArtifact.games).length} games with PMI neighbors)`,
    );

    const tournamentOutputs = buildTournamentIngestOutputs(tournament);
    console.log(
        `Tournament ingest: ${tournamentOutputs.summary.length} summary entries; `
            + `${tournamentOutputs.individual.size} individual entries`,
    );
    await writeTournamentIngestOutputs(s3, tournamentOutputs);
    console.log("Tournament summary and per-player shards done");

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

    console.log("ALL DONE");
  })
  .catch(err => {
    throw new Error(`records handler failed:\n${err}`);
  }));
};