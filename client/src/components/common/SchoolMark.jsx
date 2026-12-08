import useFeatureStore from '../../store/featureStore';
import api from '../../services/api';

/**
 * The school's logo, where the portal used to show a generic mark: the
 * sign-in page, the sidebar and the topbar. The school reported its logo "not
 * showing" because the only place it appeared was the printed report card;
 * every screen anyone actually looks at carried a letter or a stock icon.
 *
 * The logo is uploaded on the School Details page and served publicly by the
 * API (GET /config/logo, versioned by upload), so the sign-in page can show it
 * before anyone has a token. With no logo uploaded, `fallback` is shown.
 */
export const schoolLogoUrl = (school) =>
  school?.logoPath ? `${api.defaults.baseURL}${school.logoPath}` : null;

export default function SchoolMark({ className, fallback = null, size }) {
  const school = useFeatureStore((s) => s.school);
  const url = schoolLogoUrl(school);
  if (!url) return fallback;
  return (
    <img
      className={className}
      src={url}
      alt={school?.name ? `${school.name} logo` : 'School logo'}
      width={size}
      height={size}
      style={{ objectFit: 'contain', flexShrink: 0 }}
    />
  );
}
