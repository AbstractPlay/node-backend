'use strict';

import type { S3Client } from '@aws-sdk/client-s3';
import { putRecordsJson } from '../utils/recordsJson.js';

type Division = {
    numGames: number;
    numCompleted: number;
    processed: boolean;
    winnerid?: string;
    winner?: string;
};

export type TournamentPlayer = {
    pk: string;
    sk: string;
    playerid: string;
    playername: string;
    once?: boolean;
    division?: number;
    score?: number;
    tiebreak?: number;
    rating?: number;
    timeout?: boolean;
};

export type IngestTournament = {
    pk: string;
    sk: string;
    id: string;
    metaGame: string;
    variants: string[];
    number: number;
    started: boolean;
    dateCreated: number;
    datePreviousEnded: number;
    nextid?: string;
    dateStarted?: number;
    dateEnded?: number;
    divisions?: {
        [division: number]: Division;
    };
    players?: TournamentPlayer[];
    waiting?: boolean;
};

type ResultsNode = {
    pid: string;
    tid: string;
    metaGame: string;
    won: boolean;
    t50: boolean;
    score: number;
};

type TournamentNode = {
    pid: string;
    tid: string;
    metaGame: string;
    variants: string[];
    dateEnded: number;
    archived: boolean;
    place: number;
    participants: number;
    score: number;
};

export type TournamentSummaryNode = {
    player: string;
    count: number;
    won: number;
    t50: number;
    scoreSum: number;
    scoreAvg: number;
    scoreMed: number;
};

export type TournamentIngestState = {
    tourneys: IngestTournament[];
    possPlayers: TournamentPlayer[];
    possTourneys: IngestTournament[];
    archivedTourneys: Set<string>;
};

export function createTournamentIngestState(): TournamentIngestState {
    return {
        tourneys: [],
        possPlayers: [],
        possTourneys: [],
        archivedTourneys: new Set(),
    };
}

export function ingestTournamentDumpItem(state: TournamentIngestState, item: Record<string, unknown>): void {
    const pk = item.pk;
    if (pk === 'COMPLETEDTOURNAMENT') {
        const rec = item as IngestTournament;
        state.tourneys.push(rec);
        state.archivedTourneys.add(rec.id);
        return;
    }
    if (pk === 'TOURNAMENT' && (item as IngestTournament).dateEnded !== undefined) {
        state.possTourneys.push(item as IngestTournament);
        return;
    }
    if (pk === 'TOURNAMENTPLAYER') {
        state.possPlayers.push(item as TournamentPlayer);
    }
}

function pushToMap<T>(m: Map<string, T[]>, key: string, value: T): void {
    if (m.has(key)) {
        m.get(key)!.push(value);
    } else {
        m.set(key, [value]);
    }
}

function sortPlayers(a: TournamentPlayer, b: TournamentPlayer): number {
    if (a.score === b.score) {
        if (a.tiebreak === b.tiebreak) {
            return b.rating! - a.rating!;
        }
        return b.tiebreak! - a.tiebreak!;
    }
    return b.score! - a.score!;
}

export function buildTournamentIngestOutputs(state: TournamentIngestState): {
    summary: TournamentSummaryNode[];
    individual: Map<string, TournamentNode[]>;
} {
    const tourneys = [...state.tourneys];
    for (const tourney of state.possTourneys) {
        const players = state.possPlayers.filter(rec => rec.sk.startsWith(tourney.id));
        const newrec = structuredClone(tourney) as IngestTournament;
        newrec.players = players;
        tourneys.push(newrec);
    }

    const summary = new Map<string, ResultsNode[]>();
    const individual = new Map<string, TournamentNode[]>();
    for (const tourney of tourneys) {
        if (tourney.divisions === undefined || tourney.players === undefined) {
            continue;
        }
        for (const [nstr, division] of Object.entries(tourney.divisions)) {
            const num = parseInt(nstr, 10);
            const players = tourney.players.filter(p => p.division === num);
            players.sort(sortPlayers);
            if (players.length > 0 && players[0]!.playerid !== division.winnerid) {
                console.log(
                    `Tournament winners differed for division ${nstr}: `
                        + `Sorted says ${players[0]!.playerid}, division says ${division.winnerid}`,
                );
            }
            for (let p = 1; p <= players.length; p++) {
                const player = players[p - 1]!;
                const won = p === 1;
                const t50 = p < (players.length / 2);
                const score = 100 * ((players.length - p) / (players.length - 1));
                const result: ResultsNode = {
                    pid: player.playerid,
                    tid: tourney.id,
                    metaGame: tourney.metaGame,
                    won,
                    t50,
                    score,
                };
                const ind: TournamentNode = {
                    pid: player.playerid,
                    tid: tourney.id,
                    metaGame: tourney.metaGame,
                    variants: tourney.variants,
                    archived: state.archivedTourneys.has(tourney.id),
                    dateEnded: tourney.dateEnded!,
                    place: p,
                    participants: players.length,
                    score,
                };
                pushToMap(summary, player.playerid, result);
                pushToMap(individual, player.playerid, ind);
            }
        }
    }

    const finalSummary: TournamentSummaryNode[] = [];
    for (const [player, entries] of summary.entries()) {
        const count = entries.length;
        const won = entries.filter(r => r.won).length;
        const t50 = entries.filter(r => r.t50).length;
        const scores = entries.map(r => r.score);
        const scoreSum = scores.reduce((acc, curr) => acc + curr, 0);
        const scoreAvg = scoreSum / scores.length;
        scores.sort((a, b) => a - b);
        let scoreMed: number;
        if (scores.length % 2 === 0) {
            const rightIdx = scores.length / 2;
            const leftIdx = rightIdx - 1;
            scoreMed = (scores[leftIdx]! + scores[rightIdx]!) / 2;
        } else {
            scoreMed = scores[Math.floor(scores.length / 2)]!;
        }
        finalSummary.push({
            player,
            count,
            won,
            t50,
            scoreSum,
            scoreAvg,
            scoreMed,
        });
    }

    return { summary: finalSummary, individual };
}

export async function writeTournamentIngestOutputs(
    s3: S3Client,
    outputs: ReturnType<typeof buildTournamentIngestOutputs>,
): Promise<void> {
    await putRecordsJson(s3, 'tournament-summary.json', outputs.summary);
    for (const [player, lst] of outputs.individual.entries()) {
        await putRecordsJson(s3, `player/tournaments/${player}.json`, lst);
    }
}