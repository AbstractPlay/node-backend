import { formatLadderDisplayName } from "@backend/lib/ladders/displayName.js";
import { ladderGameRecordHasSnapshot } from "@backend/lib/ladders/outcomeSnapshot.js";
import { normalizeLadderPlayerRecord } from "@backend/lib/ladders/normalizePlayerRecord.js";
import { computeDefenseStreakDelta } from "@backend/lib/ladders/ogsRankSettlement.js";
import type {
    LadderEventRecord,
    LadderGameRecord,
    LadderPlayerRecord,
    LadderRankChangeRecord,
    LadderRecord,
} from "@backend/lib/ladders/types.js";
import type {
    LadderActivityRow,
    LadderBoardLeaderboards,
    LadderBoardSnapshot,
    LadderDominanceRow,
    LadderLeapfrogRow,
    LadderMultiLadderRow,
    LadderSiteLeaderboards,
    LadderStatsSummary,
    LadderStreakRow,
    LadderUpsetRow,
    LadderUserValueRow,
    LadderVolatilityRow,
} from "../types/stats/LadderStats.js";

const MS_PER_DAY = 86_400_000;
const ACTIVITY_WINDOW_MS = 90 * MS_PER_DAY;
const SITE_LEADERBOARD_CAP = 50;
const LADDER_LEADERBOARD_CAP = 25;
const UPSET_MIN_WINS = 3;
const VOLATILITY_MIN_GAMES = 3;

export type LadderStatsDumpInput = {
    ladders: LadderRecord[];
    players: LadderPlayerRecord[];
    games: LadderGameRecord[];
    events: LadderEventRecord[];
    dumpExportAsOf?: string;
    dumpExportUid?: string;
};

export type DecisiveLadderGame = {
    game: LadderGameRecord;
    ladderId: string;
    settledAt: number;
    winnerId: string;
    loserId: string;
    winnerRankBefore: number;
    loserRankBefore: number;
};

type PerUserDominanceAgg = {
    raw: number;
    normalized: number;
    bestRank: number;
    boardCount: number;
};

type PerUserStreakAgg = {
    current: number;
    maxEver: number;
    ladderIdForCurrent: string;
    ladderIdForMax: string;
};

type PerUserUpsetAgg = {
    upsetWins: number;
    winsAsWinner: number;
};

type PerUserLeapfrogAgg = {
    ranksGained: number;
    leapfrogWins: number;
};

type PerUserVolatilityAgg = {
    volatility: number;
    decisiveGames: number;
};

type PerUserActivityAgg = {
    allTime: number;
    last90d: number;
};

type PerUserTenureAgg = {
    maxMembershipDays: number;
    maxRankTenureDays: number;
    membershipLadderId?: string;
    rankTenureLadderId?: string;
};

function ladderIdFromPlayerRow(row: LadderPlayerRecord): string | undefined {
    if (row.ladderId !== undefined && row.ladderId.length > 0) {
        return row.ladderId;
    }
    if (typeof row.sk === "string") {
        const hash = row.sk.indexOf("#");
        if (hash > 0) {
            return row.sk.slice(0, hash);
        }
    }
    return undefined;
}

function ladderIdFromGameRow(row: LadderGameRecord): string | undefined {
    if (row.ladderId !== undefined && row.ladderId.length > 0) {
        return row.ladderId;
    }
    if (typeof row.sk === "string") {
        const hash = row.sk.indexOf("#");
        if (hash > 0) {
            return row.sk.slice(0, hash);
        }
    }
    return undefined;
}

function ladderIdFromEventRow(row: LadderEventRecord): string | undefined {
    if (row.ladderId !== undefined && row.ladderId.length > 0) {
        return row.ladderId;
    }
    if (typeof row.sk === "string") {
        const hash = row.sk.indexOf("#");
        if (hash > 0) {
            return row.sk.slice(0, hash);
        }
    }
    return undefined;
}

