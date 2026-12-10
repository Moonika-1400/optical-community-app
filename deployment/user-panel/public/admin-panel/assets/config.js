/* Optical Community — Admin Panel configuration
 * ---------------------------------------------------------------------------
 * This panel is hosted separately from the User Panel, so the link back to
 * the community cannot be a relative path.
 *
 * ONE PLACE TO EDIT: USER_PANEL_URL below.
 *
 *   USER_PANEL_URL = ''  (default, temporary placeholder)
 *       The links fall back to "/" — correct when the panel is served by the
 *       same app as the User Panel, or on any host where the community lives
 *       at the site root. Nothing is invented, nothing breaks.
 *
 *   USER_PANEL_URL = 'https://<your-user-panel-host>'
 *       Set this to the deployed User Panel origin once it is known, for
 *       example the Render Web Service URL. No trailing slash is needed; one
 *       is stripped if present.
 *
 * The two links this controls are the "Back to the community" link on the
 * sign-in screen and the "Open the community" link in the sidebar footer.
 * Both carry the attribute data-community-link in index.html.
 */
window.ADMIN_PANEL_CONFIG = {
  // TODO: set the deployed User Panel URL here (temporary placeholder: empty).
  USER_PANEL_URL: ''
};

(function applyCommunityLinks() {
  function linkTarget() {
    var configured = (window.ADMIN_PANEL_CONFIG.USER_PANEL_URL || '').trim();
    if (!configured) {
      return '/';
    }
    return configured.replace(/\/+$/, '') || '/';
  }

  function apply() {
    var target = linkTarget();
    var links = document.querySelectorAll('[data-community-link]');
    for (var i = 0; i < links.length; i += 1) {
      links[i].setAttribute('href', target);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply);
  } else {
    apply();
  }
})();
