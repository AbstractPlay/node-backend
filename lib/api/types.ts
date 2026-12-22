export type UserSettings = {
  [k: string]: any;
  all?: {
    [k: string]: any;
    annotate?: boolean;
    notifications?: {
      gameStart: boolean;
      gameEnd: boolean;
      challenges: boolean;
      yourturn: boolean;
      tournamentStart: boolean;
      tournamentEnd: boolean;
      eventEnd: boolean;
    };
    pushNotifications?: {
      gameStart: boolean;
      gameEnd: boolean;
      challenges: boolean;
      yourturn: boolean;
      tournamentStart: boolean;
      tournamentEnd: boolean;
      eventEnd: boolean;
      announcements: boolean;
    };
    inAppNotifications?: {
      challenges: boolean;
      gameStart: boolean;
      gameEnd: boolean;
      ratingChange: boolean;
      eventInvitation: boolean;
      ladderInvitation: boolean;
      tournamentInvitation: boolean;
      eventEnd: boolean;
      completedGameChat: boolean;
      tournamentChat: boolean;
      tournamentStart: boolean;
      tournamentEnd: boolean;
      ladderChat?: boolean;
      ladderJoin?: boolean;
      ladderLeave?: boolean;
      ladderActive?: boolean;
      ladderPointsGain?: boolean;
      ladderPointsLoss?: boolean;
      ladderRankUp?: boolean;
      ladderRankDown?: boolean;
      ladderBoot?: boolean;
      ladderDecay?: boolean;
      bots?: boolean;
    };
  };
};

export type UserLastSeen = {
  id: string;
  name: string;
  lastSeen?: number;
};

export type User = {
  id: string;
  name: string;
  time?: number;
  effectiveRemainingMs?: number;
  clockPaused?: boolean;
  onVacation?: boolean;
  vacationScheduled?: boolean;
  settings?: UserSettings;
  draw?: string;
};

export type UsersData = {
  id: string;
  name: string;
  country: string;
  lastSeen: number;
  stars: string[];
  bggid?: string;
  avatarStyle?: string;
  avatarSeed?: string;
  bot: boolean;
  admin?: boolean;
  onVacation?: boolean;
};

export type PartialClaims = {
  sub: string;
  email: string;
  email_verified: boolean;
};
