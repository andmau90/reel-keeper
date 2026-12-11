// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ApiSettingsResponse } from '@reelkeeper/shared';
import { ServerSettingsForm } from '../ServerSettingsForm';
import { restartServer } from '../restart-server';

vi.mock('../restart-server', () => ({ restartServer: vi.fn() }));

const initial: ApiSettingsResponse = {
  restartAvailable: false,
  active: {
    libraryRoot: '/media/movies',
    pollIntervalSeconds: 5,
    stabilitySeconds: 15,
    tmdbTokenConfigured: true,
  },
  saved: {
    libraryRoot: '/media/movies',
    pollIntervalSeconds: 5,
    stabilitySeconds: 15,
    tmdbTokenConfigured: true,
  },
  restartRequired: false,
  tokenChangePending: false,
  canChangeLibrary: true,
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
  afterEach(() => {
    vi.mocked(restartServer).mockReset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('saves before requesting restart and shows waiting and explicit restart failures', async () => {
    const response = { ...initial, restartAvailable: true };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(response))
      .mockResolvedValueOnce(json({ ...response, restartRequired: true }));
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    let rejectRestart: (error: Error) => void = () => {};
    vi.mocked(restartServer).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectRestart = reject;
        }),
    );
    render(<ServerSettingsForm />);
    await screen.findByLabelText('Cartella della libreria');
    fireEvent.click(screen.getByRole('button', { name: 'Salva e riavvia' }));
    await screen.findByText(/Riavvio in corso/);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(restartServer).toHaveBeenCalledOnce();
    expect(
      screen.getByRole('button', { name: 'Salva e riavvia' }),
    ).toBeDisabled();
    rejectRestart(new Error('Riavvio non confermato entro 90 secondi.'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Riavvio non confermato',
    );
    expect(screen.queryByText(/Riavvio in corso/)).not.toBeInTheDocument();
  });

  it('disables save-and-restart when the server is not supervised', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(initial)));
    render(<ServerSettingsForm />);
    await screen.findByLabelText('Cartella della libreria');
    expect(
      screen.getByRole('button', { name: 'Salva e riavvia' }),
    ).toBeDisabled();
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
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ServerSettingsForm />);
    const library = await screen.findByLabelText('Cartella della libreria');
    expect(library).toHaveValue('/media/movies');
    expect(screen.getByLabelText('Nuovo token TMDB')).toHaveValue('');
    expect(screen.getByText('/app/data')).toBeInTheDocument();
    expect(screen.getByText('127.0.0.1')).toBeInTheDocument();
    fireEvent.change(library, { target: { value: '/media/other' } });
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
    await screen.findByText(/Riavvio richiesto/);
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/settings',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          libraryRoot: '/media/other',
          pollIntervalSeconds: 8,
          stabilitySeconds: 17,
          tmdbAccessToken: 'synthetic-new-token',
          approved: true,
        }),
      }),
    );
    expect(screen.getByLabelText('Nuovo token TMDB')).toHaveValue('');
    expect(screen.getByText('/media/movies')).toBeInTheDocument();
    expect(screen.getByText(/Impostazioni salvate/)).toBeInTheDocument();
  });

  it('omits a blank replacement token and disables changing an occupied library', async () => {
    const response = { ...initial, canChangeLibrary: false };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(response))
      .mockResolvedValueOnce(json(response));
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ServerSettingsForm />);
    expect(
      await screen.findByLabelText('Cartella della libreria'),
    ).toHaveAttribute('readonly');
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    await screen.findByText(/Impostazioni salvate/);
    const request = fetch.mock.calls[1][1];
    expect(JSON.parse(request.body)).not.toHaveProperty('tmdbAccessToken');
    expect(JSON.parse(request.body).approved).toBe(true);
  });

  it('does not save when confirmation is cancelled or values are invalid', async () => {
    const fetch = vi.fn().mockResolvedValue(json(initial));
    vi.stubGlobal('fetch', fetch);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ServerSettingsForm />);
    await screen.findByLabelText('Cartella della libreria');
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    expect(confirm).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Intervallo scansioni (secondi)'), {
      target: { value: '0' },
    });
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    expect(screen.getByRole('alert')).toHaveTextContent('tempi interi');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('surfaces load errors and supports retrying without hiding the failure', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ error: 'Server non disponibile.' }, 503))
      .mockResolvedValueOnce(json(initial));
    vi.stubGlobal('fetch', fetch);
    render(<ServerSettingsForm />);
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
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<ServerSettingsForm />);
    await screen.findByLabelText('Cartella della libreria');
    fireEvent.submit(screen.getByRole('form', { name: 'Impostazioni server' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'La libreria contiene elementi.',
    );
    expect(screen.queryByText(/Impostazioni salvate/)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Salva impostazioni server' }),
      ).toBeEnabled(),
    );
  });
});
