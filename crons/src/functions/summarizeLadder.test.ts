import { describe, expect, it } from "vitest";
import type {
    LadderGameRecord,
    LadderPlayerRecord,
    LadderRecord,
} from "@backend/lib/ladders/types.js";
import {
    buildLadderStats,
    computeRankTenureStartMs,
    parseDecisiveGame,
    replayMaxDefenseStreaks,
    type DecisiveLadderGame,
} from "./summarizeLadder.js";

const AS_OF = Date.UTC(2026, 0, 15);

function activeLadder(id: string): LadderRecord {
    return {
        pk: "LADDER",
        sk: id,
        id,
        metaGame: "amazons",
        variants: [],
        status: "active",
        creatorId: "c1",
        minActiveMembers: 4,
        activeMemberCount: 3,
        activeMemberIds: [],
        everActivated: true,
        dateCreated: 0,
    };
}

function suspendedLadder(id: string): LadderRecord {
    return { ...activeLadder(id), status: "suspended" };
}

function member(
    ladderId: string,
    userid: string,
    rank: number,
    opts?: Partial<LadderPlayerRecord>,
): LadderPlayerRecord {
    return {
        pk: "LADDERPLAYER",
        sk: `${ladderId}#${userid}`,
        ladderId,
        userid,
        points: 0,
        membershipStatus: "active",
        joinedAt: Date.UTC(2025, 0, 1),
        lastLadderActivityAt: 0,
        activeLadderGameCount: 0,
        rank,
        defenseStreak: opts?.defenseStreak ?? 0,
        startingPoints: 500,
        startingPointsSource: "initial_points_default",
        startingPointsRecordedAt: 0,
        startingLadderStatus: "active",
        ...opts,
    };
}

function settledWin(
    ladderId: string,
    gameId: string,
    settledAt: number,
    winnerId: string,
    loserId: string,
    winnerRankBefore: number,
    loserRankBefore: number,
    rankChanges?: LadderGameRecord["rankChanges"],
): LadderGameRecord {
    return {
        pk: "LADDERGAME",
        sk: `${ladderId}#${gameId}`,
        ladderId,
        gameId,
        settled: true,
        settledAt,
        outcome: "win",
        playerIds: [winnerId, loserId],
        playerNames: ["A", "B"],
        winnerId,
        loserId,
        winnerRankBefore,
        loserRankBefore,
        winnerRankAfter: loserRankBefore,
        loserRankAfter: winnerRankBefore,
        rankChanges,
    };
}

describe("buildLadderStats", () => {
    it("excludes suspended ladders from all stats", () => {
        const stats = buildLadderStats({
            ladders: [suspendedLadder("L-sus"), activeLadder("L-act")],
            players: [
                member("L-sus", "u1", 1),
                member("L-act", "u2", 1),
            ],
            games: [
                settledWin("L-sus", "g1", 1000, "u1", "x", 2, 3),
                settledWin("L-act", "g2", 1000, "u2", "y", 1, 2),
            ],
            events: [],
        }, AS_OF);
        expect(stats.activeLadderCount).toBe(1);
        expect(stats.uniqueActiveParticipantCount).toBe(1);
        expect(stats.byLadder["L-sus"]).toBeUndefined();
        expect(stats.ladders.map((l) => l.ladderId)).toEqual(["L-act"]);
    });

    it("computes raw and normalized dominance and site sums", () => {
        const stats = buildLadderStats({
            ladders: [activeLadder("L1")],
            players: [
                member("L1", "top", 1),
                member("L1", "mid", 2),
                member("L1", "bot", 3),
            ],
            games: [],
            events: [],
        }, AS_OF);
        const board = stats.byLadder["L1"]!.dominance;
        expect(board.find((r) => r.user === "top")).toEqual({
            user: "top",
            raw: 2,
            normalized: 1,
            rank: 1,
        });
        expect(board.find((r) => r.user === "bot")).toMatchObject({
            raw: 0,
            normalized: 0,
        });
        expect(stats.site.dominanceRaw[0]).toMatchObject({ user: "top", value: 2 });
        expect(stats.site.dominanceNormalized[0]).toMatchObject({ user: "top", value: 1 });
    });

    it("classifies upsets by rank before", () => {
        const stats = buildLadderStats({
            ladders: [activeLadder("L1")],
            players: [
                member("L1", "low", 1),
                member("L1", "high", 2),
            ],
            games: [
                settledWin("L1", "g1", 1000, "low", "high", 2, 1),
            ],
            events: [],
        }, AS_OF);
        expect(stats.ladders[0]!.upsetRate).toBe(1);
        const upset = stats.byLadder["L1"]!.upsetLeaders.find((r) => r.user === "low");
        expect(upset).toMatchObject({ upsetWins: 1, winsAsWinner: 1, upsetWinRate: 1 });
    });
});

describe("replayMaxDefenseStreaks", () => {
    it("tracks max defense streak across replay", () => {
        const games: DecisiveLadderGame[] = [
            {
                game: settledWin("L", "g1", 1, "d", "a", 2, 5),
                ladderId: "L",
                settledAt: 1,
                winnerId: "d",
                loserId: "a",
                winnerRankBefore: 2,
                loserRankBefore: 5,
            },
            {
                game: settledWin("L", "g2", 2, "d", "b", 2, 6),
                ladderId: "L",
                settledAt: 2,
                winnerId: "d",
                loserId: "b",
                winnerRankBefore: 2,
                loserRankBefore: 6,
            },
        ];
        const max = replayMaxDefenseStreaks(games);
        expect(max.get("d")?.maxEver).toBe(2);
    });
});

describe("parseDecisiveGame", () => {
    it("requires win outcome and rank before fields", () => {
        expect(parseDecisiveGame(settledWin("L", "g", 1, "w", "l", 1, 2), "L")).toBeDefined();
        expect(parseDecisiveGame({ ...settledWin("L", "g", 1, "w", "l", 1, 2), outcome: "draw" }, "L")).toBeUndefined();
    });
});

describe("computeRankTenureStartMs", () => {
    it("uses most recent rank change onto current rank", () => {
        const games: DecisiveLadderGame[] = [
            {
                ...parseDecisiveGame(
                    settledWin("L", "g2", 2000, "u", "x", 3, 4, [
                        { userid: "u", rankBefore: 4, rankAfter: 3 },
                    ]),
                    "L",
                )!,
            },
            {
                ...parseDecisiveGame(
                    settledWin("L", "g1", 1000, "u", "y", 5, 6, [
                        { userid: "u", rankBefore: 6, rankAfter: 5 },
                    ]),
                    "L",
                )!,
            },
        ];
        const since = computeRankTenureStartMs(games, [], "L", "u", 3, 500);
        expect(since).toBe(2000);
    });
});