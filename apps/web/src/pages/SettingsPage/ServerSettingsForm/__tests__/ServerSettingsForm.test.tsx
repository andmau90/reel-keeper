// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ApiSettingsResponse } from '@reelkeeper/shared';
import { ServerSettingsForm } from '../ServerSettingsForm';
import { mockDialog } from '../../../../test-utils/mockDialog';

const initial: ApiSettingsResponse = {
  restartAvailable: false,
  active: {
    libraryRoot: '/media/movies',
    tvLibraryRoot: '',
    pollIntervalSeconds: 5,
    stabilitySeconds: 15,
    tmdbTokenConfigured: true,
    automaticWrites: true,
    paused: false,
    exclusions: [],
  },
  saved: {
    libraryRoot: '/media/movies',
    tvLibraryRoot: '',
    pollIntervalSeconds: 5,
    stabilitySeconds: 15,
    tmdbTokenConfigured: true,
    automaticWrites: true,
    paused: false,
    exclusions: [],
  },
  restartRequired: false,
  tokenChangePending: false,
  canChangeLibrary: true,
  canChangeTvLibrary: true,
  dataDirectory: '/app/data',
  listenHost: '127.0.0.1',
  listenPort: 3000,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('ServerSettingsForm', () => {
  beforeEach(mockDialog);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('saves settings and reports that a restart is required without restarting immediately', async () => {
    const response = { ...initial, restartAvailable: true };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(response))
      .mockResolvedValueOnce(json({ ...response, restartRequired: true }));
    vi.stubGlobal('fetch', fetch);
    const onSettingsChange = vi.fn();
    const onSaveAvailabilityChange = vi.fn();
    const onSaveStatusChange = vi.fn();
    render(
      <ServerSettingsForm
        onSettingsChange={onSettingsChange}
        onSaveAvailabilityChange={onSaveAvailabilityChange}
        onSaveStatusChange={onSaveStatusChange}
      />,
    );
    await screen.findByLabelText('Cartella della libreria');
    expect(
      screen.getByRole('heading', { name: 'Configurazione attiva' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Token TMDB' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Configurazione libreria' }),
    ).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    await waitFor(() =>
      expect(onSaveStatusChange).toHaveBeenLastCalledWith(true),
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onSettingsChange).toHaveBeenCalledWith({
      ...response,
      restartRequired: true,
    });
    expect(onSaveAvailabilityChange).toHaveBeenCalledWith(true);
    expect(onSaveStatusChange).toHaveBeenLastCalledWith(true);
  });

  it('keeps the restart action out of the settings form', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(initial)));
    render(
      <ServerSettingsForm
        onSettingsChange={vi.fn()}
        onSaveAvailabilityChange={vi.fn()}
        onSaveStatusChange={vi.fn()}
      />,
    );
    await screen.findByLabelText('Cartella della libreria');
    expect(
      screen.queryByRole('button', { name: 'Salva e riavvia' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: 'Riavvia con impostazioni salvate',
      }),
    ).not.toBeInTheDocument();
  });

  it('loads redacted settings and submits all editable values with approval and a replacement token', async () => {
    const updated: ApiSettingsResponse = {
      ...initial,
      saved: {
        ...initial.saved,
        libraryRoot: '/media/other',
        tvLibraryRoot: '/media/series',
        pollIntervalSeconds: 8,
        stabilitySeconds: 17,
      },
      restartRequired: true,
      tokenChangePending: true,
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(initial))
      .mockResolvedValueOnce(json(updated));
    vi.stubGlobal('fetch', fetch);
    const onSettingsChange = vi.fn();
    render(
      <ServerSettingsForm
        onSettingsChange={onSettingsChange}
        onSaveAvailabilityChange={vi.fn()}
        onSaveStatusChange={vi.fn()}
      />,
    );
    const library = await screen.findByLabelText('Cartella della libreria');
    expect(library).toHaveValue('/media/movies');
    expect(screen.getByLabelText('Nuovo token TMDB')).toHaveValue('');
    expect(screen.getByText('/app/data')).toBeInTheDocument();
    expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    fireEvent.change(library, { target: { value: '/media/other' } });
    expect(
      screen.getByLabelText('Cartella della libreria serie TV'),
    ).toHaveValue('');
    fireEvent.change(
      screen.getByLabelText('Cartella della libreria serie TV'),
      {
        target: { value: '/media/series' },
      },
    );
    fireEvent.change(screen.getByLabelText('Intervallo scansioni (secondi)'), {
      target: { value: '8' },
    });
    fireEvent.change(screen.getByLabelText('Attesa file stabile (secondi)'), {
      target: { value: '17' },
    });
    fireEvent.change(screen.getByLabelText('Nuovo token TMDB'), {
      target: { value: 'synthetic-new-token' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    await waitFor(() => expect(onSettingsChange).toHaveBeenCalledWith(updated));
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/settings',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          libraryRoot: '/media/other',
          tvLibraryRoot: '/media/series',
          pollIntervalSeconds: 8,
          stabilitySeconds: 17,
          tmdbAccessToken: 'synthetic-new-token',
          automaticWrites: true,
          paused: false,
          exclusions: [],
          approved: true,
        }),
      }),
    );
    expect(screen.getByLabelText('Nuovo token TMDB')).toHaveValue('');
    expect(screen.getByText('/media/movies')).toBeInTheDocument();
    expect(onSettingsChange).toHaveBeenCalledWith(updated);
  });

  it('omits a blank replacement token and disables changing an occupied library', async () => {
    const response = { ...initial, canChangeLibrary: false };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(response))
      .mockResolvedValueOnce(json(response));
    vi.stubGlobal('fetch', fetch);
    render(
      <ServerSettingsForm
        onSettingsChange={vi.fn()}
        onSaveAvailabilityChange={vi.fn()}
        onSaveStatusChange={vi.fn()}
      />,
    );
    expect(
      await screen.findByLabelText('Cartella della libreria'),
    ).toHaveAttribute('readonly');
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    const request = fetch.mock.calls[1][1];
    expect(JSON.parse(request.body)).not.toHaveProperty('tmdbAccessToken');
    expect(JSON.parse(request.body).approved).toBe(true);
  });

  it('does not save when confirmation is cancelled or values are invalid', async () => {
    const fetch = vi.fn().mockResolvedValue(json(initial));
    vi.stubGlobal('fetch', fetch);
    render(
      <ServerSettingsForm
        onSettingsChange={vi.fn()}
        onSaveAvailabilityChange={vi.fn()}
        onSaveStatusChange={vi.fn()}
      />,
    );
    await screen.findByLabelText('Cartella della libreria');
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    fireEvent.click(screen.getByRole('button', { name: 'Annulla' }));
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Intervallo scansioni (secondi)'), {
      target: { value: '0' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    expect(screen.getByRole('alert')).toHaveTextContent('tempi interi');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('surfaces load errors and supports retrying without hiding the failure', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ error: 'Server non disponibile.' }, 503))
      .mockResolvedValueOnce(json(initial));
    vi.stubGlobal('fetch', fetch);
    render(
      <ServerSettingsForm
        onSettingsChange={vi.fn()}
        onSaveAvailabilityChange={vi.fn()}
        onSaveStatusChange={vi.fn()}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Server non disponibile.',
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Riprova caricamento' }),
    );
    await screen.findByLabelText('Cartella della libreria');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('surfaces rejected saves without reporting success or replacing the active values', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(initial))
      .mockResolvedValueOnce(
        json({ error: 'La libreria contiene elementi.' }, 409),
      );
    vi.stubGlobal('fetch', fetch);
    render(
      <ServerSettingsForm
        onSettingsChange={vi.fn()}
        onSaveAvailabilityChange={vi.fn()}
        onSaveStatusChange={vi.fn()}
      />,
    );
    await screen.findByLabelText('Cartella della libreria');
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    fireEvent.click(screen.getByRole('button', { name: 'Conferma' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La libreria contiene elementi.',
    );
  });
});
