// Shared by mailbox-keygen.js and mailbox-who.js: paths and the passphrase prompt.
const os = require('node:os');
const path = require('node:path');

const DEFAULT_PRIVATE = path.join(os.homedir(), 'LongLinh-mailbox-private.pem');
const DEFAULT_PUBLIC = path.join(__dirname, '..', 'config', 'mailbox-public.pem');

// --name value pairs.
function arg(argv, name) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : undefined;
}

// A piped stdin, read line by line: what arrives after a line (the second passphrase of keygen comes in the same chunk) is kept for
// the next call, and a stream that has ended answers with what is left ('' at the end).
const piped = new WeakMap(); // stream -> { buf, ended, waiters, flush }
function pipedLine(stdin) {
  let st = piped.get(stdin);
  if (!st) {
    st = { buf: '', ended: false, waiters: [] };
    st.flush = () => {
      while (st.waiters.length) {
        const nl = st.buf.indexOf('\n');
        if (nl >= 0) {
          const line = st.buf.slice(0, nl);
          st.buf = st.buf.slice(nl + 1);
          st.waiters.shift()(line.replace(/\r$/, ''));
        } else if (st.ended) {
          const line = st.buf;
          st.buf = '';
          st.waiters.shift()(line.replace(/\r$/, ''));
        } else break;
      }
      if (!st.waiters.length && !st.ended) stdin.pause();
    };
    piped.set(stdin, st);
    stdin.setEncoding('utf8');
    stdin.on('data', (d) => {
      st.buf += d;
      st.flush();
    });
    stdin.on('end', () => {
      st.ended = true;
      st.flush();
    });
  }
  return new Promise((resolve) => {
    st.waiters.push(resolve);
    st.flush();
    if (st.waiters.length) stdin.resume();
  });
}

// Reads one line from stdin without echoing it (raw-mode TTY). A piped stdin cannot be hidden: the line is read as is.
function readHidden(prompt, { stdin = process.stdin, stdout = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
      pipedLine(stdin).then(resolve, reject);
      return;
    }
    let text = '';
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    const done = (fn, value) => {
      stdin.setRawMode(false);
      stdin.removeListener('data', onData);
      stdin.pause();
      stdout.write('\n');
      fn(value);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(resolve, text);
        if (ch === '\u0003') return done(reject, new Error('cancelled'));
        if (ch === '\u007f' || ch === '\b') text = text.slice(0, -1);
        else if (ch >= ' ') text += ch;
      }
    };
    stdin.on('data', onData);
  });
}

module.exports = { DEFAULT_PRIVATE, DEFAULT_PUBLIC, arg, readHidden };
