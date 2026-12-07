/** Where "Settings" opens: the section list on phones, Profile on wider screens (skips a redirect). */
export const settingsHome = () => (window.matchMedia('(max-width: 900px)').matches ? '/settings' : '/settings/profile');
