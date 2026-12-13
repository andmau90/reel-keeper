import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import {
  ApiMovieMetadataEditResponseSchema,
  ApiMovieMetadataResponseSchema,
  type ApiInboxItem,
  type KodiNfoField,
  type MovieMetadataValues,
} from '@reelkeeper/shared';
import { errorMessage, requestJson } from '../../../utils/api';
import { LoadingState } from '../../LoadingState/LoadingState';
import { MetadataFields } from '../MetadataFields/MetadataFields';
import { MetadataLocks } from '../MetadataLocks/MetadataLocks';
import type { MetadataFormState } from '../types';
import { buildMetadataEdits, metadataToForm } from './metadata-form';
import { Button } from '../../../design-system/Button/Button';
import { FormField } from '../../../design-system/FormField/FormField';
import { Select } from '../../../design-system/Select/Select';
import { Alert } from '../../../design-system/Alert/Alert';
import { ConfirmDialog } from '../../../design-system/ConfirmDialog/ConfirmDialog';
import { useConfirm } from '../../../design-system/ConfirmDialog/useConfirm';
import { Dialog } from '../../../design-system/Dialog/Dialog';
import './MetadataEditor.css';

interface MetadataEditorProps {
  /** Inbox item whose movie metadata is edited; its candidates feed the TMDB selector. */
  item: ApiInboxItem;
  /** Existing library NFO path, when one is associated with the video. */
  nfoPath?: string;
  onCancel: () => void;
}

/**
 * Manual Kodi NFO metadata editor for a movie. Editing a field locks it
 * automatically so later refreshes keep the value. Saving needs confirmation
 * and creates an undoable history entry; closing with unsaved changes asks first.
 */
