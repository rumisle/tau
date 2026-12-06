// Settings > Notifications (iOS's NotificationsController, "In-App Notifications"): the page's notifications of
// answers (src/tau/notifications.ts) and whether they make the system's sound; in place of Web A's screen, whose kinds of chats, contacts and
// Web Push tau has none of.
import { memo, useCallback } from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import { STRINGS } from '../strings';

import useHistoryBack from '../../hooks/useHistoryBack';
import useLang from '../../hooks/useLang';

import Island, { IslandDescription, IslandTitle } from '../../components/gili/layout/Island';
import Checkbox from '../../components/ui/Checkbox';

// Web A's default volume, which stands for on
const SOUND_ON = 5;

type OwnProps = {
  isActive?: boolean;
  onReset: () => void;
};

type StateProps = {
  hasWebNotifications: boolean;
  notificationSoundVolume: number;
};

const NotificationSettings = ({
  isActive, onReset, hasWebNotifications, notificationSoundVolume,
}: OwnProps & StateProps) => {
  const { updateWebNotificationSettings } = getActions();
  const lang = useLang();
  useHistoryBack({ isActive, onBack: onReset });

  const isSupported = 'Notification' in window;
  const isBlocked = isSupported && Notification.permission === 'denied';

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    // Turned on, it asks for the browser's permission, and stays off without it
    updateWebNotificationSettings({ hasWebNotifications: e.target.checked });
  }, [updateWebNotificationSettings]);

  // The system's notification sound, or none (Web A's volume was for its own sound, Telegram's)
  const handleSoundChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    updateWebNotificationSettings({ notificationSoundVolume: e.target.checked ? SOUND_ON : 0 });
  }, [updateWebNotificationSettings]);

  const isOn = hasWebNotifications && !isBlocked && isSupported;
  return (
    <div className="settings-content custom-scroll">
      <IslandTitle>{lang('NotificationsWeb')}</IslandTitle>
      <Island>
        <Checkbox
          label={STRINGS.NotificationsAnswers}
          subLabel={isBlocked ? STRINGS.NotificationsBlocked
            : lang(isOn ? 'UserInfoNotificationsEnabled' : 'UserInfoNotificationsDisabled')}
          checked={isOn}
          disabled={!isSupported || isBlocked}
          onChange={handleChange}
        />
        <Checkbox
          label={lang('NotificationsSound')}
          checked={isOn && notificationSoundVolume > 0}
          disabled={!isOn}
          onChange={handleSoundChange}
        />
      </Island>
      <IslandDescription>{STRINGS.NotificationsFooter}</IslandDescription>
    </div>
  );
};

export default memo(withGlobal<OwnProps>(
  (global): Complete<StateProps> => ({
    hasWebNotifications: global.settings.byKey.hasWebNotifications,
    notificationSoundVolume: global.settings.byKey.notificationSoundVolume,
  }),
)(NotificationSettings));
