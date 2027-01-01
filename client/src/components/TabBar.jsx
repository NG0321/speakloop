import { MicIcon, TrainingIcon, ReportIcon, LibraryIcon, UserIcon } from './icons.jsx';

const TABS = [
  { key: 'record', label: '演讲测试', Icon: MicIcon },
  { key: 'training', label: '专业培训', Icon: TrainingIcon },
  { key: 'reports', label: '诊断报告', Icon: ReportIcon },
  { key: 'library', label: '视频库', Icon: LibraryIcon },
  { key: 'me', label: '我的', Icon: UserIcon },
];

/**
 * Bottom tab bar. Labels and icons only; switching tabs is just another
 * in-app navigation, so the Android back button always returns to the
 * previously visited page.
 */
export default function TabBar({ active, onChange }) {
  return (
    <nav className="tabbar" aria-label="主导航" data-tour="tabbar">
      {TABS.map(({ key, label, Icon }) => {
        const isActive = active === key;
        return (
          <button
            key={key}
            type="button"
            className={`tabbar-item${isActive ? ' is-active' : ''}`}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onChange(key)}
          >
            <span className="tabbar-icon">
              <Icon />
            </span>
            <span className="tabbar-label">{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
