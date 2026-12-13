/**
 * Public entry point of the pure domain core: filename/episode parsing, TMDB
 * candidate scoring and placement planning. Nothing here touches the
 * filesystem or the network, so it is safe to run anywhere.
 */
export { parseMovieFilename } from './filename-parser.js';
export { parseEpisodeFilename, episodeCode } from './episode-parser.js';
export type { ParsedEpisodeName } from './episode-parser.js';
export { planEpisodeMove } from './episode-planner.js';
export type { ParsedMovieName, ParseReviewReason } from './filename-parser.js';
export { rankMovieCandidates, scoreMovieCandidate } from './match-scoring.js';
export type {
  MovieCandidate,
  ScoredMovieCandidate,
  YearMatch,
} from './match-scoring.js';
export {
  formatMovieFolderName,
  formatMovieVideoName,
  planMove,
} from './move-planner.js';
export type {
  MovieMovePlan,
  MovePlanReviewReason,
  PlannedFileOperation,
} from './move-planner.js';
