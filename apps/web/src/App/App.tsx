import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiInboxItemSchema,
  ApiLibraryCompanionDeleteResponseSchema,
  ApiLibraryResponseSchema,
  ApiLibraryUploadResponseSchema,
  ApiMovieMetadataRefreshResponseSchema,
  ApiReplacementPreviewSchema,
  ApiVideoSelectionPreviewSchema,
  ApiVideoSelectionResponseSchema,
  type ApiReplacementPreview,
  type ApiSettingsResponse,
  type ApiInboxItem,
  type ApiLibraryFolder,
  type ApiLibraryLooseFile,
  type ApiLibrarySeries,
} from '@reelkeeper/shared';
import './App.css';
import {
  ApiRequestError,
  errorMessage,
  requestInboxItems,
  requestJson,
} from '../utils/api';
import { readRoute, type Route } from './routes';
import { useInboxEvents } from './useInboxEvents';
import { ActivityHeader } from '../components/ActivityHeader/ActivityHeader';
import { AppSidebar } from '../components/AppSidebar/AppSidebar';
import { ErrorBanner } from '../components/ErrorBanner/ErrorBanner';
import { DetailPage } from '../pages/DetailPage/DetailPage';
import { HistoryPage } from '../pages/HistoryPage/HistoryPage';
import { InboxPage } from '../pages/InboxPage/InboxPage';
import { LibraryPage } from '../pages/LibraryPage/LibraryPage';
import { SettingsPage } from '../pages/SettingsPage/SettingsPage';
import { resetServerDatabase, restartServer } from './restart-server';
import { ConfirmDialog } from '../design-system/ConfirmDialog/ConfirmDialog';
import { useConfirm } from '../design-system/ConfirmDialog/useConfirm';
import { ReplaceComparisonDialog } from '../components/detail/ReplaceComparisonDialog/ReplaceComparisonDialog';
import { formatEpisode } from '../utils/formatters';
import { useReplacementChoice } from './useReplacementChoice';
import { useVideoSelectionChoice } from './useVideoSelectionChoice';
import { VideoSelectionDialog } from '../components/detail/VideoSelectionDialog/VideoSelectionDialog';

/** Replaces the item with the same ID, or prepends it when it is new. */
const upsertItem = (
  items: ApiInboxItem[],
  item: ApiInboxItem,
): ApiInboxItem[] => {
  const index = items.findIndex((current) => current.id === item.id);
  if (index < 0) return [item, ...items];
  return items.map((current) => (current.id === item.id ? item : current));
};

/**
 * Application shell: owns routing, workspace data and every user-approved action.
 *
 * - Routing is History API based (`readRoute`/`navigate`); no router library.
 * - Inbox items are loaded over REST (paged by `requestInboxItems`), then kept
 *   live by SSE: `inbox.snapshot` replaces the list, `inbox.updated` upserts one item.
 * - The library is REST-only and is refetched after mutations. While the library
 *   page is open it is also refetched (debounced) whenever inbox items change.
 * - History data is not held here; `HistoryPage` fetches it itself on mount.
 * - Writes (accept, replace, delete, restart) go through confirmation or
 *   comparison dialogs and are sent with `approved: true`.
 */