function daysBetween(asOfMs: number, sinceMs: number): number {
    if (sinceMs > asOfMs) {
        return 0;
    }
    return Math.floor((asOfMs - sinceMs) / MS_PER_DAY);
}

function normalizedDominance(N: number, rank: number): number {
    if (N <= 1) {
        return 1;
    }
    return (N - rank) / (N - 1);
}

function ranksForUserInGame(
    game: LadderGameRecord,
    userId: string,
): { before?: number; after?: number } {
    if (game.rankChanges !== undefined) {
        const rc = game.rankChanges.find((c) => c.userid === userId);
        if (rc !== undefined) {
            return { before: rc.rankBefore, after: rc.rankAfter };
        }
    }
    if (game.winnerId === userId) {
        return { before: game.winnerRankBefore, after: game.winnerRankAfter };
    }
    if (game.loserId === userId) {
        return { before: game.loserRankBefore, after: game.loserRankAfter };
    }
    return {};
}

export function parseDecisiveGame(game: LadderGameRecord, ladderId: string): DecisiveLadderGame | undefined {
    if (game.outcome !== "win") {
        return undefined;
    }
    const settledAt = game.settledAt;
    if (settledAt === undefined) {
        return undefined;
    }
    const winnerId = game.winnerId;
    const loserId = game.loserId;
    const winnerRankBefore = game.winnerRankBefore;
    const loserRankBefore = game.loserRankBefore;
    if (
        winnerId === undefined
        || loserId === undefined
        || winnerRankBefore === undefined
        || loserRankBefore === undefined
    ) {
        return undefined;
    }
    return {
        game,
        ladderId,
        settledAt,
        winnerId,
        loserId,
        winnerRankBefore,
        loserRankBefore,
    };
}

function maxLeapFromRankChanges(rankChanges: LadderRankChangeRecord[] | undefined): number {
    if (rankChanges === undefined || rankChanges.length === 0) {
        return 0;
    }
    let maxLeap = 0;
    for (const rc of rankChanges) {
        const gain = rc.rankBefore - rc.rankAfter;
        if (gain > maxLeap) {
            maxLeap = gain;
        }
    }
    return maxLeap;
}

function ranksGainedForUserInGame(game: LadderGameRecord, userId: string): number {
    if (game.rankChanges === undefined) {
        const ranks = ranksForUserInGame(game, userId);
        if (ranks.before !== undefined && ranks.after !== undefined && ranks.before > ranks.after) {
            return ranks.before - ranks.after;
        }
        return 0;
    }
    const rc = game.rankChanges.find((c) => c.userid === userId);
    if (rc === undefined) {
        return 0;
    }
    return Math.max(0, rc.rankBefore - rc.rankAfter);
}

function rankSinceMsFromEvents(
    events: LadderEventRecord[],
    ladderId: string,
    userId: string,
    currentRank: number,
): number | undefined {
    const relevant = events
        .filter((e) => ladderIdFromEventRow(e) === ladderId)
        .sort((a, b) => a.at - b.at);
    for (const ev of relevant) {
        const rc = ev.rankChanges?.find(
            (c) => c.userid === userId && c.rankAfter === currentRank && c.rankBefore !== c.rankAfter,
        );
        if (rc !== undefined) {
            return ev.at;
        }
    }
    return undefined;
}

export function computeRankTenureStartMs(
    games: DecisiveLadderGame[],
    events: LadderEventRecord[],
    ladderId: string,
    userId: string,
    currentRank: number,
    joinedAt: number,
): number {
    const userGames = games
        .filter((d) => d.winnerId === userId || d.loserId === userId)
        .sort((a, b) => b.settledAt - a.settledAt);
    for (const d of userGames) {
        const ranks = ranksForUserInGame(d.game, userId);
        const after = ranks.after;
        const before = ranks.before;
        if (after === undefined || after !== currentRank) {
            break;
        }
        if (before !== undefined && before !== after) {
            return d.settledAt;
        }
    }
    const fromEvent = rankSinceMsFromEvents(events, ladderId, userId, currentRank);
    if (fromEvent !== undefined) {
        return fromEvent;
    }
    return joinedAt;
}

