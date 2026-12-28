import { createHash } from 'node:crypto';

/**
 * ADR-0176 §5: the only script of the page of a portal, and only of who is signed in. It gives the academy its short tokens, and the session never reaches it: that is in a cookie no script reads.
 * Once the session ended, the academy stays on screen under the notice that offers to enter again. It keeps the open article in the address, so that a link to it can be shared and the buttons of
 * the browser work: the academy reads the address once and leaves writing it to the page. Its words are in the page, so its text, and its hash with it, never change.
 */
export const ACADEMY_PORTAL_SCRIPT = `(() => {
  const PARAMETER = 'tasuke-article';
  const academy = document.querySelector('tasuke-academy');
  const notice = document.querySelector('[data-notice]');
  const copyOf = (name) => document.querySelector('template[data-' + name + ']').content.cloneNode(true);
  const inAddress = () => new URL(location.href).searchParams.get(PARAMETER) ?? undefined;

  academy.getToken = async () => {
    const answer = await fetch('/token', { method: 'POST' });
    if (answer.status === 401 && notice.childElementCount === 0) notice.append(copyOf('ended'));
    if (!answer.ok) throw new Error('The portal gave no token: ' + answer.status);
    const { accessToken } = await answer.json();
    notice.replaceChildren();
    return accessToken;
  };

  const follow = () => {
    if (academy.articleId === inAddress()) return;
    const address = new URL(location.href);
    if (academy.articleId === undefined) address.searchParams.delete(PARAMETER);
    else address.searchParams.set(PARAMETER, academy.articleId);
    history.pushState(null, '', address);
  };
  for (const event of ['tasuke:article-opened', 'tasuke:article-closed']) academy.addEventListener(event, follow);
  addEventListener('popstate', () => {
    academy.articleId = inAddress();
  });
  document.addEventListener('submit', ({ target }) => {
    const article = target.querySelector('input[name="' + PARAMETER + '"]');
    if (article !== null) article.value = inAddress() ?? '';
  });

  const file = document.createElement('script');
  file.type = 'module';
  file.src = '/v1/widget/tasuke-academy.js';
  file.addEventListener('error', () => academy.replaceWith(copyOf('failed')));
  document.head.append(file);
})();`;

/** What the policy of the page allows: this script by its hash, and the file of the academy, which is of the same address. */
export const ACADEMY_PORTAL_SCRIPT_SOURCE = `'sha256-${createHash('sha256').update(ACADEMY_PORTAL_SCRIPT).digest('base64')}'`;