export const App = () => {
  const confirmation = useConfirm();
  const replacement = useReplacementChoice();
  const videoSelection = useVideoSelectionChoice();
  const [isResolvingVideos, setIsResolvingVideos] = useState(false);
  const [route, setRoute] = useState<Route>(readRoute);
  const [items, setItems] = useState<ApiInboxItem[]>([]);
  const [folders, setFolders] = useState<ApiLibraryFolder[]>([]);
  const [looseFiles, setLooseFiles] = useState<ApiLibraryLooseFile[]>([]);
  const [series, setSeries] = useState<ApiLibrarySeries[]>([]);
  const [movieDeletionEnabled, setMovieDeletionEnabled] = useState(false);
  const [serverSettings, setServerSettings] =
    useState<ApiSettingsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRestarting, setIsRestarting] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [isRematching, setIsRematching] = useState(false);
  const [isDeletingCompanions, setIsDeletingCompanions] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [acceptingCandidateId, setAcceptingCandidateId] = useState<
    number | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const restartController = useRef<AbortController | null>(null);
  const handleInboxItem = useCallback((item: ApiInboxItem) => {
    setItems((current) => upsertItem(current, item));
  }, []);
  const { activity, isConnected } = useInboxEvents({
    onSnapshot: setItems,
    onItem: handleInboxItem,
    onError: setError,
  });

  const selectedItem = useMemo(
    () =>
      route.page === 'detail'
        ? items.find((item) => item.id === route.id)
        : undefined,
    [items, route],
  );
  // Video plus companion files of the selected item, looked up in the library.
  const associatedFiles = useMemo(() => {
    const videoPath = selectedItem?.videoPath;
    if (!videoPath) return [];
    const movie = [...folders, ...looseFiles].find((entry) =>
      'videoPaths' in entry
        ? entry.videoPaths.includes(videoPath)
        : entry.videoPath === videoPath,
    );
    if (movie) return [videoPath, ...movie.companions];
    for (const show of series) {
      for (const season of show.seasons) {
        const episode = season.episodes.find(
          (entry) => entry.videoPath === videoPath,
        );
        if (episode) return [videoPath, ...episode.companions];
      }
    }
    return [];
  }, [folders, looseFiles, selectedItem, series]);

  // Series poster used when an episode has no artwork of its own.
  const fallbackPosterUrl = useMemo(() => {
    const videoPath = selectedItem?.videoPath;
    if (!videoPath) return null;
    const show = series.find((entry) =>
      entry.seasons.some((season) =>
        season.episodes.some((episode) => episode.videoPath === videoPath),
      ),
    );
    return show?.posterUrl ?? null;
  }, [selectedItem, series]);

  useEffect(() => {
    const handlePopState = () => setRoute(readRoute());
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => () => restartController.current?.abort(), []);

  useEffect(() => {
    let active = true;
    Promise.all([
      requestInboxItems(),
      requestJson('/api/library', ApiLibraryResponseSchema),
    ])
      .then(([inbox, library]) => {
        if (!active) return;
        setItems(inbox.items);
        setFolders(library.folders);
        setLooseFiles(library.looseFiles);
        setSeries(library.series);
        setMovieDeletionEnabled(library.movieDeletionEnabled);
      })
      .catch((requestError: unknown) => {
        if (active) setError(errorMessage(requestError));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const navigate = (path: string) => {
    window.history.pushState({}, '', path);
    setRoute(readRoute());
    setError(null);
  };

  const refreshLibrary = async () => {
    try {
      const library = await requestJson(
        '/api/library',
        ApiLibraryResponseSchema,
      );
      setFolders(library.folders);
      setLooseFiles(library.looseFiles);
      setSeries(library.series);
      setMovieDeletionEnabled(library.movieDeletionEnabled);
      setError(null);
    } catch (requestError) {
      setError(errorMessage(requestError));
    }
  };

  const selectVideos = async (item: ApiInboxItem) => {
    if (isResolvingVideos) return;
    setIsResolvingVideos(true);
    setError(null);
    try {
      const comparison = await requestJson(
        `/api/inbox/${encodeURIComponent(item.id)}/videos`,
        ApiVideoSelectionPreviewSchema,
      );
      const choice = await videoSelection.choose(comparison);
      if (choice === 'cancel') return;
      await requestJson(
        `/api/inbox/${encodeURIComponent(item.id)}/videos/resolve`,
        ApiVideoSelectionResponseSchema,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: choice, approved: true }),
        },
      );
      await refreshLibrary();
      navigate('/inbox');
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setIsResolvingVideos(false);
    }
  };

  const deleteCompanions = async (paths: string[]) => {
    if (
      !selectedItem?.videoPath ||
      isDeletingCompanions ||
      paths.length === 0 ||
      !(await confirmation.confirm(
        `Spostare ${paths.length} ${paths.length === 1 ? 'file selezionato' : 'file selezionati'} nel cestino recuperabile? Potrai ripristinarli dalla Cronologia.`,
      ))
    )
      return;
    setIsDeletingCompanions(true);
    setError(null);
    try {
      await requestJson(
        '/api/library/companions/delete',
        ApiLibraryCompanionDeleteResponseSchema,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoPath: selectedItem.videoPath,
            filePaths: paths,
            approved: true,
          }),
        },
      );
      const library = await requestJson(
        '/api/library',
        ApiLibraryResponseSchema,
      );
      setFolders(library.folders);
      setLooseFiles(library.looseFiles);
      setSeries(library.series);
      setMovieDeletionEnabled(library.movieDeletionEnabled);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setIsDeletingCompanions(false);
    }
  };

  const uploadFiles = async (files: File[]) => {
    const videoPath = selectedItem?.videoPath;
    if (
      !videoPath ||
      isUploading ||
      files.length === 0 ||
      !(await confirmation.confirm(
        `Caricare ${files.length === 1 ? `«${files[0]?.name}»` : `${files.length} file`} nella cartella del video? I file esistenti con lo stesso nome non verranno sovrascritti.`,
      ))
    )
      return;
    setIsUploading(true);
    setError(null);
    const failures: string[] = [];
    for (const file of files) {
      try {
        await requestJson(
          `/api/library/upload?videoPath=${encodeURIComponent(videoPath)}&name=${encodeURIComponent(file.name)}`,
          ApiLibraryUploadResponseSchema,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: file,
          },
        );
      } catch (requestError) {
        failures.push(`${file.name}: ${errorMessage(requestError)}`);
      }
    }
    try {
      await refreshLibrary();
    } catch (requestError) {
      failures.push(errorMessage(requestError));
    }
    if (failures.length > 0) setError(failures.join(' · '));
    setIsUploading(false);
  };

  const deleteMovie = async () => {
    if (
      !selectedItem?.videoPath ||
      selectedItem.mediaType !== 'movie' ||
      !movieDeletionEnabled ||
      isDeletingCompanions ||
      !(await confirmation.confirm(
        'Eliminare il film e tutto il contenuto della sua cartella? I file saranno spostati nel cestino recuperabile e potrai ripristinarli dalla Cronologia.',
      ))
    )
      return;
    setIsDeletingCompanions(true);
    setError(null);
    try {
      await requestJson(
        '/api/library/movie/delete',
        ApiLibraryCompanionDeleteResponseSchema,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            videoPath: selectedItem.videoPath,
            approved: true,
          }),
        },
      );
      const library = await requestJson(
        '/api/library',
        ApiLibraryResponseSchema,
      );
      setFolders(library.folders);
      setLooseFiles(library.looseFiles);
      setSeries(library.series);
      setMovieDeletionEnabled(library.movieDeletionEnabled);
      navigate('/library/film');
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setIsDeletingCompanions(false);
    }
  };

  const restartSavedSettings = async () => {
    if (
      isRestarting ||
      !(await confirmation.confirm(
        'Riavviare il server per applicare le impostazioni salvate? Le eventuali modifiche non salvate andranno perse.',
      ))
    )
      return;
    const controller = new AbortController();
    restartController.current?.abort();
    restartController.current = controller;
    setIsRestarting(true);
    setError(null);
    try {
      await restartServer(controller.signal);
      window.location.reload();
    } catch (requestError) {
      if (!controller.signal.aborted) setError(errorMessage(requestError));
    } finally {
      if (!controller.signal.aborted) setIsRestarting(false);
    }
  };

  const resetDatabase = async () => {
    if (
      isResetting ||
      !(await confirmation.confirm(
        'Re-inizializzare il database? Inbox, abbinamenti, override, cache e cronologia saranno cancellati. I file della libreria e le impostazioni non verranno modificati. Questa azione non è annullabile.',
      ))
    )
      return;
    const controller = new AbortController();
    restartController.current?.abort();
    restartController.current = controller;
    setIsResetting(true);
    setError(null);
    try {
      await resetServerDatabase(controller.signal);
      window.location.reload();
    } catch (requestError) {
      if (!controller.signal.aborted) setError(errorMessage(requestError));
    } finally {
      if (!controller.signal.aborted) setIsResetting(false);
    }
  };

  useEffect(() => {
    // Inbox changes (e.g. organized files) alter the library; refetch debounced.
    if (route.page !== 'library') return;
    let active = true;
    const timer = window.setTimeout(() => {
      requestJson('/api/library', ApiLibraryResponseSchema)
        .then((library) => {
          if (!active) return;
          setFolders(library.folders);
          setLooseFiles(library.looseFiles);
          setSeries(library.series);
          setMovieDeletionEnabled(library.movieDeletionEnabled);
        })
        .catch((requestError: unknown) => {
          if (active) setError(errorMessage(requestError));
        });
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [items, route.page]);

  const rematch = async (item: ApiInboxItem) => {
    setIsRematching(true);
    try {
      const updatedItem = await requestJson(
        `/api/inbox/${encodeURIComponent(item.id)}/rematch`,
        ApiInboxItemSchema,
        { method: 'POST' },
      );
      setItems((current) => upsertItem(current, updatedItem));
      setError(null);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setIsRematching(false);
    }
  };

  const acceptCandidate = async (
    item: ApiInboxItem,
    tmdbId: number,
    replaceExisting = false,
  ): Promise<void> => {
    if (
      !replaceExisting &&
      !(await confirmation.confirm(
        item.mediaType === 'episode'
          ? 'Accetto questa serie, creo NFO e immagini e organizzo l’episodio nella cartella della stagione?'
          : 'Accetto questo abbinamento, creo NFO e locandine e sposto il film nella cartella dedicata?',
      ))
    )
      return;
    setAcceptingCandidateId(tmdbId);
    try {
      const result = await requestJson(
        `/api/inbox/${encodeURIComponent(item.id)}/accept`,
        ApiMovieMetadataRefreshResponseSchema,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tmdbId,
            organize: true,
            approved: true,
            ...(replaceExisting ? { replaceExisting: true } : {}),
          }),
        },
      );
      if (result.moveStatus === 'review') {
        throw new Error(
          'Impossibile organizzare il video: la destinazione richiede una verifica.',
        );
      }
      await Promise.all([
        requestInboxItems(),
        requestJson('/api/library', ApiLibraryResponseSchema),
      ]).then(([inbox, library]) => {
        setItems(inbox.items);
        setFolders(library.folders);
        setLooseFiles(library.looseFiles);
        setSeries(library.series);
        setMovieDeletionEnabled(library.movieDeletionEnabled);
      });
      setError(null);
      navigate(
        route.page === 'detail' && route.from === 'library-tv'
          ? '/library/serie-tv'
          : route.page === 'detail' && route.from === 'library-movies'
            ? '/library/film'
            : '/inbox',
      );
    } catch (requestError) {
      // Occupied destination: let the user compare, replace, or drop the new copy.
      if (
        requestError instanceof ApiRequestError &&
        requestError.code === 'destination_exists' &&
        item.videoPath
      ) {
        let comparison: ApiReplacementPreview;
        try {
          comparison = await requestJson(
            `/api/inbox/${encodeURIComponent(item.id)}/replacement?tmdbId=${tmdbId}`,
            ApiReplacementPreviewSchema,
          );
        } catch (previewError) {
          setError(errorMessage(previewError));
          return;
        }
        const choice = await replacement.choose(comparison);
        if (choice === 'replace') {
          await acceptCandidate(item, tmdbId, true);
          return;
        }
        if (choice === 'cancel') {
          setError('Destinazione occupata: nessun file è stato modificato.');
          return;
        }
        const videoPath = item.videoPath;
        const stem = videoPath
          .slice(0, videoPath.lastIndexOf('.'))
          .toLowerCase();
        // Only files sharing the video's stem (or its known artwork) are removed.
        const paths = associatedFiles.filter((path) => {
          const lower = path.toLowerCase();
          return (
            path === videoPath ||
            lower.startsWith(`${stem}.`) ||
            (lower.startsWith(`${stem}-`) &&
              /^-(?:thumb|poster|fanart|clearlogo)\./.test(
                lower.slice(stem.length),
              ))
          );
        });
        if (!paths.includes(videoPath)) {
          setError(
            'Destinazione occupata. Aggiorna la libreria prima di eliminare la nuova copia.',
          );
          return;
        }
        try {
          await requestJson(
            '/api/library/companions/delete',
            ApiLibraryCompanionDeleteResponseSchema,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                videoPath,
                filePaths: paths,
                approved: true,
              }),
            },
          );
          const library = await requestJson(
            '/api/library',
            ApiLibraryResponseSchema,
          );
          setFolders(library.folders);
          setLooseFiles(library.looseFiles);
          setSeries(library.series);
          setMovieDeletionEnabled(library.movieDeletionEnabled);
          navigate('/inbox');
        } catch (deletionError) {
          setError(errorMessage(deletionError));
        }
        return;
      }
      setError(errorMessage(requestError));
    } finally {
      setAcceptingCandidateId(null);
    }
  };

  const retryInboxErrors = async () => {
    try {
      const response = await fetch('/api/inbox/retry', { method: 'POST' });
      if (!response.ok) throw new Error('Impossibile riprovare gli elementi.');
      const inbox = await requestInboxItems();
      setItems(inbox.items);
      setError(null);
    } catch (requestError) {
      setError(errorMessage(requestError));
    }
  };

  const activeSection =
    route.page === 'detail'
      ? route.from === 'library-tv' || route.from === 'library-movies'
        ? 'library'
        : route.from
      : route.page;
  const activeLibraryCategory =
    route.page === 'library'
      ? route.category
      : route.page === 'detail' && route.from === 'library-tv'
        ? 'tv'
        : route.page === 'detail' && route.from === 'library-movies'
          ? 'movies'
          : null;

  return (
    <div className="app-shell">
      <AppSidebar
        activeSection={activeSection}
        activeLibraryCategory={activeLibraryCategory}
        inboxCount={
          items.filter(
            (item) =>
              item.status !== 'missing' &&
              item.status !== 'organized' &&
              !item.accepted,
          ).length
        }
        isConnected={isConnected}
        onNavigate={navigate}
      />
      <main className="main-panel">
        <ActivityHeader activity={activity} isConnected={isConnected} />
        <div className="page-content">
          {error && (
            <ErrorBanner message={error} onDismiss={() => setError(null)} />
          )}
          {route.page === 'inbox' && (
            <InboxPage
              items={items}
              isLoading={isLoading}
              onOpen={(id) => navigate(`/inbox/${encodeURIComponent(id)}`)}
              onRetry={() => void retryInboxErrors()}
            />
          )}
          {route.page === 'library' && (
            <LibraryPage
              folders={folders}
              looseFiles={looseFiles}
              series={series}
              category={route.category}
              isLoading={isLoading}
              onOpen={(id) =>
                navigate(
                  `/inbox/${encodeURIComponent(id)}?from=${route.category === 'tv' ? 'library-tv' : 'library-movies'}`,
                )
              }
              onRefresh={() => void refreshLibrary()}
            />
          )}
          {route.page === 'detail' && (
            <DetailPage
              item={selectedItem}
              isLoading={isLoading}
              isRematching={isRematching}
              associatedFiles={associatedFiles}
              fallbackPosterUrl={fallbackPosterUrl}
              isDeletingFiles={isDeletingCompanions}
              isUploading={isUploading}
              acceptingCandidateId={acceptingCandidateId}
              onBack={() =>
                navigate(
                  route.from === 'library-tv'
                    ? '/library/serie-tv'
                    : route.from === 'library-movies'
                      ? '/library/film'
                      : '/inbox',
                )
              }
              onRematch={() => selectedItem && void rematch(selectedItem)}
              isResolvingVideos={isResolvingVideos}
              onSelectVideos={() =>
                selectedItem && void selectVideos(selectedItem)
              }
              onDeleteFiles={(paths) => void deleteCompanions(paths)}
              onUploadFiles={(files) => void uploadFiles(files)}
              onDeleteMovie={() => void deleteMovie()}
              isDeletingMovie={isDeletingCompanions}
              movieDeletionEnabled={movieDeletionEnabled}
              onAccept={(tmdbId) =>
                selectedItem && void acceptCandidate(selectedItem, tmdbId)
              }
            />
          )}
          {route.page === 'history' && <HistoryPage />}
          {route.page === 'settings' && (
            <SettingsPage
              settings={serverSettings}
              isRestarting={isRestarting}
              isResetting={isResetting}
              onSettingsChange={setServerSettings}
              onRestart={() => void restartSavedSettings()}
              onReset={() => void resetDatabase()}
            />
          )}
        </div>
      </main>
      {confirmation.message !== null && (
        <ConfirmDialog
          message={confirmation.message}
          onCancel={() => confirmation.respond(false)}
          onConfirm={() => confirmation.respond(true)}
        />
      )}
      {videoSelection.preview !== null && (
        <VideoSelectionDialog
          preview={videoSelection.preview}
          onCancel={() => videoSelection.respond('cancel')}
          onKeepLeft={() => videoSelection.respond('keep_left')}
          onKeepRight={() => videoSelection.respond('keep_right')}
          onSplit={() => videoSelection.respond('split')}
        />
      )}
      {replacement.preview !== null && (
        <ReplaceComparisonDialog
          preview={replacement.preview}
          episodeLabel={
            selectedItem?.mediaType === 'episode'
              ? formatEpisode(selectedItem.season, selectedItem.episode)
              : null
          }
          onCancel={() => replacement.respond('cancel')}
          onAcceptLeft={() => replacement.respond('keep_original')}
          onAcceptRight={() => replacement.respond('replace')}
        />
      )}
    </div>
  );
};