export function replayMaxDefenseStreaks(
    decisiveGamesAsc: DecisiveLadderGame[],
): Map<string, { maxEver: number }> {
    const streakByUser = new Map<string, number>();
    const maxByUser = new Map<string, number>();
    for (const d of decisiveGamesAsc) {
        const wBefore = streakByUser.get(d.winnerId) ?? 0;
        const lBefore = streakByUser.get(d.loserId) ?? 0;
        const delta = computeDefenseStreakDelta(
            d.winnerId,
            d.loserId,
            d.winnerRankBefore,
            d.loserRankBefore,
            wBefore,
            lBefore,
        );
        const wAfter = delta.winnerStreakAfter ?? wBefore;
        const lAfter = delta.loserStreakAfter ?? lBefore;
        streakByUser.set(d.winnerId, wAfter);
        streakByUser.set(d.loserId, lAfter);
        maxByUser.set(d.winnerId, Math.max(maxByUser.get(d.winnerId) ?? 0, wAfter));
        maxByUser.set(d.loserId, Math.max(maxByUser.get(d.loserId) ?? 0, lAfter));
    }
    const out = new Map<string, { maxEver: number }>();
    for (const [user, max] of maxByUser.entries()) {
        out.set(user, { maxEver: max });
    }
    return out;
}

function takeTop<T>(rows: T[], cap: number): T[] {
    return rows.slice(0, cap);
}

function compareUserId(a: string, b: string): number {
    return a.localeCompare(b);
}

function sortDominanceRows(rows: LadderDominanceRow[]): LadderDominanceRow[] {
    return [...rows].sort((a, b) => {
        if (b.raw !== a.raw) {
            return b.raw - a.raw;
        }
        const ra = a.rank ?? 999_999;
        const rb = b.rank ?? 999_999;
        if (ra !== rb) {
            return ra - rb;
        }
        return compareUserId(a.user, b.user);
    });
}

function sortSiteDominanceValues(
    agg: Map<string, PerUserDominanceAgg>,
    pick: "raw" | "normalized",
): LadderUserValueRow[] {
    const rows: LadderUserValueRow[] = [];
    for (const [user, stats] of agg.entries()) {
        rows.push({
            user,
            value: pick === "raw" ? stats.raw : stats.normalized,
            boardCount: stats.boardCount,
        });
    }
    rows.sort((a, b) => {
        if (b.value !== a.value) {
            return b.value - a.value;
        }
        const sa = agg.get(a.user)!;
        const sb = agg.get(b.user)!;
        if (sa.bestRank !== sb.bestRank) {
            return sa.bestRank - sb.bestRank;
        }
        if (sb.boardCount !== sa.boardCount) {
            return sb.boardCount - sa.boardCount;
        }
        return compareUserId(a.user, b.user);
    });
    return rows;
}

function emptyBoardLeaderboards(): LadderBoardLeaderboards {
    return {
        dominance: [],
        currentStreak: [],
        maxStreakEver: [],
        membershipTenureDays: [],
        rankTenureDays: [],
        upsetLeaders: [],
        leapfrog: [],
        rankVolatility: [],
        ladderActivity: [],
    };
}

export function emptyLadderStatsSummary(asOfMs = 0): LadderStatsSummary {
    return buildLadderStats({
        ladders: [],
        players: [],
        games: [],
        events: [],
    }, asOfMs);
}

