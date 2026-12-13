/**
 * Filename recognition: routes a name to the episode or movie path, queries a
 * metadata provider and ranks candidates. It never applies a match itself;
 * acceptance and the >90% automatic policy are decided by the callers.
 */
import { parseMovieFilename } from '@reelkeeper/core';
import { rankMovieCandidates } from '@reelkeeper/core';
import { parseEpisodeFilename } from '@reelkeeper/core';
import type {
  MovieCandidate,
  ParsedMovieName,
  ScoredMovieCandidate,
} from '@reelkeeper/core';

/**
 * Describes the provider capability required by the movie recognizer.
 */
export interface MovieSearchProvider {
  /**
   * Searches metadata candidates by title and optional release year.
   *
   * @param query Parsed movie title.
   * @param year Parsed release year, when known.
   * @returns Candidates returned by a metadata provider.
   */
  searchMovies(query: string, year?: number): Promise<MovieCandidate[]>;
  /** Optional TV search; recognizing an episode without it throws. */
  searchTvShows?(query: string, year?: number): Promise<MovieCandidate[]>;
}

/**
 * Contains parsed input and ranked candidates for a movie filename.
 */
export interface MovieRecognitionResult {
  /** Parsed title and year, or null when no title could be extracted. */
  parsed: ParsedMovieName | null;
  /** Ranked candidates for manual selection. */
  candidates: ScoredMovieCandidate[];
  /** Indicates whether candidates are available or the item needs review. */
  status: 'candidates_found' | 'needs_review';
  /** Reason for manual review, or null when candidates were found. */
  reviewReason:
    | 'ambiguous_year'
    | 'missing_year'
    | 'no_candidates'
    | 'unparseable_filename'
    | 'multiple_episodes'
    | 'unsupported_episode_numbering'
    | 'ambiguous_series'
    | 'ambiguous_match'
    | 'invalid_episode'
    | null;
}

/**
 * Parses a filename, searches TMDB, and ranks candidates without auto-applying.
 *
 * @param filename Movie filename to recognize.
 * @param provider Metadata search provider.
 * @returns Ranked candidate results or a review outcome.
 */
export async function recognizeMovieFilename(
  filename: string,
  provider: MovieSearchProvider,
): Promise<MovieRecognitionResult> {
  // Episodes are tried first. Only plain SxxEyy numbering is auto-recognized;
  // date/absolute numbering, episode 0 and multi-episode files go to review.
  const episode = parseEpisodeFilename(filename);
  if (episode) {
    if (episode.numbering !== 'season_episode') {
      return {
        parsed: episode,
        candidates: [],
        status: 'needs_review',
        reviewReason: 'unsupported_episode_numbering',
      };
    }
    if (episode.episode === 0)
      return {
        parsed: episode,
        candidates: [],
        status: 'needs_review',
        reviewReason: 'invalid_episode',
      };
    if (!episode.title)
      return {
        parsed: null,
        candidates: [],
        status: 'needs_review',
        reviewReason: 'unparseable_filename',
      };
    if (episode.multipleEpisodes)
      return {
        parsed: episode,
        candidates: [],
        status: 'needs_review',
        reviewReason: 'multiple_episodes',
      };
    if (!provider.searchTvShows)
      throw new Error('TV series search is not configured.');
    const candidates = rankMovieCandidates(
      episode,
      await provider.searchTvShows(episode.title, episode.year ?? undefined),
    )
      // Without a year in the name, the year bonus/penalty is meaningless, so the
      // title score alone is used.
      .map((candidate) => ({
        ...candidate,
        score: episode.year === null ? candidate.titleScore : candidate.score,
      }))
      .sort((left, right) => right.score - left.score);
    // A tie for first place cannot be resolved automatically.
    const ambiguous =
      candidates.length > 1 && candidates[0]?.score === candidates[1]?.score;
    const reviewReason =
      episode.reviewReason === 'ambiguous_year'
        ? 'ambiguous_year'
        : !candidates.length
          ? 'no_candidates'
          : ambiguous
            ? 'ambiguous_series'
            : null;
    return {
      parsed: episode,
      candidates,
      status: reviewReason ? 'needs_review' : 'candidates_found',
      reviewReason,
    };
  }
  const parsed = parseMovieFilename(filename);
  if (!parsed) {
    return {
      parsed: null,
      candidates: [],
      status: 'needs_review',
      reviewReason: 'unparseable_filename',
    };
  }

  const candidates = rankMovieCandidates(
    parsed,
    await provider.searchMovies(parsed.title, parsed.year ?? undefined),
  );

  if (parsed.reviewReason || candidates.length === 0) {
    return {
      parsed,
      candidates,
      status: 'needs_review',
      reviewReason: parsed.reviewReason ?? 'no_candidates',
    };
  }

  // A tie at the top above the auto-accept threshold must not be auto-accepted.
  const topScore = candidates[0]?.score ?? 0;
  if (topScore > 90 && candidates[1]?.score === topScore) {
    return {
      parsed,
      candidates,
      status: 'needs_review',
      reviewReason: 'ambiguous_match',
    };
  }

  return {
    parsed,
    candidates,
    status: 'candidates_found',
    reviewReason: null,
  };
}
