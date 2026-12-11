import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ApiSettingsResponseSchema,
  ApiSettingsUpdateRequestSchema,
  type ApiSettingsResponse,
} from '@reelkeeper/shared';
import { Alert } from '../../../design-system/Alert/Alert';
import { Button } from '../../../design-system/Button/Button';
import { FormField } from '../../../design-system/FormField/FormField';
import { Surface } from '../../../design-system/Surface/Surface';
import { TextInput } from '../../../design-system/TextInput/TextInput';
import { LoadingState } from '../../../components/LoadingState/LoadingState';
import { errorMessage, requestJson } from '../../../utils/api';
import './ServerSettingsForm.css';
import { restartServer } from './restart-server';

export const ServerSettingsForm = () => {
  const id = useId();
  const [settings, setSettings] = useState<ApiSettingsResponse | null>(null);
  const [libraryRoot, setLibraryRoot] = useState('');
  const [pollInterval, setPollInterval] = useState('');
  const [stability, setStability] = useState('');
  const [token, setToken] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [isRestarting, setIsRestarting] = useState(false);
  const restartController = useRef<AbortController | null>(null);

  useEffect(() => () => restartController.current?.abort(), []);

  const restart = async () => {
    const controller = new AbortController();
    restartController.current?.abort();
    restartController.current = controller;
    setIsRestarting(true);
    setError(null);
    try {
      await restartServer(controller.signal);
      window.location.reload();
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause));
    } finally {
      if (!controller.signal.aborted) setIsRestarting(false);
    }
  };

  useEffect(() => {
    let active = true;
    requestJson('/api/settings', ApiSettingsResponseSchema)
      .then((response) => {
        if (!active) return;
        setSettings(response);
        setLibraryRoot(response.saved.libraryRoot);
        setPollInterval(String(response.saved.pollIntervalSeconds));
        setStability(String(response.saved.stabilitySeconds));
      })
      .catch((cause: unknown) => {
        if (active) setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving || isRestarting) return;
    const submitter =
      event.nativeEvent instanceof SubmitEvent
        ? event.nativeEvent.submitter
        : null;
    const shouldRestart =
      submitter instanceof HTMLButtonElement && submitter.value === 'restart';
    setError(null);
    setSaved(false);
    const parsed = ApiSettingsUpdateRequestSchema.safeParse({
      libraryRoot,
      pollIntervalSeconds: Number(pollInterval),
      stabilitySeconds: Number(stability),
      ...(token.trim() ? { tmdbAccessToken: token.trim() } : {}),
      approved: true,
    });
    if (!parsed.success) {
      setError(
        'Inserisci un percorso e tempi interi tra 1 e 2147483 secondi. Il token non può contenere spazi.',
      );
      return;
    }
    if (
      !window.confirm(
        shouldRestart
          ? 'Salvare le impostazioni e riavviare il server per tutti gli utenti? Le operazioni in corso devono prima terminare.'
          : 'Salvare le impostazioni server? Saranno applicate al prossimo riavvio. Il cambio libreria non sposta i file.',
      )
    )
      return;
    setIsSaving(true);
    try {
      const response = await requestJson(
        '/api/settings',
        ApiSettingsResponseSchema,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(parsed.data),
        },
      );
      setSettings(response);
      setLibraryRoot(response.saved.libraryRoot);
      setPollInterval(String(response.saved.pollIntervalSeconds));
      setStability(String(response.saved.stabilitySeconds));
      setToken('');
      setSaved(true);
      if (shouldRestart) await restart();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Surface
      as="section"
      aria-labelledby={`${id}-heading`}
      className="server-settings"
    >
      <h2 id={`${id}-heading`}>Server e libreria</h2>
      <p className="muted-copy">
        Queste preferenze valgono per tutti gli utenti. I valori salvati hanno
        precedenza sul file .env e si applicano solo dopo il riavvio del server.
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      {isRestarting && (
        <Alert tone="info">
          Riavvio in corso… Attendo una nuova istanza e l'applicazione delle
          impostazioni. Non chiudere la pagina.
        </Alert>
      )}
      {isLoading ? (
        <LoadingState />
      ) : !settings ? (
        <Button
          onClick={() => {
            setError(null);
            setIsLoading(true);
            setAttempt((current) => current + 1);
          }}
        >
          Riprova caricamento
        </Button>
      ) : (
        <>
          {settings.restartRequired && (
            <Alert tone="warning">
              Riavvio richiesto: i valori salvati non sono ancora attivi.
              {settings.tokenChangePending &&
                ' Anche il nuovo token TMDB è in attesa di riavvio.'}
            </Alert>
          )}
          {saved && (
            <Alert tone="success">
              Impostazioni salvate.
              {settings.restartRequired
                ? ' Riavvia il server per applicarle.'
                : ' I valori coincidono con quelli attivi.'}
            </Alert>
          )}
          <form
            aria-label="Impostazioni server"
            onSubmit={(event) => void save(event)}
          >
            <fieldset disabled={isSaving || isRestarting}>
              <legend className="server-settings-legend">
                Preferenze per il prossimo avvio
              </legend>
              <FormField
                label="Cartella della libreria"
                htmlFor={`${id}-library`}
                description={
                  settings.canChangeLibrary
                    ? 'Percorso assoluto di una cartella esistente sul server. Il cambio non sposta i file.'
                    : 'Cambio bloccato: sono presenti elementi o cronologia. Per una nuova libreria usa una cartella dati separata.'
                }
              >
                <TextInput
                  id={`${id}-library`}
                  value={libraryRoot}
                  required
                  readOnly={
                    !settings.canChangeLibrary &&
                    settings.saved.libraryRoot === settings.active.libraryRoot
                  }
                  aria-describedby={`${id}-library-description`}
                  onChange={(event) => {
                    setLibraryRoot(event.target.value);
                    setSaved(false);
                  }}
                />
              </FormField>
              <div className="server-settings-timings">
                <FormField
                  label="Intervallo scansioni (secondi)"
                  htmlFor={`${id}-poll`}
                  description="Tempo tra due scansioni della libreria."
                >
                  <TextInput
                    id={`${id}-poll`}
                    type="number"
                    min={1}
                    max={2147483}
                    step={1}
                    required
                    value={pollInterval}
                    aria-describedby={`${id}-poll-description`}
                    onChange={(event) => {
                      setPollInterval(event.target.value);
                      setSaved(false);
                    }}
                  />
                </FormField>
                <FormField
                  label="Attesa file stabile (secondi)"
                  htmlFor={`${id}-stability`}
                  description="Arrotondata per eccesso a un multiplo dell'intervallo scansioni."
                >
                  <TextInput
                    id={`${id}-stability`}
                    type="number"
                    min={1}
                    max={2147483}
                    step={1}
                    required
                    value={stability}
                    aria-describedby={`${id}-stability-description`}
                    onChange={(event) => {
                      setStability(event.target.value);
                      setSaved(false);
                    }}
                  />
                </FormField>
              </div>
              <FormField
                label="Nuovo token TMDB"
                htmlFor={`${id}-token`}
                description="Lascia vuoto per mantenere il token salvato. Il valore esistente non viene mai restituito al browser."
              >
                <TextInput
                  id={`${id}-token`}
                  type="password"
                  autoComplete="new-password"
                  maxLength={4096}
                  value={token}
                  aria-describedby={`${id}-token-description`}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setSaved(false);
                  }}
                />
              </FormField>
              <p className="muted-copy">
                Token salvato:{' '}
                {settings.saved.tmdbTokenConfigured
                  ? 'configurato'
                  : 'non configurato'}
                .
              </p>
              <Button variant="primary" type="submit" isLoading={isSaving}>
                Salva impostazioni server
              </Button>
              <Button
                type="submit"
                name="action"
                value="restart"
                disabled={!settings.restartAvailable}
              >
                Salva e riavvia
              </Button>
            </fieldset>
          </form>
          {settings.restartAvailable ? (
            <Button
              disabled={isSaving || isRestarting}
              onClick={() => {
                if (
                  window.confirm(
                    'Riavviare il server con le impostazioni già salvate? Le modifiche non salvate nel modulo andranno perse.',
                  )
                ) {
                  void restart();
                }
              }}
            >
              Riavvia con impostazioni salvate
            </Button>
          ) : (
            <p className="muted-copy">
              Riavvio dalla pagina non disponibile: avvia il server tramite pnpm
              --filter @reelkeeper/server start o lo script Synology aggiornato.
            </p>
          )}
          <h3>Configurazione attiva (sola lettura)</h3>
          <dl className="server-settings-active">
            <dt>Libreria attiva</dt>
            <dd>{settings.active.libraryRoot}</dd>
            <dt>Scansione ogni</dt>
            <dd>{settings.active.pollIntervalSeconds} secondi</dd>
            <dt>Attesa stabilità effettiva</dt>
            <dd>
              {Math.ceil(
                settings.active.stabilitySeconds /
                  settings.active.pollIntervalSeconds,
              ) * settings.active.pollIntervalSeconds}{' '}
              secondi
            </dd>
            <dt>Token TMDB attivo</dt>
            <dd>
              {settings.active.tmdbTokenConfigured
                ? 'Configurato'
                : 'Non configurato'}
            </dd>
            <dt>Cartella dati e backup</dt>
            <dd>{settings.dataDirectory}</dd>
            <dt>Indirizzo server</dt>
            <dd>{settings.listenHost}</dd>
            <dt>Porta server</dt>
            <dd>{settings.listenPort}</dd>
          </dl>
          <p className="muted-copy">
            Cartella dati, host e porta si modificano solo nella configurazione
            di avvio. Il token salvato è un segreto sul server: proteggi
            l'accesso a questa pagina e alla cartella dati.
          </p>
        </>
      )}
    </Surface>
  );
};