export function buildLadderStats(input: LadderStatsDumpInput, asOfMs: number): LadderStatsSummary {
    const ladderById = new Map<string, LadderRecord>();
    for (const row of input.ladders) {
        const id = row.id ?? row.sk;
        if (row.pk === "LADDER" && row.status === "active") {
            ladderById.set(id, row);
        }
    }
    const eligibleIds = new Set(ladderById.keys());

    const playersByLadder = new Map<string, LadderPlayerRecord[]>();
    const allEligibleMembers: LadderPlayerRecord[] = [];
    for (const raw of input.players) {
        if (raw.pk !== "LADDERPLAYER") {
            continue;
        }
        const row = normalizeLadderPlayerRecord(raw);
        const ladderId = ladderIdFromPlayerRow(row);
        if (ladderId === undefined || !eligibleIds.has(ladderId)) {
            continue;
        }
        if (row.membershipStatus !== "active") {
            continue;
        }
        allEligibleMembers.push(row);
        const list = playersByLadder.get(ladderId);
        if (list === undefined) {
            playersByLadder.set(ladderId, [row]);
        } else {
            list.push(row);
        }
    }

    const gamesByLadder = new Map<string, LadderGameRecord[]>();
    for (const raw of input.games) {
        if (raw.pk !== "LADDERGAME" || raw.settled !== true) {
            continue;
        }
        if (!ladderGameRecordHasSnapshot(raw)) {
            continue;
        }
        const ladderId = ladderIdFromGameRow(raw);
        if (ladderId === undefined || !eligibleIds.has(ladderId)) {
            continue;
        }
        const list = gamesByLadder.get(ladderId);
        if (list === undefined) {
            gamesByLadder.set(ladderId, [raw]);
        } else {
            list.push(raw);
        }
    }

    const eventsByLadder = new Map<string, LadderEventRecord[]>();
    for (const raw of input.events) {
        if (raw.pk !== "LADDEREVENT") {
            continue;
        }
        const ladderId = ladderIdFromEventRow(raw);
        if (ladderId === undefined || !eligibleIds.has(ladderId)) {
            continue;
        }
        const list = eventsByLadder.get(ladderId);
        if (list === undefined) {
            eventsByLadder.set(ladderId, [raw]);
        } else {
            list.push(raw);
        }
    }

    const uniqueUsers = new Set(allEligibleMembers.map((m) => m.userid));

    const siteDominance = new Map<string, PerUserDominanceAgg>();
    const siteStreak = new Map<string, PerUserStreakAgg>();
    const siteUpset = new Map<string, PerUserUpsetAgg>();
    const siteLeapfrog = new Map<string, PerUserLeapfrogAgg>();
    const siteVolatility = new Map<string, PerUserVolatilityAgg>();
    const siteActivity = new Map<string, PerUserActivityAgg>();
    const siteMembershipTenure = new Map<string, PerUserTenureAgg>();
    const siteRankTenureAgg = new Map<string, PerUserTenureAgg>();
    const userLadderCount = new Map<string, number>();
    const userSettledTotal = new Map<string, number>();

    for (const m of allEligibleMembers) {
        userLadderCount.set(m.userid, (userLadderCount.get(m.userid) ?? 0) + 1);
    }

    const boardSnapshots: LadderBoardSnapshot[] = [];
    const byLadder: Record<string, LadderBoardLeaderboards> = {};
    const activityWindowStart = asOfMs - ACTIVITY_WINDOW_MS;

    for (const [ladderId, ladder] of ladderById.entries()) {
        const members = playersByLadder.get(ladderId) ?? [];
        const rankedMembers = members.filter((m) => m.rank !== undefined);
        const N = rankedMembers.length;
        const games = gamesByLadder.get(ladderId) ?? [];
        const events = eventsByLadder.get(ladderId) ?? [];
        const decisive = games
            .map((g) => parseDecisiveGame(g, ladderId))
            .filter((d): d is DecisiveLadderGame => d !== undefined);
        const decisiveAsc = [...decisive].sort((a, b) => a.settledAt - b.settledAt);
        const maxStreakReplay = replayMaxDefenseStreaks(decisiveAsc);

        let upsetWinsBoard = 0;
        const leapMaxLeaps: number[] = [];
        let leapfrogGameCount = 0;

        const perMemberUpset = new Map<string, PerUserUpsetAgg>();
        const perMemberLeap = new Map<string, PerUserLeapfrogAgg>();
        const perMemberVol = new Map<string, PerUserVolatilityAgg>();
        const perMemberActivity = new Map<string, PerUserActivityAgg>();

        for (const d of decisive) {
            const isUpset = d.winnerRankBefore > d.loserRankBefore;
            if (isUpset) {
                upsetWinsBoard++;
            }
            const wUpset = perMemberUpset.get(d.winnerId) ?? { upsetWins: 0, winsAsWinner: 0 };
            wUpset.winsAsWinner++;
            if (isUpset) {
                wUpset.upsetWins++;
            }
            perMemberUpset.set(d.winnerId, wUpset);
            const lUpset = perMemberUpset.get(d.loserId) ?? { upsetWins: 0, winsAsWinner: 0 };
            perMemberUpset.set(d.loserId, lUpset);

            const maxLeap = maxLeapFromRankChanges(d.game.rankChanges);
            if (maxLeap > 0) {
                leapMaxLeaps.push(maxLeap);
                leapfrogGameCount++;
            }
            const wGain = ranksGainedForUserInGame(d.game, d.winnerId);
            if (wGain > 0) {
                const wl = perMemberLeap.get(d.winnerId) ?? { ranksGained: 0, leapfrogWins: 0 };
                wl.ranksGained += wGain;
                wl.leapfrogWins++;
                perMemberLeap.set(d.winnerId, wl);
            }

            for (const uid of [d.winnerId, d.loserId]) {
                const ranks = ranksForUserInGame(d.game, uid);
                if (ranks.before !== undefined && ranks.after !== undefined) {
                    const vol = perMemberVol.get(uid) ?? { volatility: 0, decisiveGames: 0 };
                    vol.volatility += Math.abs(ranks.after - ranks.before);
                    vol.decisiveGames++;
                    perMemberVol.set(uid, vol);

                    const siteVol = siteVolatility.get(uid) ?? { volatility: 0, decisiveGames: 0 };
                    siteVol.volatility += Math.abs(ranks.after - ranks.before);
                    siteVol.decisiveGames++;
                    siteVolatility.set(uid, siteVol);
                }
                const act = perMemberActivity.get(uid) ?? { allTime: 0, last90d: 0 };
                act.allTime++;
                if (d.settledAt >= activityWindowStart) {
                    act.last90d++;
                }
                perMemberActivity.set(uid, act);

                const siteAct = siteActivity.get(uid) ?? { allTime: 0, last90d: 0 };
                siteAct.allTime++;
                if (d.settledAt >= activityWindowStart) {
                    siteAct.last90d++;
                }
                siteActivity.set(uid, siteAct);
                userSettledTotal.set(uid, (userSettledTotal.get(uid) ?? 0) + 1);
            }

            if (wGain > 0) {
                const wl = siteLeapfrog.get(d.winnerId) ?? { ranksGained: 0, leapfrogWins: 0 };
                wl.ranksGained += wGain;
                wl.leapfrogWins++;
                siteLeapfrog.set(d.winnerId, wl);
            }

            const wSiteUpset = siteUpset.get(d.winnerId) ?? { upsetWins: 0, winsAsWinner: 0 };
            wSiteUpset.winsAsWinner++;
            if (isUpset) {
                wSiteUpset.upsetWins++;
            }
            siteUpset.set(d.winnerId, wSiteUpset);
            if (!siteUpset.has(d.loserId)) {
                siteUpset.set(d.loserId, { upsetWins: 0, winsAsWinner: 0 });
            }
        }

        const settledGameCount = games.length;
        const settledGamesLast90d = games.filter(
            (g) => (g.settledAt ?? 0) >= activityWindowStart,
        ).length;
        const upsetRate = decisive.length === 0 ? 0 : upsetWinsBoard / decisive.length;
        const leapfrogGameShare = decisive.length === 0 ? 0 : leapfrogGameCount / decisive.length;
        const avgLeapfrogSize = leapMaxLeaps.length === 0
            ? 0
            : leapMaxLeaps.reduce((a, b) => a + b, 0) / leapMaxLeaps.length;

        boardSnapshots.push({
            ladderId,
            metaGame: ladder.metaGame,
            variants: ladder.variants ?? [],
            displayName: formatLadderDisplayName(ladder.metaGame, ladder.variants ?? []),
            activeMemberCount: members.length,
            settledGameCount,
            settledGamesLast90d,
            upsetRate,
            leapfrogGameShare,
            avgLeapfrogSize,
        });

        const dominanceRows: LadderDominanceRow[] = [];
        for (const m of rankedMembers) {
            const rank = m.rank!;
            const raw = N - rank;
            const normalized = normalizedDominance(N, rank);
            dominanceRows.push({ user: m.userid, raw, normalized, rank });

            const siteD = siteDominance.get(m.userid) ?? {
                raw: 0,
                normalized: 0,
                bestRank: rank,
                boardCount: 0,
            };
            siteD.raw += raw;
            siteD.normalized += normalized;
            siteD.boardCount++;
            siteD.bestRank = Math.min(siteD.bestRank, rank);
            siteDominance.set(m.userid, siteD);
        }

        const streakRows: LadderStreakRow[] = members.map((m) => {
            const current = m.defenseStreak ?? 0;
            const maxEver = maxStreakReplay.get(m.userid)?.maxEver ?? 0;
            return { user: m.userid, current, maxEver };
        });

        for (const row of streakRows) {
            const existing = siteStreak.get(row.user);
            if (existing === undefined) {
                siteStreak.set(row.user, {
                    current: row.current,
                    maxEver: row.maxEver,
                    ladderIdForCurrent: ladderId,
                    ladderIdForMax: ladderId,
                });
            } else {
                if (row.current > existing.current) {
                    existing.current = row.current;
                    existing.ladderIdForCurrent = ladderId;
                }
                if (row.maxEver > existing.maxEver) {
                    existing.maxEver = row.maxEver;
                    existing.ladderIdForMax = ladderId;
                }
                siteStreak.set(row.user, existing);
            }
        }

        const membershipRows: LadderUserValueRow[] = members.map((m) => ({
            user: m.userid,
            value: daysBetween(asOfMs, m.joinedAt),
        }));
        membershipRows.sort((a, b) => b.value - a.value || compareUserId(a.user, b.user));

        for (const row of membershipRows) {
            const siteT = siteMembershipTenure.get(row.user) ?? {
                maxMembershipDays: 0,
                maxRankTenureDays: 0,
            };
            if (row.value > siteT.maxMembershipDays) {
                siteT.maxMembershipDays = row.value;
                siteT.membershipLadderId = ladderId;
            }
            siteMembershipTenure.set(row.user, siteT);
        }

        const rankTenureRows: LadderUserValueRow[] = [];
        for (const m of members) {
            if (m.rank === undefined) {
                continue;
            }
            const since = computeRankTenureStartMs(
                decisive,
                events,
                ladderId,
                m.userid,
                m.rank,
                m.joinedAt,
            );
            const days = daysBetween(asOfMs, since);
            rankTenureRows.push({ user: m.userid, value: days });
            const siteT = siteRankTenureAgg.get(m.userid) ?? {
                maxMembershipDays: 0,
                maxRankTenureDays: 0,
            };
            if (days > siteT.maxRankTenureDays) {
                siteT.maxRankTenureDays = days;
                siteT.rankTenureLadderId = ladderId;
            }
            siteRankTenureAgg.set(m.userid, siteT);
        }
        rankTenureRows.sort((a, b) => b.value - a.value || compareUserId(a.user, b.user));

        const upsetRows: LadderUpsetRow[] = [];
        for (const [user, stats] of perMemberUpset.entries()) {
            if (stats.winsAsWinner === 0) {
                continue;
            }
            upsetRows.push({
                user,
                upsetWins: stats.upsetWins,
                winsAsWinner: stats.winsAsWinner,
                upsetWinRate: stats.upsetWins / stats.winsAsWinner,
            });
        }
        upsetRows.sort((a, b) => {
            if (b.upsetWins !== a.upsetWins) {
                return b.upsetWins - a.upsetWins;
            }
            return compareUserId(a.user, b.user);
        });

        const leapRows: LadderLeapfrogRow[] = [...perMemberLeap.entries()]
            .map(([user, stats]) => ({ user, ...stats }))
            .sort((a, b) => {
                if (b.ranksGained !== a.ranksGained) {
                    return b.ranksGained - a.ranksGained;
                }
                return compareUserId(a.user, b.user);
            });

        const volRows: LadderVolatilityRow[] = [...perMemberVol.entries()]
            .filter(([, stats]) => stats.decisiveGames >= VOLATILITY_MIN_GAMES)
            .map(([user, stats]) => ({ user, volatility: stats.volatility, decisiveGames: stats.decisiveGames }))
            .sort((a, b) => b.volatility - a.volatility || compareUserId(a.user, b.user));

        const activityRows: LadderActivityRow[] = [...perMemberActivity.entries()]
            .map(([user, stats]) => ({
                user,
                settledGamesAllTime: stats.allTime,
                settledGamesLast90d: stats.last90d,
            }))
            .sort((a, b) => b.settledGamesAllTime - a.settledGamesAllTime || compareUserId(a.user, b.user));

        const sortedDominance = sortDominanceRows(dominanceRows);
        const sortedCurrentStreak = [...streakRows].sort((a, b) => {
            if (b.current !== a.current) {
                return b.current - a.current;
            }
            return compareUserId(a.user, b.user);
        });
        const sortedMaxStreak = [...streakRows].sort((a, b) => {
            if (b.maxEver !== a.maxEver) {
                return b.maxEver - a.maxEver;
            }
            return compareUserId(a.user, b.user);
        });

        byLadder[ladderId] = {
            dominance: takeTop(sortedDominance, LADDER_LEADERBOARD_CAP),
            currentStreak: takeTop(sortedCurrentStreak, LADDER_LEADERBOARD_CAP),
            maxStreakEver: takeTop(sortedMaxStreak, LADDER_LEADERBOARD_CAP),
            membershipTenureDays: takeTop(membershipRows, LADDER_LEADERBOARD_CAP),
            rankTenureDays: takeTop(rankTenureRows, LADDER_LEADERBOARD_CAP),
            upsetLeaders: takeTop(upsetRows, LADDER_LEADERBOARD_CAP),
            leapfrog: takeTop(leapRows, LADDER_LEADERBOARD_CAP),
            rankVolatility: takeTop(volRows, LADDER_LEADERBOARD_CAP),
            ladderActivity: takeTop(activityRows, LADDER_LEADERBOARD_CAP),
        };
    }

    boardSnapshots.sort((a, b) => b.settledGameCount - a.settledGameCount);

    const dominanceRawSite = takeTop(sortSiteDominanceValues(siteDominance, "raw"), SITE_LEADERBOARD_CAP);
    const dominanceNormalizedSite = takeTop(
        sortSiteDominanceValues(siteDominance, "normalized"),
        SITE_LEADERBOARD_CAP,
    );

    const siteCurrentStreak: LadderStreakRow[] = [...siteStreak.entries()]
        .map(([user, s]) => ({
            user,
            current: s.current,
            maxEver: s.maxEver,
            ladderId: s.ladderIdForCurrent,
        }))
        .sort((a, b) => b.current - a.current || compareUserId(a.user, b.user));

    const siteMaxStreak: LadderStreakRow[] = [...siteStreak.entries()]
        .map(([user, s]) => ({
            user,
            current: s.current,
            maxEver: s.maxEver,
            ladderId: s.ladderIdForMax,
        }))
        .sort((a, b) => b.maxEver - a.maxEver || compareUserId(a.user, b.user));

    const siteMembership: LadderUserValueRow[] = [...siteMembershipTenure.entries()]
        .map(([user, s]) => ({
            user,
            value: s.maxMembershipDays,
            ladderId: s.membershipLadderId,
        }))
        .sort((a, b) => b.value - a.value || compareUserId(a.user, b.user));

    const siteRankTenure: LadderUserValueRow[] = [...siteRankTenureAgg.entries()]
        .map(([user, s]) => ({
            user,
            value: s.maxRankTenureDays,
            ladderId: s.rankTenureLadderId,
        }))
        .sort((a, b) => b.value - a.value || compareUserId(a.user, b.user));

    const siteUpsetRows: LadderUpsetRow[] = [...siteUpset.entries()]
        .filter(([, s]) => s.winsAsWinner > 0 && s.upsetWins >= UPSET_MIN_WINS)
        .map(([user, s]) => ({
            user,
            upsetWins: s.upsetWins,
            winsAsWinner: s.winsAsWinner,
            upsetWinRate: s.upsetWins / s.winsAsWinner,
        }))
        .sort((a, b) => b.upsetWins - a.upsetWins || compareUserId(a.user, b.user));

    const siteLeapRows: LadderLeapfrogRow[] = [...siteLeapfrog.entries()]
        .map(([user, s]) => ({ user, ...s }))
        .sort((a, b) => b.ranksGained - a.ranksGained || compareUserId(a.user, b.user));

    const siteVolRows: LadderVolatilityRow[] = [...siteVolatility.entries()]
        .filter(([, s]) => s.decisiveGames >= VOLATILITY_MIN_GAMES)
        .map(([user, s]) => ({ user, volatility: s.volatility, decisiveGames: s.decisiveGames }))
        .sort((a, b) => b.volatility - a.volatility || compareUserId(a.user, b.user));

    const siteActivityRows: LadderActivityRow[] = [...siteActivity.entries()]
        .map(([user, s]) => ({
            user,
            settledGamesAllTime: s.allTime,
            settledGamesLast90d: s.last90d,
        }))
        .sort((a, b) => b.settledGamesAllTime - a.settledGamesAllTime || compareUserId(a.user, b.user));

    const multiLadderRows: LadderMultiLadderRow[] = [...userLadderCount.entries()]
        .map(([user, activeLadderCount]) => ({
            user,
            activeLadderCount,
            settledGamesAllTime: userSettledTotal.get(user) ?? 0,
        }))
        .sort((a, b) => {
            if (b.activeLadderCount !== a.activeLadderCount) {
                return b.activeLadderCount - a.activeLadderCount;
            }
            if (b.settledGamesAllTime !== a.settledGamesAllTime) {
                return b.settledGamesAllTime - a.settledGamesAllTime;
            }
            return compareUserId(a.user, b.user);
        });

    const siteBoard: LadderSiteLeaderboards = {
        ...emptyBoardLeaderboards(),
        dominanceRaw: dominanceRawSite,
        dominanceNormalized: dominanceNormalizedSite,
        currentStreak: takeTop(siteCurrentStreak, SITE_LEADERBOARD_CAP),
        maxStreakEver: takeTop(siteMaxStreak, SITE_LEADERBOARD_CAP),
        membershipTenureDays: takeTop(siteMembership, SITE_LEADERBOARD_CAP),
        rankTenureDays: takeTop(siteRankTenure, SITE_LEADERBOARD_CAP),
        upsetLeaders: takeTop(siteUpsetRows, SITE_LEADERBOARD_CAP),
        leapfrog: takeTop(siteLeapRows, SITE_LEADERBOARD_CAP),
        rankVolatility: takeTop(siteVolRows, SITE_LEADERBOARD_CAP),
        ladderActivity: takeTop(siteActivityRows, SITE_LEADERBOARD_CAP),
        multiLadder: takeTop(multiLadderRows, SITE_LEADERBOARD_CAP),
    };

    return {
        activeLadderCount: ladderById.size,
        uniqueActiveParticipantCount: uniqueUsers.size,
        rankMode: "ogs",
        dumpExportAsOf: input.dumpExportAsOf,
        dumpExportUid: input.dumpExportUid,
        ladders: boardSnapshots,
        site: siteBoard,
        byLadder,
    };
}