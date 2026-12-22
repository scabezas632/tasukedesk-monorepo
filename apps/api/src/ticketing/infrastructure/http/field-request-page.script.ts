import { createHash } from 'node:crypto';

/** What the script says, in the language of the page, and the limit of one file. It reads them from its own tag, so its text, and its hash with it, never change. */
export interface FieldRequestScriptSettings {
  readonly maxFileBytes: number;
  readonly remove: string;
  readonly tooLarge: string;
  readonly removeTooLarge: string;
  readonly sending: string;
  readonly saving: string;
  readonly failed: string;
  /** What to do instead of trying the same again, by the status that refused it. */
  readonly refused: Readonly<Record<number, string>>;
}

/**
 * ADR-0163 §9: the only script of a public page. It lists the chosen files with their size, takes one out, warns of one over the limit before sending it and shows how the
 * upload goes. The page does without it all it does with it, and the API always decides. It only sends when the customer presses the button (a mail scanner that runs
 * scripts sends nothing), to the address of the page, and keeps nothing in the browser.
 *
 * It listens on the document and never reads a property of the form: a field whose key is `action` or `submit` would answer in its place. A page that comes back with
 * something to correct takes the place of this one whole; the scripts of a parsed document do not run, so the listeners stay the same.
 *
 * The browser's stop button does not reach an upload of a script, so the script lets go by itself: of an upload that moves nothing for a minute, and of an answer that
 * takes over three. An answer from another address is the page after saving, which is where to go even if it does not open now.
 */
export const FIELD_REQUEST_SCRIPT = `(() => {
  const words = JSON.parse(document.querySelector('script[data-settings]').getAttribute('data-settings'));
  const number = new Intl.NumberFormat(document.documentElement.lang);
  const sizeOf = (bytes) => (bytes < 1048576 ? Math.ceil(bytes / 1024) + ' KB' : number.format(Math.ceil((10 * bytes) / 1048576) / 10) + ' MB');
  const tooLarge = (file) => file.size > words.maxFileBytes;
  const make = (name, className, text) => {
    const node = document.createElement(name);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const listOf = (input) => {
    const next = input.nextElementSibling;
    return next !== null && next.classList.contains('picked') ? next : null;
  };

  const draw = (input) => {
    listOf(input)?.remove();
    if (input.files.length === 0) return;
    const list = make('ul', 'picked', '');
    [...input.files].forEach((file, at) => {
      const row = make('li', '', '');
      const remove = make('button', '', words.remove);
      remove.type = 'button';
      remove.setAttribute('aria-label', words.remove + ' ' + file.name);
      remove.addEventListener('click', () => takeOut(input, at));
      row.append(make('span', 'file-name', file.name), ' ', make('span', 'help', sizeOf(file.size)), ' ', remove);
      if (tooLarge(file)) row.append(' ', make('span', 'problem', words.tooLarge));
      list.append(row);
    });
    input.after(list);
  };

  const takeOut = (input, at) => {
    const kept = new DataTransfer();
    [...input.files].forEach((file, index) => {
      if (index !== at) kept.items.add(file);
    });
    input.files = kept.files;
    draw(input);
    const left = listOf(input)?.querySelectorAll('button') ?? [];
    (left[Math.min(at, left.length - 1)] ?? input).focus();
  };

  const say = (role, ...parts) => {
    document.querySelector('.sending')?.remove();
    const said = make('div', 'sending', '');
    said.setAttribute('role', role);
    said.append(...parts);
    document.querySelector('button[type=submit]').parentElement.before(said);
  };

  let going = false;
  const stop = (said = words.failed) => {
    going = false;
    document.querySelector('button[type=submit]').removeAttribute('aria-disabled');
    say('alert', make('p', 'problem', said));
  };

  const show = (html) => {
    const page = new DOMParser().parseFromString(html, 'text/html');
    if (page.querySelector('main') === null) return stop();
    const unread = page.querySelector('[data-unread]');
    if (unread !== null) return stop(unread.textContent);
    going = false;
    document.title = page.title;
    document.body.replaceWith(document.adoptNode(page.body));
    const first = document.querySelector('[autofocus]') ?? document.querySelector('h1');
    first.tabIndex = -1;
    first.focus();
    first.scrollIntoView({ block: 'center' });
  };

  const send = (body) => {
    going = true;
    document.querySelector('button[type=submit]').setAttribute('aria-disabled', 'true');
    const bar = document.createElement('progress');
    bar.max = 100;
    bar.value = 0;
    bar.setAttribute('aria-label', words.sending);
    const text = make('span', '', words.sending);
    const percent = make('span', '', '');
    percent.setAttribute('aria-hidden', 'true');
    say('status', bar, text, ' ', percent);

    const address = location.origin + location.pathname;
    const request = new XMLHttpRequest();
    let limit;
    const waitFor = (seconds) => {
      clearTimeout(limit);
      limit = setTimeout(() => {
        request.abort();
        stop();
      }, seconds * 1000);
    };
    request.open('POST', address);
    request.upload.onprogress = ({ loaded, total }) => {
      waitFor(60);
      bar.value = Math.floor((100 * loaded) / Math.max(1, total));
      percent.textContent = bar.value + ' %';
    };
    request.upload.onload = () => {
      waitFor(180);
      bar.removeAttribute('value');
      percent.textContent = '';
      text.textContent = words.saving;
    };
    request.onerror = () => {
      clearTimeout(limit);
      stop();
    };
    request.onload = () => {
      clearTimeout(limit);
      if (request.responseURL !== address) return location.replace(request.responseURL);
      if (request.status !== 200) return stop(words.refused[request.status]);
      show(request.responseText);
    };
    waitFor(60);
    request.send(body);
  };

  document.addEventListener('change', ({ target }) => {
    if (target instanceof HTMLInputElement && target.type === 'file') draw(target);
  });

  document.addEventListener('submit', (event) => {
    if (going) return event.preventDefault();
    const files = [...document.querySelectorAll('input[type=file]')].flatMap((input) => [...input.files]);
    if (files.length === 0) return;
    event.preventDefault();
    if (!files.some(tooLarge)) return send(new FormData(event.target));
    say('alert', make('p', 'problem', words.removeTooLarge));
    const row = document.querySelector('.picked .problem').parentElement;
    row.closest('details')?.setAttribute('open', '');
    row.querySelector('button').focus();
  });

  document.querySelectorAll('input[type=file]').forEach(draw);
})();`;

/** What lets a browser run this script and no other. */
export const FIELD_REQUEST_SCRIPT_SOURCE = `'sha256-${createHash('sha256').update(FIELD_REQUEST_SCRIPT).digest('base64')}'`;
