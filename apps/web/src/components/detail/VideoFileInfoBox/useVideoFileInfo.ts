import { useEffect, useState } from 'react';
import { ApiVideoFileInfoSchema } from '@reelkeeper/shared';
import type { ApiVideoFileInfo } from '@reelkeeper/shared';
import { errorMessage, requestJson } from '../../../utils/api';

interface VideoFileInfoState {
  /** Path the state belongs to, so stale results are never shown. */
  path: string;
  file: ApiVideoFileInfo | null;
  error: string | null;
}

/** Loading state of {@link useVideoFileInfo}. */
export interface UseVideoFileInfoResult {
  file: ApiVideoFileInfo | null;
  error: string | null;
  isLoading: boolean;
}

/** Loads the technical details of a library video, ignoring superseded requests. */
export const useVideoFileInfo = (videoPath: string): UseVideoFileInfoResult => {
  const [state, setState] = useState<VideoFileInfoState | null>(null);

  useEffect(() => {
    let active = true;
    requestJson(
      `/api/library/video-info?videoPath=${encodeURIComponent(videoPath)}`,
      ApiVideoFileInfoSchema,
    )
      .then((file) => {
        if (active) setState({ path: videoPath, file, error: null });
      })
      .catch((requestError: unknown) => {
        if (active)
          setState({
            path: videoPath,
            file: null,
            error: errorMessage(requestError),
          });
      });
    return () => {
      active = false;
    };
  }, [videoPath]);

  const current = state?.path === videoPath ? state : null;
  return {
    file: current?.file ?? null,
    error: current?.error ?? null,
    isLoading: current === null,
  };
};
