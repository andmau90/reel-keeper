import { Button } from '../../design-system/Button/Button';
import { Badge } from '../../design-system/Badge/Badge';
import './AppSidebar.css';

interface AppSidebarProps {
  activeSection: 'inbox' | 'library' | 'history' | 'settings';
  /** Highlights a library sub-item; `null` outside the library. */
  activeLibraryCategory: 'movies' | 'tv' | null;
  /** Number shown on the Inbox badge (items still needing attention). */
  inboxCount: number;
  isConnected: boolean;
  /** Receives an app path; navigation is client-side. */
  onNavigate: (path: string) => void;
}

/** Sidebar navigation; the library sub-menu is shown only inside the library section. */
export const AppSidebar = ({
  activeSection,
  activeLibraryCategory,
  inboxCount,
  isConnected,
  onNavigate,
}: AppSidebarProps) => (
  <aside className="sidebar">
    <a
      className="brand"
      href="/inbox"
      onClick={(event) => {
        event.preventDefault();
        onNavigate('/inbox');
      }}
    >
      <span className="brand-mark">R</span>
      <span className="brand-name">REELKEEPER</span>
    </a>
    <div className="nav-label">RACCOLTA</div>
    <nav className="primary-nav" aria-label="Navigazione principale">
      <Button
        variant="ghost"
        aria-current={activeSection === 'inbox' ? 'page' : undefined}
        className={activeSection === 'inbox' ? 'nav-item active' : 'nav-item'}
        onClick={() => onNavigate('/inbox')}
        type="button"
      >
        <span className="nav-icon" aria-hidden="true">
          ▤
        </span>
        <span>Inbox</span>
        <Badge className="nav-count">{inboxCount}</Badge>
      </Button>
      <Button
        variant="ghost"
        aria-current={activeSection === 'library' ? 'page' : undefined}
        className={activeSection === 'library' ? 'nav-item active' : 'nav-item'}
        onClick={() => onNavigate('/library/film')}
        type="button"
      >
        <span className="nav-icon" aria-hidden="true">
          ▦
        </span>
        <span>Libreria</span>
      </Button>
      {activeSection === 'library' && (
        <nav className="library-subnav" aria-label="Categorie libreria">
          <Button
            variant="ghost"
            aria-current={
              activeLibraryCategory === 'movies' ? 'page' : undefined
            }
            className={
              activeLibraryCategory === 'movies'
                ? 'nav-item subnav-item active'
                : 'nav-item subnav-item'
            }
            onClick={() => onNavigate('/library/film')}
            type="button"
          >
            <span>Film</span>
          </Button>
          <Button
            variant="ghost"
            aria-current={activeLibraryCategory === 'tv' ? 'page' : undefined}
            className={
              activeLibraryCategory === 'tv'
                ? 'nav-item subnav-item active'
                : 'nav-item subnav-item'
            }
            onClick={() => onNavigate('/library/serie-tv')}
            type="button"
          >
            <span>Serie TV</span>
          </Button>
        </nav>
      )}
      <Button
        variant="ghost"
        aria-current={activeSection === 'history' ? 'page' : undefined}
        className={activeSection === 'history' ? 'nav-item active' : 'nav-item'}
        onClick={() => onNavigate('/history')}
        type="button"
      >
        <span className="nav-icon" aria-hidden="true">
          ◷
        </span>
        <span>Cronologia</span>
      </Button>
      <Button
        variant="ghost"
        aria-current={activeSection === 'settings' ? 'page' : undefined}
        className={
          activeSection === 'settings' ? 'nav-item active' : 'nav-item'
        }
        onClick={() => onNavigate('/settings')}
        type="button"
      >
        <span className="nav-icon" aria-hidden="true">
          ⚙
        </span>
        <span>Impostazioni</span>
      </Button>
    </nav>
    <div className="sidebar-bottom">
      <div className="connection-indicator">
        <span className={isConnected ? 'status-dot online' : 'status-dot'} />
        <span>{isConnected ? 'Server connesso' : 'Server in attesa'}</span>
      </div>
      <span className="sidebar-version">REELKEEPER · LOCALE</span>
    </div>
  </aside>
);
