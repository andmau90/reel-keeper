import { useEffect, useId, useState } from 'react';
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
import { TextArea } from '../../../design-system/TextArea/TextArea';
import { Checkbox } from '../../../design-system/Checkbox/Checkbox';
import { ConfirmDialog } from '../../../design-system/ConfirmDialog/ConfirmDialog';
import { useConfirm } from '../../../design-system/ConfirmDialog/useConfirm';
import { LoadingState } from '../../../components/LoadingState/LoadingState';
import { errorMessage, requestJson } from '../../../utils/api';
import './ServerSettingsForm.css';

interface ServerSettingsFormProps {
  /** Receives the settings after each successful load or save. */
  onSettingsChange: (settings: ApiSettingsResponse) => void;
  /** Reports whether the external submit button may be enabled. */
  onSaveAvailabilityChange: (canSave: boolean) => void;
  /** Reports true after a successful save, false once the user edits again. */
  onSaveStatusChange: (saved: boolean) => void;
}

/**
 * Server settings form. It has the fixed ID `server-settings-form` so a submit
 * button outside it (in the page heading) can target it. Saved values apply
 * only after a restart, alongside read-only active values. Saving validates
 * with the shared schema, asks for confirmation and sends `approved: true`;
 * the TMDB token is write-only and never returned by the server.
 */
