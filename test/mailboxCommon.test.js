// The passphrase prompt of the mailbox scripts on a piped stdin (keygen asks twice: both lines usually arrive in one chunk).
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { PassThrough } = require('node:stream');
const { readHidden } = require('../scripts/mailbox-common');

const sink = () => ({ write: () => true });

describe('readHidden on a pipe', () => {
  it('two lines in one chunk give both answers in order', async () => {
    const stdin = new PassThrough();
    stdin.end('mật khẩu một\r\nmật khẩu một\n');
    assert.equal(await readHidden('a: ', { stdin, stdout: sink() }), 'mật khẩu một');
    assert.equal(await readHidden('b: ', { stdin, stdout: sink() }), 'mật khẩu một');
  });
  it('a line split across chunks, and a last line without a newline', async () => {
    const stdin = new PassThrough();
    const first = readHidden('a: ', { stdin, stdout: sink() });
    stdin.write('ab');
    stdin.write('c\nxyz');
    assert.equal(await first, 'abc');
    stdin.end();
    assert.equal(await readHidden('b: ', { stdin, stdout: sink() }), 'xyz');
    assert.equal(await readHidden('c: ', { stdin, stdout: sink() }), '', 'an ended pipe answers at once');
  });
});
