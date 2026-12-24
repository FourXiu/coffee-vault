const { Client } = require('ssh2');
const fs = require('fs');
const path = require('path');

const _cred = require('./nas_cred.cjs')();
const HOST = _cred.host;
const PORT = _cred.port;
const USER = _cred.username;
const PASS = _cred.password;
const REMOTE = '/home/a651568441/docker/coffee/web/dist';
const LOCAL = path.join(__dirname, 'web', 'dist');

function listDist(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + e.name : e.name;
    if (e.isDirectory()) out.push(...listDist(path.join(dir, rel), rel));
    else out.push(rel);
  }
  return out;
}

const FILES = listDist(LOCAL).filter(f => !f.startsWith('index.html.bak'));

function connect() {
  return new Promise((resolve, reject) => {
    const c = new Client();
    c.on('ready', () => resolve(c));
    c.on('error', reject);
    c.connect({ host: HOST, port: PORT, username: USER, password: PASS, readyTimeout: 20000 });
  });
}

function exec(c, cmd) {
  return new Promise((resolve, reject) => {
    c.exec(cmd, (err, stream) => {
      if (err) return reject(err);
      let out = '', errout = '';
      stream.on('data', d => { out += d.toString(); });
      stream.stderr.on('data', d => { errout += d.toString(); });
      stream.on('close', code => resolve({ code, out, errout }));
    });
  });
}

function sftpSession(c) {
  return new Promise((resolve, reject) => c.sftp((err, sftp) => err ? reject(err) : resolve(sftp)));
}

function put(sftp, local, remote) {
  return new Promise((resolve, reject) => {
    sftp.fastPut(local, remote, err => err ? reject(err) : resolve());
  });
}

async function main() {
  if (!PASS) throw new Error('NAS SSH password not found. Set NAS_PASS or create ' + require('./nas_cred.cjs').credentialFile);
  // 只记录凭据来源，绝不打印密码
  console.log('CRED_SOURCE', _cred.source);
  const c = await connect();
  console.log('SSH_OK');

  const b = await exec(c, `cd ${REMOTE} && BAK="index.html.bak.$(date +%Y%m%d_%H%M%S)" && cp -f index.html "$BAK" && echo BACKUP_OK $BAK`);
  if (b.code !== 0) throw new Error('backup failed: ' + b.errout.trim());
  const backup = (b.out.match(/BACKUP_OK\s+(\S+)/) || [])[1] || '';
  console.log(b.out.trim());

  const sftp = await sftpSession(c);
  for (const rel of FILES) {
    const lp = path.join(LOCAL, rel);
    const size = fs.statSync(lp).size;
    await put(sftp, lp, REMOTE + '/' + rel);
    console.log('OK', rel, size);
  }
  sftp.end();

  const r = await exec(c, `cd ${REMOTE} && echo --- index.html --- && cat index.html && echo --- files --- && ls -l ${FILES.join(' ')} ${backup}`);
  console.log(r.out);
  if (r.errout.trim()) console.log('STDERR', r.errout.trim());
  c.end();
  console.log('DEPLOY_DONE');
}

main().catch(e => { console.error('DEPLOY_FAIL', e.message); process.exit(1); });
