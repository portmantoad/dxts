// Larkspur behaves like one app for the length of a session. Several fixtures each own a page of it (the albums page,
// the account page, the plan page), and the shared pages can't know which twin a visitor came from: a twin records
// itself, and every other page links there. Orders placed this session appear on Orders. The initials open an
// account menu. A run starts with a fresh browser, so nothing carries between runs.
(() => {
  const OWN = {
    albums: /\/fixtures\/comprehension\/(broken|fixed)\.html$/,
    account: /\/fixtures\/perception\/(broken|fixed)\.html$/,
    plan: /\/fixtures\/position\/(broken|fixed)\.html$/,
  };
  const get = (k) => { try { return sessionStorage.getItem(`larkspur-${k}`); } catch { return null; } };
  const set = (k, v) => { try { sessionStorage.setItem(`larkspur-${k}`, v); } catch { /* storage off: defaults stay */ } };
  for (const [k, re] of Object.entries(OWN)) if (re.test(location.pathname)) set(k, location.pathname);

  window.larkspurOrder = (what) => {
    const all = JSON.parse(get('orders') || '[]');
    all.push(what);
    set('orders', JSON.stringify(all));
  };

  document.addEventListener('DOMContentLoaded', () => {
    for (const k of Object.keys(OWN)) {
      const to = get(k);
      if (to && !OWN[k].test(location.pathname)) document.querySelectorAll(`a.nav-${k}`).forEach((a) => a.setAttribute('href', to));
    }
    const button = document.querySelector('button.avatar'), menu = document.querySelector('.account-menu');
    button?.addEventListener('click', () => {
      menu.hidden = !menu.hidden;
      button.setAttribute('aria-expanded', String(!menu.hidden));
    });
    const list = document.getElementById('session-orders');
    if (list) {
      for (const what of JSON.parse(get('orders') || '[]')) {
        const tr = document.createElement('tr');
        for (const text of [what, 'Today', 'Being printed']) { const td = document.createElement('td'); td.textContent = text; tr.append(td); }
        list.append(tr);
      }
    }
  });
})();
