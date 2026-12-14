export type LadderRankMode = "ogs";

export type LadderBoardSnapshot = {
    ladderId: string;
    metaGame: string;
    variants: string[];
    displayName: string;
    activeMemberCount: number;
    settledGameCount: number;
    settledGamesLast90d: number;
    upsetRate: number;
    leapfrogGameShare: number;
    avgLeapfrogSize: number;
};

export type LadderDominanceRow = {
    user: string;
    raw: number;
    normalized: number;
    rank?: number;
};

export type LadderUserValueRow = {
    user: string;
    value: number;
    ladderId?: string;
    boardCount?: number;
};

export type LadderStreakRow = {
    user: string;
    current: number;
    maxEver: number;
    ladderId?: string;
};

export type LadderUpsetRow = {
    user: string;
    upsetWins: number;
    winsAsWinner: number;
    upsetWinRate: number;
};

export type LadderLeapfrogRow = {
    user: string;
    ranksGained: number;
    leapfrogWins: number;
};

export type LadderVolatilityRow = {
    user: string;
    volatility: number;
    decisiveGames: number;
};

export type LadderActivityRow = {
    user: string;
    settledGamesAllTime: number;
    settledGamesLast90d: number;
};

export type LadderMultiLadderRow = {
    user: string;
    activeLadderCount: number;
    settledGamesAllTime: number;
};

export type LadderBoardLeaderboards = {
    dominance: LadderDominanceRow[];
    currentStreak: LadderStreakRow[];
    maxStreakEver: LadderStreakRow[];
    membershipTenureDays: LadderUserValueRow[];
    rankTenureDays: LadderUserValueRow[];
    upsetLeaders: LadderUpsetRow[];
    leapfrog: LadderLeapfrogRow[];
    rankVolatility: LadderVolatilityRow[];
    ladderActivity: LadderActivityRow[];
};

export type LadderSiteLeaderboards = LadderBoardLeaderboards & {
    dominanceRaw: LadderUserValueRow[];
    dominanceNormalized: LadderUserValueRow[];
    multiLadder: LadderMultiLadderRow[];
};

export type LadderStatsSummary = {
    activeLadderCount: number;
    uniqueActiveParticipantCount: number;
    rankMode: LadderRankMode;
    dumpExportAsOf?: string;
    dumpExportUid?: string;
    ladders: LadderBoardSnapshot[];
    site: LadderSiteLeaderboards;
    byLadder: Record<string, LadderBoardLeaderboards>;
};