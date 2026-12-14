import { applyLadderGameEndOgs } from './applyLadderGameEndOgs.js';

export type LadderFinishedGame = {
  id: string;
  ladderId: string;
  metaGame: string;
  variants?: string[];
  winner?: number[];
  players: { id: string; name?: string }[];
  state?: string;
  rated?: boolean;
  gameStarted?: number;
  gameEnded?: number;
  numMoves?: number;
};

export async function applyLadderGameEnd(game: LadderFinishedGame): Promise<void> {
  if (game.ladderId === undefined) {
    return;
  }
  if (game.rated === false) {
    console.warn(`applyLadderGameEnd: game ${game.id} has ladderId but rated=false`);
    return;
  }
  await applyLadderGameEndOgs(game);
}