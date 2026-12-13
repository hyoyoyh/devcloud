import type { ProjectTab } from '../studio/types';
import { IconTooltip } from './ui/IconTooltip';

interface Props {
  tabs: readonly ProjectTab[];
  activeTabId: string | null;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onAddLobbyTab: () => void;
}

/**
 * Top Multi-Project Tab Bar (24px, #080A0D):
 * Chrome-style tabs [Project-1* x] [Project-2 x] [+].
 * Clicking [+] opens a new Lobby tab.
 */
export function ProjectTabBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onAddLobbyTab,
}: Props) {
  return (
    <nav className="bbs-tabbar" aria-label="Projects" data-testid="project-tabbar">
      {tabs.map((tab) => {
        const active = tab.id === activeTabId;
        const label = tab.kind === 'lobby' ? 'Lobby' : `${tab.name}${tab.dirty ? '*' : ''}`;
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={active}
            className={`bbs-tab-item${active ? ' active' : ''}`}
            data-testid={`project-tab-${tab.id}`}
            onClick={() => onSelectTab(tab.id)}
          >
            <span className="bbs-tab-label">{label}</span>
            <button
              type="button"
              className="bbs-tab-close"
              aria-label={`Close ${tab.name}`}
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab(tab.id);
              }}
            >
              x
            </button>
          </div>
        );
      })}

      <IconTooltip label="New Tab (Lobby)" placement="bottom">
        <button
          type="button"
          className="bbs-tab-add"
          data-testid="project-tab-add"
          aria-label="New Tab"
          onClick={onAddLobbyTab}
        >
          +
        </button>
      </IconTooltip>
    </nav>
  );
}
