'use strict';

import {
    DeleteObjectCommand,
    GetObjectCommand,
    ListObjectsV2Command,
    S3Client,
    type _Object,
} from "@aws-sdk/client-s3";
import { Handler } from "aws-lambda";
import { addResource } from '@abstractplay/gameslib';
import { type APGameRecord } from '@abstractplay/recranks';
import { gunzipSync, strFromU8 } from "fflate";
import { load as loadIon } from "ion-js";
import { type BasicRec, type GameRec, type Tournament, type OrgEvent, type OrgEventGame } from "types/index.js";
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

const REGION = "us-east-1";
const s3 = new S3Client({region: REGION});
const DUMP_BUCKET = "abstractplay-db-dump";
const REC_BUCKET = "records.abstractplay.com";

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
    // scan bucket for data folder
    const command = new ListObjectsV2Command({
        Bucket: DUMP_BUCKET,
    });

    const allContents: _Object[] = [];
    try {
        let isTruncatedOuter = true;

        while (isTruncatedOuter) {
            const { Contents, IsTruncated: IsTruncatedInner, NextContinuationToken } =
            await s3.send(command);
            if (Contents === undefined) {
            throw new Error(`Could not list the bucket contents`);
            }
            allContents.push(...Contents);
            isTruncatedOuter = IsTruncatedInner || false;
            command.input.ContinuationToken = NextContinuationToken;
        }
    } catch (err) {
        console.error(err);
    }

    // find the latest `manifest-summary.json` file
    const manifests = allContents.filter(c => c.Key?.includes("manifest-summary.json"));
    manifests.sort((a, b) => b.LastModified!.toISOString().localeCompare(a.LastModified!.toISOString()));
    const latest = manifests[0];
    const match = latest.Key!.match(/^AWSDynamoDB\/(\S+)\/manifest-summary.json$/);
    if (match === null) {
        throw new Error(`Could not extract uid from "${latest.Key}"`);
    }
    // from there, extract the UID and list of associated data files
    const uid = match[1];
    const dataFiles = allContents.filter(c => c.Key?.includes(`${uid}/data/`) && c.Key?.endsWith(".ion.gz"));
    console.log(`Found the following matching data files:\n${JSON.stringify(dataFiles, null, 2)}`);

    // load the data from each data file, but only keep the GAME records
    const justGames: GameRec[] = [];
    const tournaments: Tournament[] = [];
    const ladders: LadderDumpRow[] = [];
    const ladderPlayers: LadderPlayerRecord[] = [];
    const ladderGames: LadderGameRecord[] = [];
    const ladderEvents: LadderEventRecord[] = [];
    const events: OrgEvent[] = [];
    const eventGames: OrgEventGame[] = [];
    const registeredBots = seedRegisteredBotIdsForRecords();
    for (const file of dataFiles) {
        console.log(`Loading ${file.Key}`);
        const command = new GetObjectCommand({
            Bucket: DUMP_BUCKET,
            Key: file.Key,
          });

          try {
            const response = await s3.send(command);
            // The Body object also has 'transformToByteArray' and 'transformToWebStream' methods.
            const bytes = await response.Body?.transformToByteArray();
            if (bytes !== undefined) {
                const ion = gunzipSync(bytes);
                console.log(`Processing ${ion.length} bytes`);
                let sofar = "";
                let ptr = 0;
                const chunk = 1000000;
                while (ptr < ion.length) {
                    sofar += strFromU8(ion.slice(ptr, ptr + chunk));
                    while (sofar.includes("}}\n")) {
                        const idx = sofar.indexOf("}}\n");
                        const line = sofar.substring(0, idx+2);
                        sofar = sofar.substring(idx+3);
                        try {
                            const outerRec = loadIon(line);
                            if (outerRec === null) {
                                console.log(`Could not load ION record, usually because of an empty line.\nOffending line: "${line}"`)
                            } else {
                                const json = JSON.parse(JSON.stringify(outerRec)) as BasicRec;
                                const rec = json.Item;
                                if ( (rec.pk === "GAME") && (rec.sk.includes("#1#")) ) {
                                    if (skipCompletedGameWithoutState(rec)) {
                                        continue;
                                    }
                                    justGames.push(rec as GameRec);
                                } else if (rec.pk === "TOURNAMENT" || rec.pk === "COMPLETEDTOURNAMENT") {
                                    tournaments.push(rec as Tournament);
                                } else if (rec.pk === "LADDER") {
                                    ladders.push(rec as LadderDumpRow);
                                } else if (rec.pk === "LADDERPLAYER") {
                                    ladderPlayers.push(rec as LadderPlayerRecord);
                                } else if (rec.pk === "LADDERGAME") {
                                    ladderGames.push(rec as LadderGameRecord);
                                } else if (rec.pk === "LADDEREVENT") {
                                    ladderEvents.push(rec as LadderEventRecord);
                                } else if (rec.pk === "ORGEVENT") {
                                    events.push(rec as OrgEvent);
                                } else if (rec.pk === "ORGEVENTGAME") {
                                    eventGames.push(rec as OrgEventGame);
                                } else if (rec.pk === "BOT") {
                                    registeredBots.add(rec.sk);
                                }
                            }
                        } catch (err) {
                            console.log(`An error occurred while loading an ION record: ${line}`);
                            console.error(err);
                        }
                    }
                    ptr += chunk;
                }
            } else {
                throw new Error(`Could not load bytes from ${file.Key}`);
            }
          } catch (err) {
            console.log(`An error occured while reading data files. The specific file was ${JSON.stringify(file)}`)
            console.error(err);
          }
    }
    console.log(`Found ${justGames.length} completed GAME records`);
    console.log(`Found ${registeredBots.size} registered bots`);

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

    // // only print the last 10 LoA records to console then quit
    // const loa = metaRecs.get("loa")!.slice(-10);
    // for (const rec of loa) {
    //     console.log(JSON.stringify(rec.header))
    // }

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

    console.log("Building ladder stats");
    const dumpExportAsOf = latest.LastModified?.toISOString();
    const asOfMs = latest.LastModified?.getTime() ?? Date.now();
    const ladderStats = buildLadderStats({
        ladders: ladders as LadderRecord[],
        players: ladderPlayers,
        games: ladderGames,
        events: ladderEvents,
        dumpExportAsOf,
        dumpExportUid: uid,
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