export const MetadataEditor = ({
  item,
  nfoPath,
  onCancel,
}: MetadataEditorProps) => {
  const confirmation = useConfirm();
  const tmdbSelectId = useId();
  const formId = useId();
  const [current, setCurrent] = useState<MovieMetadataValues | null>(null);
  const [form, setForm] = useState<MetadataFormState | null>(null);
  const [lockedFields, setLockedFields] = useState<KodiNfoField[]>([]);
  const [initialLockedFields, setInitialLockedFields] = useState<
    KodiNfoField[]
  >([]);
  const [tmdbId, setTmdbId] = useState<number | null>(null);
  const [initialTmdbId, setInitialTmdbId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const defaultTmdbId =
    item.acceptedTmdbId ?? item.candidates[0]?.candidate.id ?? null;

  useEffect(() => {
    let active = true;
    requestJson(
      `/api/inbox/${encodeURIComponent(item.id)}/metadata`,
      ApiMovieMetadataResponseSchema,
    )
      .then((response) => {
        if (!active) return;
        setCurrent(response.metadata);
        setForm(metadataToForm(response.metadata));
        setLockedFields(response.lockedFields);
        setInitialLockedFields(response.lockedFields);
        const responseTmdbId = response.tmdbId ?? defaultTmdbId;
        setTmdbId(responseTmdbId);
        setInitialTmdbId(responseTmdbId);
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
  }, [item.id, item.videoPath, defaultTmdbId]);

  const changeField = (field: keyof MetadataFormState, value: string) => {
    setForm((currentForm) =>
      currentForm ? { ...currentForm, [field]: value } : currentForm,
    );
    setLockedFields((currentFields) =>
      currentFields.includes(field) ? currentFields : [...currentFields, field],
    );
    setSaved(false);
    setIsDirty(true);
  };

  const toggleLock = (field: KodiNfoField, checked: boolean) => {
    setLockedFields((currentFields) =>
      checked
        ? [...new Set([...currentFields, field])]
        : currentFields.filter((currentField) => currentField !== field),
    );
    setSaved(false);
    setIsDirty(true);
  };

  const closeEditor = async () => {
    if (
      isDirty &&
      !(await confirmation.confirm(
        'Chiudere senza salvare le modifiche ai metadati?',
      ))
    )
      return;
    onCancel();
  };

  const cancelEditing = () => {
    if (current) setForm(metadataToForm(current));
    setLockedFields(initialLockedFields);
    setTmdbId(initialTmdbId);
    setIsEditing(false);
    setIsDirty(false);
    setSaved(false);
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!current || !form || tmdbId === null) return;
    if (
      !(await confirmation.confirm(
        'Applico i metadati al file NFO? Questa modifica crea una voce annullabile nella cronologia.',
      ))
    )
      return;

    setIsSaving(true);
    setError(null);
    try {
      const metadata = buildMetadataEdits(form, current);
      const response = await requestJson(
        `/api/inbox/${encodeURIComponent(item.id)}/metadata`,
        ApiMovieMetadataEditResponseSchema,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tmdbId,
            metadata,
            lockedFields,
            approved: true,
          }),
        },
      );
      setCurrent(response.current.metadata);
      setForm(metadataToForm(response.current.metadata));
      setLockedFields(response.current.lockedFields);
      setInitialLockedFields(response.current.lockedFields);
      setInitialTmdbId(tmdbId);
      setSaved(true);
      setIsDirty(false);
      setIsEditing(false);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setIsSaving(false);
    }
  };

  const canSave = tmdbId !== null && !isSaving && isDirty;
  const wideRows = new Set(['Trama', 'Tagline', 'Cast', 'Generi', 'Studi']);
  const metadataRows =
    current && form
      ? [
          ['Titolo', current.title],
          ['Titolo originale', current.originalTitle],
          ['Anno', current.year?.toString()],
          ['Data di uscita', current.releaseDate],
          ['Durata', current.runtime ? `${current.runtime} minuti` : null],
          ['Tagline', current.tagline],
          ['Trama', current.plot],
          ['Generi', current.genres.join(' · ')],
          ['Studi', current.studios.join(' · ')],
          ['Registi', current.directors.join(' · ')],
          [
            'Cast',
            current.actors
              .map(({ name, character }) =>
                character ? `${name} — ${character}` : name,
              )
              .join(' · '),
          ],
        ]
      : [];
  return (
    <>
      <Dialog
        title="Metadati Kodi"
        size="wide"
        onCancel={() => void closeEditor()}
        actions={
          isEditing ? (
            <>
              <Button
                onClick={async () => {
                  if (
                    !isDirty ||
                    (await confirmation.confirm(
                      'Annullare le modifiche ai metadati non salvate?',
                    ))
                  )
                    cancelEditing();
                }}
              >
                Annulla
              </Button>
              <Button
                variant="primary"
                isLoading={isSaving}
                disabled={!canSave}
                type="submit"
                form={formId}
              >
                {isSaving ? 'Salvataggio…' : 'Salva modifiche'}
              </Button>
            </>
          ) : (
            <>
              <Button onClick={() => void closeEditor()}>Chiudi</Button>
              {current && form && (
                <Button variant="primary" onClick={() => setIsEditing(true)}>
                  Modifica
                </Button>
              )}
            </>
          )
        }
      >
        {isLoading ? (
          <LoadingState />
        ) : !form || !current ? (
          <Alert tone="danger">
            {error ?? 'Impossibile caricare i metadati.'}
          </Alert>
        ) : isEditing ? (
          <form
            id={formId}
            className="metadata-editor-form"
            onSubmit={(event) => void save(event)}
          >
            <p className="muted-copy">
              I campi bloccati non verranno sovrascritti dai futuri
              aggiornamenti.
            </p>
            <FormField label="Abbinamento TMDB" htmlFor={tmdbSelectId}>
              <Select
                id={tmdbSelectId}
                value={tmdbId ?? ''}
                onChange={(event) => {
                  setTmdbId(
                    event.target.value ? Number(event.target.value) : null,
                  );
                  setIsDirty(true);
                  setSaved(false);
                }}
              >
                <option value="">Seleziona un candidato</option>
                {tmdbId !== null &&
                  !item.candidates.some(
                    ({ candidate }) => candidate.id === tmdbId,
                  ) && (
                    <option value={tmdbId}>
                      Abbinamento salvato (TMDB {tmdbId})
                    </option>
                  )}
                {item.candidates.map(({ candidate }) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.title}
                    {candidate.year ? ` (${candidate.year})` : ''}
                  </option>
                ))}
              </Select>
            </FormField>
            <MetadataFields form={form} onChange={changeField} />
            <MetadataLocks lockedFields={lockedFields} onToggle={toggleLock} />
            {error && <Alert tone="danger">{error}</Alert>}
          </form>
        ) : (
          <div className="metadata-view">
            <div className="metadata-view-summary">
              <div>
                <span>File NFO</span>
                <strong>{nfoPath ?? 'Nessun file NFO associato'}</strong>
              </div>
              <div>
                <span>ID TMDB</span>
                <strong>{tmdbId ?? 'Non disponibile'}</strong>
              </div>
            </div>
            <dl className="metadata-view-rows">
              {metadataRows.map(([label, value]) => (
                <div
                  key={label}
                  className={
                    wideRows.has(String(label)) ? 'is-wide' : undefined
                  }
                >
                  <dt>{label}</dt>
                  <dd className={value ? undefined : 'is-empty'}>
                    {value || 'Non disponibile'}
                  </dd>
                </div>
              ))}
            </dl>
            {lockedFields.length > 0 && (
              <p className="muted-copy">
                Campi bloccati: {lockedFields.join(', ')}
              </p>
            )}
            {saved && (
              <Alert tone="success">
                Metadati salvati e registrati nella cronologia.
              </Alert>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
          </div>
        )}
      </Dialog>
      {confirmation.message !== null && (
        <ConfirmDialog
          message={confirmation.message}
          onCancel={() => confirmation.respond(false)}
          onConfirm={() => confirmation.respond(true)}
        />
      )}
    </>
  );
};
