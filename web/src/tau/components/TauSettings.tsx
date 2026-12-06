// Settings, tau's (ios/Tau/Settings/SettingsController.swift) in place of Web A's main settings screen, whose profile,
// Log Out, Premium, Stars and Telegram's help are a Telegram account's: tau with its servers' state, Accounts and
// Servers, then Appearance, Notifications, Usage, Data and Storage, and About tau. Its screens are Web A's settings
// screens, tau's own in their places (Usage in Privacy's, About in Experimental's).
import { memo, useEffect, useState } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import { SettingsScreens } from '../../types';

import buildClassName from '../../util/buildClassName';
import { clientOf, hostOf, onServersChange, servers } from '../api/session';
import { STRINGS } from '../strings';

import useHistoryBack from '../../hooks/useHistoryBack';

import Island, { IslandDescription, IslandTitle } from '../../components/gili/layout/Island';
import ListItem from '../../components/ui/ListItem';
import { useAccountsAttention } from './AccountsSettings';
import { openServers } from './ServersModal';

import styles from './TauSettings.module.scss';

type OwnProps = {
  isActive?: boolean;
  onReset: () => void;
};

function useServers() {
  const [list, setList] = useState(servers);
  useEffect(() => onServersChange(() => setList(servers())), []);
  return list;
}

/** "localhost:7878, online", "2 servers, connecting", as iOS's profile row says it */
function serversSummary(list: ReturnType<typeof servers>) {
  const status = list.every((server) => server.status === 'ready') ? STRINGS.SettingsOnline
    : list.some((server) => server.status === 'refused') ? STRINGS.SettingsRefused : STRINGS.SettingsConnecting;
  return list.length === 1 ? `${hostOf(list[0].origin)}, ${status}`
    : `${list.length} ${STRINGS.SettingsServers}, ${status}`;
}

function Profile({ subtitle }: { subtitle: string }) {
  return (
    <div className={styles.profile}>
      <img className={styles.logo} src="./tau/icon-192x192.png" alt="" draggable={false} />
      <div className={styles.name}>tau</div>
      <div className={styles.subtitle}>{subtitle}</div>
    </div>
  );
}

type StateProps = { hasNotifications: boolean };

const TauSettings = ({ isActive, onReset, hasNotifications }: OwnProps & StateProps) => {
  const { openSettingsScreen } = getActions();
  const list = useServers();
  useHistoryBack({ isActive, onBack: onReset });
  const serversLabel = list.length === 1 ? hostOf(list[0].origin) : String(list.length);
  const isNotifying = hasNotifications && 'Notification' in window && Notification.permission === 'granted';
  const attention = useAccountsAttention();

  return (
    <div className={buildClassName(styles.root, 'settings-main-scroll', 'custom-scroll')}>
      <Profile subtitle={serversSummary(list)} />
      <Island>
        <ListItem
          icon="user"
          iconBg="pink"
          narrow
          rightElement={attention > 0 ? <span className={styles.badge}>{attention}</span> : undefined}
          onClick={() => openSettingsScreen({ screen: SettingsScreens.ActiveSessions })}
        >
          {STRINGS.Accounts}
        </ListItem>
        <ListItem
          icon="link"
          iconBg="blue"
          narrow
          rightElement={<span className={styles.value}>{serversLabel}</span>}
          onClick={openServers}
        >
          {STRINGS.MenuServers}
        </ListItem>
      </Island>
      <IslandTitle>{STRINGS.SettingsPreferences}</IslandTitle>
      <Island>
        <ListItem
          icon="darkmode"
          iconBg="orange"
          narrow
          onClick={() => openSettingsScreen({ screen: SettingsScreens.General })}
        >
          {STRINGS.Appearance}
        </ListItem>
        <ListItem
          icon="notifications-filled"
          iconBg="red"
          narrow
          rightElement={<span className={styles.value}>{isNotifying ? STRINGS.SettingsOn : ''}</span>}
          onClick={() => openSettingsScreen({ screen: SettingsScreens.Notifications })}
        >
          {STRINGS.Notifications}
        </ListItem>
        <ListItem
          icon="stats"
          iconBg="purple"
          narrow
          onClick={() => openSettingsScreen({ screen: SettingsScreens.Privacy })}
        >
          {STRINGS.Usage}
        </ListItem>
        <ListItem
          icon="piechart-filled"
          iconBg="green"
          narrow
          onClick={() => openSettingsScreen({ screen: SettingsScreens.DataStorage })}
        >
          {STRINGS.DataAndStorage}
        </ListItem>
      </Island>
      <Island>
        <ListItem
          icon="info-filled"
          iconBg="gray"
          narrow
          onClick={() => openSettingsScreen({ screen: SettingsScreens.Experimental })}
        >
          {STRINGS.AboutTau}
        </ListItem>
      </Island>
    </div>
  );
};

export default memo(withGlobal<OwnProps>((global): Complete<StateProps> => ({
  hasNotifications: global.settings.byKey.hasWebNotifications,
}))(TauSettings));

const MADE_WITH = [
  { title: 'Telegram Web A', subtitle: STRINGS.AboutInterface, url: 'https://github.com/Ajaxy/telegram-tt' },
  { title: 'pi', subtitle: 'pi-durable, pi-ai', url: 'https://github.com/earendil-works/pi' },
  { title: 'Temml', subtitle: 'LaTeX', url: 'https://github.com/ronkok/Temml' },
  { title: 'lowlight', subtitle: STRINGS.AboutHighlighting, url: 'https://github.com/wooorm/lowlight' },
];

/** Settings > About tau (iOS's AboutController): what each server runs, and the projects tau is made of */
export const TauAbout = memo(({ isActive, onReset }: OwnProps) => {
  const list = useServers();
  useHistoryBack({ isActive, onBack: onReset });
  const known = list.map((server) => ({ server, hello: clientOf(server.slot)?.hello as Hello | undefined }))
    .filter(({ hello }) => hello);
  const open = (url: string) => window.open(url, '_blank', 'noopener');

  return (
    <div className="settings-content custom-scroll">
      <Profile subtitle={STRINGS.AboutWeb} />
      {known.length > 0 && (
        <>
          <IslandTitle>{known.length === 1 ? STRINGS.AboutServer : STRINGS.AboutServers}</IslandTitle>
          <Island>
            {known.map(({ server, hello }) => {
              const revision = (hello!.piRevision ?? '').slice(0, 7);
              return (
                <ListItem
                  key={server.slot}
                  multiline
                  narrow
                  disabled={!revision}
                  onClick={() => open(`https://github.com/earendil-works/pi/tree/${hello!.piRevision}`)}
                >
                  <span className="title">{hostOf(server.origin)}</span>
                  <span className="subtitle">{`${hello!.hostname ?? ''}, pi ${revision || '—'}`}</span>
                </ListItem>
              );
            })}
          </Island>
          <IslandDescription>{STRINGS.AboutServersFooter}</IslandDescription>
        </>
      )}
      <IslandTitle>{STRINGS.AboutMadeWith}</IslandTitle>
      <Island>
        {MADE_WITH.map((each) => (
          <ListItem key={each.title} multiline narrow onClick={() => open(each.url)}>
            <span className="title">{each.title}</span>
            <span className="subtitle">{each.subtitle}</span>
          </ListItem>
        ))}
      </Island>
      <IslandDescription>{STRINGS.AboutLicense}</IslandDescription>
    </div>
  );
});

type Hello = { hostname?: string; piRevision?: string };
