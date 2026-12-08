import type { LadderDeltaTuning } from './delta.js';
import { DEFAULT_LADDER_DELTA_TUNING } from './delta.js';

export type LadderStatus = 'forming' | 'active' | 'suspended';

export type LadderMembershipStatus = 'active' | 'left';

export type StartingPointsSource = 'rating_low' | 'initial_points_default';

/** Platform ladder knobs in code (`effectiveLadderTuning()`). */
export type LadderTuning = LadderDeltaTuning & {
  paceThresholdHours: number;
  paceMultiplierMax: number;
  maxConcurrentLadderGames: number;
  rematchCooldownDays: number;
  decayAfterDaysNoActiveLadderGames: number;
  decayRatePerDay: number;
  challengeReachPercent: number;
  minActiveMembers: number;
  initialPointsDefault: number;
};

export const DEFAULT_LADDER_TUNING: LadderTuning = {
  ...DEFAULT_LADDER_DELTA_TUNING,
  paceThresholdHours: 12,
  paceMultiplierMax: 1.15,
  maxConcurrentLadderGames: 7,
  rematchCooldownDays: 3,
  decayAfterDaysNoActiveLadderGames: 45,
  decayRatePerDay: 0.004,
  challengeReachPercent: 20,
  minActiveMembers: 4,
  initialPointsDefault: 500,
};

export type LadderRecord = {
  pk: 'LADDER';
  sk: string;
  id: string;
  metaGame: string;
  variants: string[];
  status: LadderStatus;
  creatorId: string;
  minActiveMembers: number;
  activeMemberCount: number;
  activeMemberIds: string[];
  everActivated: boolean;
  dateCreated: number;
};

export type LadderSeriesRecord = {
  pk: 'LADDERSERIES';
  sk: string;
  ladderId: string;
};

export type LadderPlayerRecord = {
  pk: 'LADDERPLAYER';
  sk: string;
  ladderId: string;
  userid: string;
  points: number;
  membershipStatus: LadderMembershipStatus;
  joinedAt: number;
  lastLadderActivityAt: number;
  lastDecayAt?: number;
  activeLadderGameCount: number;
  /** Integer rank 1..N when ladder has activated (OGS mode). */
  rank?: number;
  defenseStreak?: number;
  incomingImmediateGames?: number;
  incomingGeneralGames?: number;
  startingPoints: number;
  startingPointsSource: StartingPointsSource;
  startingRatingLabel?: string;
  startingRatingLow?: number;
  startingPointsRecordedAt: number;
  startingLadderStatus: LadderStatus;
};

export type LadderRankChangeRecord = {
  userid: string;
  rankBefore: number;
  rankAfter: number;
};

export type LadderEventKind = 'join' | 'leave' | 'boot' | 'activated';

export type LadderEventRecord = {
  pk: 'LADDEREVENT';
  sk: string;
  ladderId: string;
  at: number;
  kind: LadderEventKind;
  subjectUserid: string;
  displayName?: string;
  activeMemberCountAtEvent: number;
  rankChanges?: LadderRankChangeRecord[];
  gameId?: string;
  reason?: string;
};

import type { GameEndKind } from '../gameEndMeta.js';
import type { LadderGameSnapshotAttrs } from './outcomeSnapshot.js';

export type LadderGameRecord = {
  pk: 'LADDERGAME';
  sk: string;
  ladderId: string;
  gameId: string;
  settled?: boolean;
  settledAt?: number;
  challengerId?: string;
  defenderId?: string;
  defenseSlotKind?: 'immediate_below' | 'general_below';
  movement?: string;
  activeMemberCountAtSettle?: number;
  rankChanges?: LadderRankChangeRecord[];
} & Partial<LadderGameSnapshotAttrs>;

export type { GameEndKind };

export type LadderBoardEntry = {
  userid: string;
  /** Public display name from `USERS` / `BOT` at read time (for hub when `user_names` is filtered). */
  displayName?: string;
  points: number;
  rank: number;
  activeLadderGameCount: number;
  defenseStreak?: number;
  canChallenge?: boolean;
  challengeBlockReason?: string;
};

export type LadderViewerInfo = {
  membershipStatus: LadderMembershipStatus;
  points: number;
  rank?: number;
  defenseStreak?: number;
  incomingImmediateGames?: number;
  incomingGeneralGames?: number;
};
