import { createHash } from 'node:crypto';

/**
 * ADR-0176 §5: the only script of the page of a portal, and only of who is signed in. It gives the academy its short tokens, and the session never reaches it: that is in a cookie no script reads.
 * Once the session ended, the academy stays on screen under the notice that offers to enter again. It keeps in the address where the customer is
 * (ADR-0188), so that a link to it can be shared and the buttons of the browser work: the academy reads the address once and leaves writing it to the page. Entering again, or trying again, goes back there. Its words are in the page, so its text, and its hash with it, never change.
 */
export const ACADEMY_PORTAL_SCRIPT = `(() => {
  const KEYS = ['page', 'topic', 'path', 'course', 'article', 'certificate'];
  const nameOf = (key) => 'tasuke-' + key;
  const academy = document.querySelector('tasuke-academy');
  const notice = document.querySelector('[data-notice]');
  const copyOf = (name) => document.querySelector('template[data-' + name + ']').content.cloneNode(true);
  const inAddress = () => {
    const { searchParams } = new URL(location.href);
    return Object.fromEntries(KEYS.map((key) => [key, searchParams.get(nameOf(key))]).filter(([, value]) => value));
  };

  academy.getToken = async () => {
    const answer = await fetch('/token', { method: 'POST' });
    if (answer.status === 401 && notice.childElementCount === 0) notice.append(copyOf('ended'));
    if (!answer.ok) throw new Error('The portal gave no token: ' + answer.status);
    const { accessToken } = await answer.json();
    notice.replaceChildren();
    return accessToken;
  };

  academy.addEventListener('tasuke:place-changed', ({ detail: { place } }) => {
    const now = inAddress();
    if (KEYS.every((key) => place[key] === now[key])) return;
    const address = new URL(location.href);
    for (const key of KEYS) {
      address.searchParams.delete(nameOf(key));
      if (place[key] !== undefined) address.searchParams.append(nameOf(key), place[key]);
    }
    history.pushState(null, '', address);
  });
  addEventListener('popstate', () => {
    academy.place = inAddress();
  });
  document.addEventListener('submit', ({ target }) => {
    if (!target.matches('[data-place]')) return;
    for (const before of target.querySelectorAll('input')) before.remove();
    for (const [key, value] of Object.entries(inAddress())) {
      const field = document.createElement('input');
      Object.assign(field, { type: 'hidden', name: nameOf(key), value });
      target.append(field);
    }
  });

  const file = document.createElement('script');
  file.type = 'module';
  file.src = '/v1/widget/tasuke-academy.js';
  file.addEventListener('error', () => academy.replaceWith(copyOf('failed')));
  document.head.append(file);
})();`;

/** What the policy of the page allows: this script by its hash, and the file of the academy, which is of the same address. */
export const ACADEMY_PORTAL_SCRIPT_SOURCE = `'sha256-${createHash('sha256').update(ACADEMY_PORTAL_SCRIPT).digest('base64')}'`;
