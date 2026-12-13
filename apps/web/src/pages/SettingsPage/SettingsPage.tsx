import { useCallback, useState } from 'react';
import type { ApiSettingsResponse } from '@reelkeeper/shared';
import { Alert } from '../../design-system/Alert/Alert';
import { Button } from '../../design-system/Button/Button';
import { PageHeading } from '../../components/PageHeading/PageHeading';
import { Surface } from '../../design-system/Surface/Surface';
import { ThemeSwitcher } from '../../design-system/theme/ThemeSwitcher/ThemeSwitcher';
import { ServerSettingsForm } from './ServerSettingsForm/ServerSettingsForm';
import './SettingsPage.css';

interface SettingsPageProps {
  /** Latest settings reported by the form; drives the restart notices. */
  settings: ApiSettingsResponse | null;
  isRestarting: boolean;
  onSettingsChange: (settings: ApiSettingsResponse) => void;
  /** Restarts the server; the Riavvia button appears only when a restart is required and available. */
  onRestart: () => void;
}

/** Route page for theme and server settings, with save and restart controls in the heading. */
export const SettingsPage = ({
  settings,
  isRestarting,
  onSettingsChange,
  onRestart,
}: SettingsPageProps) => {
  const [canSaveSettings, setCanSaveSettings] = useState(false);
  const [saveCompleted, setSaveCompleted] = useState(false);
  const handleSaveAvailabilityChange = useCallback((canSave: boolean) => {
    setCanSaveSettings(canSave);
  }, []);
  const handleSaveStatusChange = useCallback((saved: boolean) => {
    setSaveCompleted(saved);
  }, []);

  return (
    <section>
      <PageHeading
        eyebrow="PREFERENZE"
        title="Impostazioni"
        description="Personalizza ReelKeeper."
      >
        <Button
          variant="primary"
          type="submit"
          form="server-settings-form"
          disabled={!canSaveSettings}
        >
          Salva impostazioni
        </Button>
        {settings?.restartRequired && settings.restartAvailable && (
          <Button isLoading={isRestarting} onClick={onRestart}>
            Riavvia
          </Button>
        )}
      </PageHeading>
      {settings?.restartRequired && (
        <Alert tone="warning" className="settings-restart-alert">
          Riavvio richiesto: i valori salvati non sono ancora attivi.
          {settings.tokenChangePending &&
            ' Anche il nuovo token TMDB è in attesa di riavvio.'}
          {!settings.restartAvailable &&
            ' Il riavvio dall’interfaccia non è disponibile: avvia il server tramite pnpm --filter @reelkeeper/server start o lo script Synology aggiornato.'}
        </Alert>
      )}
      {saveCompleted && settings && (
        <Alert tone="success" className="settings-save-alert">
          Impostazioni salvate.
          {settings.restartRequired
            ? ' Riavvia il server per applicarle.'
            : ' I valori coincidono con quelli attivi.'}
        </Alert>
      )}
      <Surface as="section" aria-labelledby="appearance-heading">
        <h2 id="appearance-heading">Aspetto</h2>
        <p className="muted-copy">
          Scegli un tema chiaro o scuro, oppure segui le impostazioni del
          sistema. La preferenza viene salvata in questo browser.
        </p>
        <ThemeSwitcher />
      </Surface>
      <ServerSettingsForm
        onSettingsChange={onSettingsChange}
        onSaveAvailabilityChange={handleSaveAvailabilityChange}
        onSaveStatusChange={handleSaveStatusChange}
      />
    </section>
  );
};
