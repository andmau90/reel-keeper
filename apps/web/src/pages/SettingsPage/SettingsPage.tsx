import { PageHeading } from '../../components/PageHeading/PageHeading';
import { Surface } from '../../design-system/Surface/Surface';
import { ThemeSwitcher } from '../../design-system/theme/ThemeSwitcher/ThemeSwitcher';
import { ServerSettingsForm } from './ServerSettingsForm/ServerSettingsForm';

export const SettingsPage = () => (
  <section>
    <PageHeading
      eyebrow="PREFERENZE"
      title="Impostazioni"
      description="Personalizza ReelKeeper."
    />
    <Surface as="section" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">Aspetto</h2>
      <p className="muted-copy">
        Scegli un tema chiaro o scuro, oppure segui le impostazioni del sistema.
        La preferenza viene salvata in questo browser.
      </p>
      <ThemeSwitcher />
    </Surface>
    <ServerSettingsForm />
  </section>
);