export const ServerSettingsForm = ({
  onSettingsChange,
  onSaveAvailabilityChange,
  onSaveStatusChange,
}: ServerSettingsFormProps) => {
  const confirmation = useConfirm();
  const id = useId();
  const [settings, setSettings] = useState<ApiSettingsResponse | null>(null);
  const [libraryRoot, setLibraryRoot] = useState('');
  const [tvLibraryRoot, setTvLibraryRoot] = useState('');
  const [pollInterval, setPollInterval] = useState('');
  const [stability, setStability] = useState('');
  const [token, setToken] = useState('');
  const [automaticWrites, setAutomaticWrites] = useState(true);
  const [paused, setPaused] = useState(false);
  const [exclusions, setExclusions] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    onSaveAvailabilityChange(!isLoading && Boolean(settings) && !isSaving);
  }, [isLoading, isSaving, onSaveAvailabilityChange, settings]);

  useEffect(() => {
    let active = true;
    requestJson('/api/settings', ApiSettingsResponseSchema)
      .then((response) => {
        if (!active) return;
        setSettings(response);
        setLibraryRoot(response.saved.libraryRoot);
        setTvLibraryRoot(response.saved.tvLibraryRoot);
        setPollInterval(String(response.saved.pollIntervalSeconds));
        setStability(String(response.saved.stabilitySeconds));
        setAutomaticWrites(response.saved.automaticWrites);
        setPaused(response.saved.paused);
        setExclusions(response.saved.exclusions.join('\n'));
        onSettingsChange(response);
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
  }, [attempt, onSettingsChange]);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setError(null);
    onSaveStatusChange(false);
    const parsed = ApiSettingsUpdateRequestSchema.safeParse({
      libraryRoot,
      tvLibraryRoot: tvLibraryRoot.trim(),
      pollIntervalSeconds: Number(pollInterval),
      stabilitySeconds: Number(stability),
      automaticWrites,
      paused,
      exclusions: exclusions
        .split(/\r?\n/)
        .map((value) => value.trim())
        .filter(Boolean),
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
      !(await confirmation.confirm(
        'Salvare le impostazioni server? Saranno applicate al prossimo riavvio. Il cambio libreria non sposta i file.',
      ))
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
      setTvLibraryRoot(response.saved.tvLibraryRoot);
      setPollInterval(String(response.saved.pollIntervalSeconds));
      setStability(String(response.saved.stabilitySeconds));
      setToken('');
      setAutomaticWrites(response.saved.automaticWrites);
      setPaused(response.saved.paused);
      setExclusions(response.saved.exclusions.join('\n'));
      onSaveStatusChange(true);
      onSettingsChange(response);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="server-settings">
      {error && <Alert tone="danger">{error}</Alert>}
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
          <Surface
            as="section"
            aria-labelledby={`${id}-active-heading`}
            className="server-settings-section"
          >
            <h2 id={`${id}-active-heading`}>Configurazione attiva</h2>
            <p className="muted-copy">
              Valori attualmente in uso dal server; sono di sola lettura.
            </p>
            <dl className="server-settings-active">
              <dt>Libreria attiva</dt>
              <dd>{settings.active.libraryRoot}</dd>
              <dt>Libreria serie TV attiva</dt>
              <dd>
                {settings.active.tvLibraryRoot ||
                  'Stessa cartella della libreria film'}
              </dd>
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
              <dt>Scritture automatiche</dt>
              <dd>
                {settings.active.automaticWrites ? 'Attive' : 'Disattivate'}
              </dd>
              <dt>Importazione</dt>
              <dd>{settings.active.paused ? 'In pausa' : 'Attiva'}</dd>
              <dt>Esclusioni</dt>
              <dd>{settings.active.exclusions.length}</dd>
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
          </Surface>
          <form
            id="server-settings-form"
            aria-label="Impostazioni server"
            onSubmit={(event) => void save(event)}
          >
            <fieldset disabled={isSaving}>
              <Surface
                as="section"
                aria-labelledby={`${id}-token-heading`}
                className="server-settings-section"
              >
                <h2 id={`${id}-token-heading`}>Token TMDB</h2>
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
                      onSaveStatusChange(false);
                    }}
                  />
                </FormField>
                <p className="muted-copy">
                  Token salvato:{' '}
                  {settings.saved.tmdbTokenConfigured
                    ? 'configurato'
                    : 'non configurato'}
                  . Il token è un segreto sul server: proteggi l’accesso a
                  questa pagina e alla cartella dati.
                </p>
              </Surface>
              <Surface
                as="section"
                aria-labelledby={`${id}-import-heading`}
                className="server-settings-section"
              >
                <h2 id={`${id}-import-heading`}>Controlli importazione</h2>
                <Checkbox
                  checked={paused}
                  onChange={(event) => {
                    setPaused(event.target.checked);
                    onSaveStatusChange(false);
                  }}
                  label="Metti l'importazione in pausa"
                />
                <p className="muted-copy">
                  Il watcher continuerà a osservare i file ma non avvierà il
                  riconoscimento.
                </p>
                <Checkbox
                  checked={automaticWrites}
                  onChange={(event) => {
                    setAutomaticWrites(event.target.checked);
                    onSaveStatusChange(false);
                  }}
                  label="Consenti scritture automatiche"
                />
                <p className="muted-copy">
                  Se disattivato, i match oltre il 90% restano in revisione.
                </p>
                <FormField
                  label="Esclusioni"
                  htmlFor={`${id}-exclusions`}
                  description="Una cartella o pattern per riga, ad esempio Downloads/Cartella oppure TV/*."
                >
                  <TextArea
                    id={`${id}-exclusions`}
                    rows={4}
                    value={exclusions}
                    aria-describedby={`${id}-exclusions-description`}
                    onChange={(event) => {
                      setExclusions(event.target.value);
                      onSaveStatusChange(false);
                    }}
                  />
                </FormField>
              </Surface>
              <Surface
                as="section"
                aria-labelledby={`${id}-library-heading`}
                className="server-settings-section"
              >
                <h2 id={`${id}-library-heading`}>Configurazione libreria</h2>
                <p className="muted-copy">
                  Queste preferenze valgono per tutti gli utenti e si applicano
                  solo dopo il riavvio del server. I valori salvati hanno
                  precedenza sul file .env.
                </p>
                <FormField
                  label="Cartella della libreria"
                  htmlFor={`${id}-library`}
                  description={
                    settings.canChangeLibrary
                      ? 'Percorso assoluto di una cartella esistente sul server, usata per i film (e per le serie se non ne indichi una separata). Il cambio non sposta i file.'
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
                      onSaveStatusChange(false);
                    }}
                  />
                </FormField>
                <FormField
                  label="Cartella della libreria serie TV"
                  htmlFor={`${id}-tv-library`}
                  description={
                    settings.canChangeTvLibrary
                      ? 'Percorso assoluto di una cartella esistente, separata da quella dei film. Lascia vuoto per usare la cartella dei film anche per le serie. Il cambio non sposta i file.'
                      : 'Cambio bloccato: la libreria serie TV contiene elementi o cronologia.'
                  }
                >
                  <TextInput
                    id={`${id}-tv-library`}
                    value={tvLibraryRoot}
                    readOnly={
                      !settings.canChangeTvLibrary &&
                      settings.saved.tvLibraryRoot ===
                        settings.active.tvLibraryRoot
                    }
                    aria-describedby={`${id}-tv-library-description`}
                    onChange={(event) => {
                      setTvLibraryRoot(event.target.value);
                      onSaveStatusChange(false);
                    }}
                  />
                </FormField>{' '}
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
                        onSaveStatusChange(false);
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
                        onSaveStatusChange(false);
                      }}
                    />
                  </FormField>
                </div>
              </Surface>
            </fieldset>
          </form>
        </>
      )}
      {confirmation.message !== null && (
        <ConfirmDialog
          message={confirmation.message}
          onCancel={() => confirmation.respond(false)}
          onConfirm={() => confirmation.respond(true)}
        />
      )}
    </div>
  );
};
