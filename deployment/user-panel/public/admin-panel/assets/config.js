window.ADMIN_PANEL_CONFIG = {
  // Main User Panel API base URL. Empty means same origin (local dev).
  API_BASE_URL: (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
    ? ''
    : 'https://optical-community-con.onrender.com',
  USER_PANEL_URL: 'https://optical-community-con.onrender.com'
};