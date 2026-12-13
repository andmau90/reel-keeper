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
import { Surface } from '../../../design-system/Surface/Surface';
import { Alert } from '../../../design-system/Alert/Alert';
import { ConfirmDialog } from '../../../design-system/ConfirmDialog/ConfirmDialog';
import { useConfirm } from '../../../design-system/ConfirmDialog/useConfirm';
import './MetadataEditor.css';

interface MetadataEditorProps {
  /** Inbox item whose movie metadata is edited; its candidates feed the TMDB selector. */
  item: ApiInboxItem;
  onCancel: () => void;
}

/**
 * Manual Kodi NFO metadata editor for a movie. Editing a field locks it
 * automatically so later refreshes keep the value. Saving needs confirmation
 * and creates an undoable history entry; closing with unsaved changes asks first.
 */
export const MetadataEditor = ({ item, onCancel }: MetadataEditorProps) => {
  const confirmation = useConfirm();
  const tmdbSelectId = useId();
  const [current, setCurrent] = useState<MovieMetadataValues | null>(null);
  const [form, setForm] = useState<MetadataFormState | null>(null);
  const [lockedFields, setLockedFields] = useState<KodiNfoField[]>([]);
  const [tmdbId, setTmdbId] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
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
        setTmdbId(response.tmdbId ?? defaultTmdbId);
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
      setSaved(true);
      setIsDirty(false);
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <LoadingState />;
  if (!form || !current) {
    return (
      <Surface className="editor-card" role="alert">
        <p>{error ?? 'Impossibile caricare i metadati.'}</p>
        <Button onClick={closeEditor} type="button">
          Chiudi
        </Button>
      </Surface>
    );
  }

  const canSave = tmdbId !== null && !isSaving;
  return (
    <Surface className="editor-card">
      <form onSubmit={(event) => void save(event)}>
        <div className="section-title">
          <div>
            <span className="page-eyebrow">MODIFICA MANUALE</span>
            <h2>Metadati Kodi</h2>
          </div>
          <span className="muted-copy">
            I campi bloccati non verranno sovrascritti dai futuri aggiornamenti.
          </span>
        </div>
        <FormField label="Abbinamento TMDB" htmlFor={tmdbSelectId}>
          <Select
            id={tmdbSelectId}
            value={tmdbId ?? ''}
            onChange={(event) => {
              setTmdbId(event.target.value ? Number(event.target.value) : null);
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
        {saved && (
          <Alert tone="success">
            Metadati salvati e registrati nella cronologia.
          </Alert>
        )}
        <div className="editor-actions">
          <Button onClick={closeEditor} type="button">
            Chiudi
          </Button>
          <Button
            variant="primary"
            isLoading={isSaving}
            disabled={!canSave}
            type="submit"
          >
            {isSaving ? 'Salvataggio…' : 'Salva modifiche'}
          </Button>
        </div>
      </form>
      {confirmation.message !== null && (
        <ConfirmDialog
          message={confirmation.message}
          onCancel={() => confirmation.respond(false)}
          onConfirm={() => confirmation.respond(true)}
        />
      )}
    </Surface>
  );
};
