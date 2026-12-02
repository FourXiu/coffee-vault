const { Client } = require('ssh2');
const fs = require('fs');
const path = require('path');

const HOST = process.env.NAS_HOST || '192.168.1.4';
const PORT = parseInt(process.env.NAS_PORT || '22', 10);
const USER = process.env.NAS_USER || 'a651568441';
const PASS = process.env.NAS_PASS || '';
const REMOTE_DIR = process.env.NAS_DIR || '/home/a651568441/docker/coffee';
const LOCAL_DIR = path.join(__dirname);

function conn() {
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
      stream.on('data', (d) => { out += d.toString(); });
      stream.stderr.on('data', (d) => { errout += d.toString(); });
      stream.on('close', (code) => resolve({ code, out, errout }));
    });
  });
}

function mkdirSFTP(sftp, remote, base = '') {
  return new Promise((resolve, reject) => {
    const parts = remote.split('/').filter(Boolean);
    let cur = base || '/';
    const step = (i) => {
      if (i >= parts.length) return resolve();
      cur = cur === '/' ? '/' + parts[i] : cur + '/' + parts[i];
      sftp.stat(cur, (e, st) => {
        if (e || !st || !st.isDirectory()) {
          sftp.mkdir(cur, (e2) => {
            if (e2 && e2.code !== 4) return reject(e2);
            step(i + 1);
          });
        } else step(i + 1);
      });
    };
    step(0);
  });
}

function uploadDir(c, local, remote) {
  return new Promise((resolve, reject) => {
    c.sftp((err, sftp) => {
      if (err) return reject(err);
      mkdirSFTP(sftp, remote).then(() => {
        const walk = (ldir, rdir) => new Promise((res, rej) => {
          const entries = fs.readdirSync(ldir, { withFileTypes: true });
          let chain = Promise.resolve();
          for (const e of entries) {
            if (e.name === 'node_modules' || e.name === 'data' || e.name === 'deploy.cjs' || e.name === 'check.cjs' || e.name === 'remote.cjs' || e.name.startsWith('.')) continue;
            const lp = path.join(ldir, e.name);
            const rp = (rdir + '/' + e.name).replace(/\/+/g, '/');
            if (e.isDirectory()) {
              chain = chain.then(() => mkdirSFTP(sftp, rp)).then(() => walk(lp, rp));
            } else {
              chain = chain.then(() => new Promise((r, j) => {
                sftp.fastPut(lp, rp, (e2) => e2 ? j(e2) : r());
              }));
            }
          }
          chain.then(res).catch(rej);
        });
        return walk(local, remote);
      }).then(resolve).catch(reject);
    });
  });
}

async function main() {
  console.log('=== 连接 NAS ===');
  const c = await conn();
  console.log('SSH 连接成功');

  let r = await exec(c, 'uname -a && echo "---" && (docker --version || echo "NO_DOCKER") && echo "---" && (docker compose version || docker-compose --version || echo "NO_COMPOSE") && echo "---" && (id) && echo "---" && (sudo -n true 2>&1 && echo "SUDO_OK" || echo "SUDO_NO")');
  console.log('=== 环境检查 ===\n' + r.out + r.errout);

  r = await exec(c, `mkdir -p ${REMOTE_DIR} && echo "dir ready" && df -h ${REMOTE_DIR} | tail -1`);
  console.log('=== 目录 ===\n' + r.out + r.errout);

  console.log('=== 上传项目文件 ===');
  await uploadDir(c, LOCAL_DIR, REMOTE_DIR);
  r = await exec(c, `find ${REMOTE_DIR} -type f | head -40`);
  console.log('上传文件:\n' + r.out);

  c.end();
  console.log('=== 完成 ===');
}

main().catch((e) => { console.error('部署失败:', e.message); process.exit(1); });
